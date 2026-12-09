from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta, timezone
from functools import partial
import json
import sqlite3
from threading import Barrier

import pytest

from app.services import exam_engine, grading
from conftest import API, add_question, result, subject_id, submit
from test_m2_mock_exam import EXAMS, SUBJECTS, generate, open_session

TARGETS = f"{API}/admission/targets"
WORKSPACE = f"{API}/workspace/state"


@pytest.fixture
def audit_database(open_app, tmp_path):
    (tmp_path / "subjects.zsb.json").write_text(json.dumps({
        "exported_at": "2026-12-01T00:00:00Z",
        "meta": {"title": "Audit test subjects"},
        "subjects": [{"code": code, "name": code} for code in SUBJECTS],
    }), encoding="utf-8")
    return partial(open_app, seeded=False)


def submit_section(client, url, code, answers):
    return result(client.post(f"{url}/sections/{code}/submit", json={
        "client_submit_id": f"submit-{code}", "answers": answers,
    }))


def test_delete_protects_attempt_wrong_book_and_frozen_papers(audit_database):
    archived = {"deleted": False, "archived": True, "reason": "referenced_by_history"}
    with audit_database() as (client, path):
        sid = subject_id(client)
        unused, attempted, bookmarked, spare = [add_question(client, sid) for _ in range(4)]
        attempt = submit(client, attempted, "practiced", {"selected": "A"})
        result(client.post(f"{API}/wrong-book", json={"question_id": bookmarked["id"]}), 201)

        def freeze_paper(label):
            tag = f"真题:{label}"
            question = add_question(client, sid, stem_md=label, tags_json=[tag])
            return question, generate(client, source_tag=tag)

        paper_only, _ = freeze_paper("仅组卷")
        active, active_paper = freeze_paper("开考中")
        finished, finished_paper = freeze_paper("已交卷")
        _, active_url = open_session(client, active_paper)
        _, finished_url = open_session(client, finished_paper)
        for url in (active_url, finished_url):
            result(client.post(f"{url}/sections/math1/start"))
        submit_section(client, finished_url, "math1", {str(finished["id"]): {"selected": "B"}})
        report_before = result(client.get(f"{finished_url}/report"))

        assert result(client.delete(f"{API}/questions/{unused['id']}")) == {"deleted": True, "archived": False}
        protected = {q["id"] for q in (attempted, bookmarked, paper_only, active, finished)}
        for qid in protected:
            assert result(client.delete(f"{API}/questions/{qid}")) == archived
        assert result(client.delete(f"{API}/questions/{active['id']}")) == archived

        queue = result(client.post(f"{API}/practice/session", json={"subject_id": sid, "mode": "random"}))
        assert [q["id"] for q in queue["questions"]] == [spare["id"]]
        queue = result(client.post(f"{API}/practice/session", json={"subject_id": sid, "mode": "review"}))
        assert queue["questions"] == []
        page = result(client.get(f"{API}/questions", params={"subject_id": sid}))
        assert page["total"] == 1 and page["items"][0]["id"] == spare["id"]
        page = result(client.get(f"{API}/questions", params={"subject_id": sid, "include_archived": True}))
        assert page["total"] == 6
        assert {q["id"] for q in page["items"] if q["is_archived"]} == protected
        assert all(q["verification_status"] == "unverified" for q in page["items"])
        new_section, = generate(client, mode="single_subject", subject_code="math1")["sections"]
        assert [item["question_id"] for item in new_section["items"]] == [spare["id"]]
        response = client.post(f"{EXAMS}/papers/generate", json={"subject_code": "math1", "source_tag": "真题:开考中"})
        assert result(response, 400)["code"] == "ERR_EXAM_EMPTY_SECTION"
        assert result(client.get(f"{EXAMS}/past-papers")) == []

        assert submit(client, attempted, "practiced", {}) == attempt | {"duplicate": True}
        submitted = submit_section(client, active_url, "math1", {str(active["id"]): {"selected": "A"}})
        assert submitted["auto_graded_score"] == 150
        active_report = result(client.get(f"{active_url}/report"))

    with audit_database() as (client, _):
        assert result(client.get(f"{finished_url}/report")) == report_before
        assert result(client.get(f"{active_url}/report")) == active_report
        wrong = result(client.get(f"{API}/wrong-book"))
        assert {item["question_id"]: item["wrong_count"] for item in wrong} == {
            finished["id"]: 1, bookmarked["id"]: 0,
        }
    with closing(sqlite3.connect(path)) as db:
        assert set(db.execute("SELECT question_id FROM question_versions")) == {(qid,) for qid in protected | {spare["id"]}}
        assert set(db.execute("SELECT question_id FROM attempt_logs")) == {
            (attempted["id"],), (active["id"],), (finished["id"],),
        }


def test_old_database_receives_archive_column_once(audit_database):
    with audit_database() as (client, path):
        question = add_question(client, subject_id(client), verification_status="verified")
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("ALTER TABLE questions DROP COLUMN is_archived")
    for _ in range(2):
        with audit_database() as (client, _):
            [stored] = result(client.get(f"{API}/questions"))["items"]
            assert stored["id"] == question["id"]
            assert stored["verification_status"] == "verified"
            assert stored["is_archived"] is False


def assert_exam_scores(client, url, auto_score, pending_score):
    detail = result(client.get(url))
    report = result(client.get(f"{url}/report"))
    listed = next(row for row in result(client.get(f"{EXAMS}/sessions")) if row["id"] == detail["id"])
    assert detail == listed
    for data in (detail, report):
        assert (data["auto_graded_score"], data["pending_manual_score"]) == (auto_score, pending_score)
        assert sum(row["auto_graded_score"] for row in data["sections"]) == auto_score
        assert sum(row["pending_manual_score"] for row in data["sections"]) == pending_score
    assert [(s["section_code"], s["status"], s["auto_graded_score"], s["pending_manual_score"])
            for s in detail["sections"]] == [
        (s["section_code"], s["status"], s["auto_graded_score"], s["pending_manual_score"])
        for s in report["sections"]
    ]
    return report


def test_target_mock_eligibility_and_self_grade_scores(audit_database):
    with audit_database() as (client, _):
        questions = {code: add_question(client, subject_id(client, code)) for code in SUBJECTS}
        target = result(client.post(TARGETS, json={
            "school_name": "测试院校", "undergrad_major": "计算机", "target_score": 450,
        }), 201)
        objective_paper = generate(client)
        full, full_url = open_session(client, objective_paper)
        for code, question in questions.items():
            result(client.post(f"{full_url}/sections/{code}/start"))
            submit_section(client, full_url, code, {str(question["id"]): {"selected": "A"}})
        assert_exam_scores(client, full_url, 500, 0)

        def check_target(session_id, score, partial_id=None, sections=(), maximum=0, pending=0):
            overview = result(client.get(TARGETS))
            assert overview["score_basis"] == "mock_exam"
            assert overview["latest_mock_session_id"] == session_id
            assert overview["latest_mock_score"] == overview["effective_current_score"] == score
            assert overview["latest_partial_session_id"] == partial_id
            assert overview["latest_partial_submitted_sections"] == list(sections)
            assert overview["latest_partial_full_score"] == maximum
            assert overview["latest_partial_pending_manual_score"] == pending
            assert bool(overview["score_basis_note"]) == (partial_id is not None)
            [current_target] = overview["targets"]
            assert current_target["id"] == target["id"]
            assert current_target["gap_to_target"] == score - 450

        check_target(full["id"], 500)
        single, single_url = open_session(client, generate(client, mode="single_subject", subject_code="english"))
        result(client.post(f"{single_url}/sections/english/start"))
        submit_section(client, single_url, "english", {str(questions["english"]["id"]): {"selected": "B"}})
        assert_exam_scores(client, single_url, 0, 0)
        check_target(full["id"], 500, single["id"], ["english"], 100)

        essay_id = questions["it_intro"]["id"]
        result(client.put(f"{API}/questions/{essay_id}", json={
            "q_type": "essay", "options_json": None, "answer_json": {"reference_md": "要点"},
        }))
        manual, manual_url = open_session(client, generate(client))
        result(client.post(f"{manual_url}/sections/it_intro/start"))
        submit_section(client, manual_url, "it_intro", {str(essay_id): {"text": "自评答案"}})
        assert_exam_scores(client, manual_url, 0, 150)
        check_target(full["id"], 500, manual["id"], ["it_intro"], 500, 150)
        for code in ("politics", "english", "math1"):
            result(client.post(f"{manual_url}/sections/{code}/start"))
            submit_section(client, manual_url, code, {str(questions[code]["id"]): {"selected": "A"}})
        pending_report = assert_exam_scores(client, manual_url, 350, 150)
        check_target(full["id"], 500, manual["id"], SUBJECTS, 500, 150)

        essay = next(item for s in pending_report["sections"] for item in s["items"] if item["question_id"] == essay_id)
        assert essay["grading_status"] == "pending_review"
        grade_url = f"{API}/practice/attempts/{essay['attempt_id']}/self-grade"
        payload = {"grading_status": "partial", "score_obtained": 90}
        assert result(client.post(grade_url, json=payload))["score_obtained"] == 90
        assert result(client.post(grade_url, json=payload), 409)["code"] == "ERR_ALREADY_GRADED"
        scored_report = assert_exam_scores(client, manual_url, 440, 0)
        check_target(manual["id"], 440)

    with audit_database() as (client, _):
        assert assert_exam_scores(client, manual_url, 440, 0) == scored_report
        check_target(manual["id"], 440)


def test_startup_reconciles_legacy_self_grade_and_admission_falls_back(audit_database):
    with audit_database() as (client, path):
        essay = add_question(client, subject_id(client), q_type="essay", options_json=None,
                            answer_json={"reference_md": "要点"})
        session, url = open_session(client, generate(client, mode="single_subject", subject_code="math1"))
        result(client.post(f"{url}/sections/math1/start"))
        submit_section(client, url, "math1", {str(essay["id"]): {"text": "待自评"}})
        report = assert_exam_scores(client, url, 0, 150)
        attempt_id = report["sections"][0]["items"][0]["attempt_id"]
        overview = result(client.get(TARGETS))
        assert (overview["score_basis"], overview["effective_current_score"]) == ("none", None)
        assert overview["latest_partial_pending_manual_score"] == 150

    # Older builds saved the self-grade only on the attempt row.
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("UPDATE attempt_logs SET score_obtained = 120, grading_status = 'partial' WHERE id = ?", (attempt_id,))
    with audit_database() as (client, _):
        assert_exam_scores(client, url, 120, 0)
        overview = result(client.get(TARGETS))
        assert (overview["score_basis"], overview["latest_mock_session_id"]) == ("none", None)
        assert overview["latest_partial_session_id"] == session["id"]
        assert overview["latest_partial_pending_manual_score"] == 0


def test_startup_accepts_legacy_paper_with_a_deleted_attempt(audit_database):
    with audit_database() as (client, path):
        sid = subject_id(client)
        objective = add_question(client, sid)
        essay = add_question(client, sid, q_type="essay", options_json=None,
                            answer_json={"reference_md": "要点"})
        _, url = open_session(client, generate(client, mode="single_subject", subject_code="math1"))
        result(client.post(f"{url}/sections/math1/start"))
        submit_section(client, url, "math1", {str(objective["id"]): {"selected": "A"}, str(essay["id"]): {"text": "答案"}})
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("DELETE FROM questions WHERE id = ?", (objective["id"],))
    with audit_database() as (client, _):
        detail = result(client.get(url))
        assert (detail["auto_graded_score"], detail["pending_manual_score"]) == (75, 75)


def test_workspace_merges_parallel_cursors_and_deletes_one_subject(audit_database):
    with audit_database() as (client, _):
        result(client.put(WORKSPACE, json={"practice_cursors_json": {"politics": {"index": 1, "mode": "random"}}}))
        start = Barrier(2, timeout=5)

        def save(code, index):
            start.wait()
            return result(client.put(WORKSPACE, json={"practice_cursors_json": {code: {"index": index}}}))

        with ThreadPoolExecutor(max_workers=2) as windows:
            math = windows.submit(save, "math1", 3)
            english = windows.submit(save, "english", 4)
            assert math.result()["practice_cursors_json"]["math1"] == {"index": 3}
            assert english.result()["practice_cursors_json"]["english"] == {"index": 4}
        cursors = result(client.get(WORKSPACE))["practice_cursors_json"]
        assert cursors == {"politics": {"index": 1, "mode": "random"}, "math1": {"index": 3}, "english": {"index": 4}}
        state = result(client.put(WORKSPACE, json={"practice_cursors_json": {"politics": {"index": 2}, "math1": None}}))
        assert state["practice_cursors_json"] == {"politics": {"index": 2}, "english": {"index": 4}}


def test_generation_prefers_active_profile_and_honors_explicit_selection(audit_database):
    with audit_database() as (client, path):
        add_question(client, subject_id(client))
        default, active = result(client.get(f"{API}/exam-profiles"))
        configs = [config | {"full_score": 140, "duration_min": 80} if config["subject_code"] == "math1" else config
                   for config in active["subject_configs_json"]]
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("UPDATE exam_profiles SET subject_configs_json = ? WHERE id = ?", (json.dumps(configs), active["id"]))

        def check(profile_id, score, minutes, **fields):
            paper = generate(client, mode="single_subject", subject_code="math1", **fields)
            assert (paper["exam_profile_id"], paper["total_score"], paper["sections"][0]["duration_min"]) == (
                profile_id, score, minutes,
            )

        check(default["id"], 150, 90)
        result(client.put(WORKSPACE, json={"active_profile_id": active["id"]}))
        check(active["id"], 140, 80)
        check(default["id"], 150, 90, exam_profile_id=default["id"])
        result(client.put(WORKSPACE, json={"active_profile_id": None}))
        check(default["id"], 150, 90)


@pytest.mark.parametrize("mode", ["practice", "exam"])
def test_multiselect_wrong_and_partial_schedule_fsrs_without_double_count(audit_database, monkeypatch, mode):
    now = datetime(2026, 12, 8, tzinfo=timezone.utc)
    monkeypatch.setattr(grading, "utc_now", lambda: now)
    monkeypatch.setattr(exam_engine, "utc_now", lambda: now)
    with audit_database() as (client, path):
        sid = subject_id(client)
        answers = {"correct": ["B", "A"], "partial": ["B"], "wrong": ["A", "C"]}
        questions = {status: add_question(client, sid, q_type="multiple", answer_json={"correct": ["A", "B"]},
                                          options_json={"A": "甲", "B": "乙", "C": "丙"}) for status in answers}
        if mode == "practice":
            for status, question in questions.items():
                key = f"practice-{status}"
                attempt = submit(client, question, key, {"selected": answers[status]})
                assert attempt["grading_status"] == status
                assert attempt["wrong_book_updated"] == (status != "correct")
                assert submit(client, question, key, {}) == attempt | {"duplicate": True}
        else:
            _, url = open_session(client, generate(client, mode="single_subject", subject_code="math1"))
            result(client.post(f"{url}/sections/math1/start"))
            selected = {str(q["id"]): {"selected": answers[status]} for status, q in questions.items()}
            first = submit_section(client, url, "math1", selected)
            assert first["auto_graded_score"] == 75
            assert submit_section(client, url, "math1", {}) == first | {"duplicate": True}
            duplicate = result(client.post(f"{url}/sections/math1/submit", json={"client_submit_id": "other-id"}))
            assert duplicate == first | {"duplicate": True}
            report = result(client.get(f"{url}/report"))
            assert {item["question_id"]: item["grading_status"] for item in report["sections"][0]["items"]} == {
                q["id"]: status for status, q in questions.items()
            }

        expected = {questions[status]["id"] for status in ("wrong", "partial")}
        wrong = result(client.get(f"{API}/wrong-book"))
        assert {item["question_id"]: item["wrong_count"] for item in wrong} == dict.fromkeys(expected, 1)
        with closing(sqlite3.connect(path)) as db:
            assert db.execute("SELECT count(*) FROM attempt_logs").fetchone() == (3,)
            reviews = db.execute("""
                SELECT flashcards.source_question_id, fsrs_states.due_at, fsrs_states.lapses
                FROM flashcards JOIN fsrs_states ON fsrs_states.card_id = flashcards.id
            """).fetchall()
        assert len(reviews) == 2
        assert {qid for qid, _, _ in reviews} == expected
        assert {(datetime.fromisoformat(due).replace(tzinfo=timezone.utc), lapses) for _, due, lapses in reviews} == {
            (now + timedelta(days=1), 0),
        }


def test_past_paper_provenance_uses_all_question_sources(audit_database):
    with audit_database() as (client, _):
        sid = subject_id(client)
        cases = {
            "2025正式卷": (["河北省教育考试院 2025 年原卷", "2025 河北普通专升本真题"], "verified", "verified_past_paper"),
            "2024同源卷": (["2024 河北专升本真题同源模拟卷（自编）", "2024 河北专升本真题"], "verified", "authored_mock"),
            "2023待核卷": (["2023 河北专升本真题（公开回忆整理版）"], "unverified", "unknown"),
            "2022来源不明": (["来源待补", "2022 河北专升本真题"], "verified", "unknown"),
        }
        for title, (sources, verification, _) in cases.items():
            for source in sources:
                add_question(client, sid, tags_json=[f"真题:{title}"], source_ref=source, verification_status=verification)

        papers = result(client.get(f"{EXAMS}/past-papers", params={"subject_code": "math1"}))
        assert [paper["paper_key"] for paper in papers] == list(cases)
        for paper in papers:
            sources, _, origin = cases[paper["paper_key"]]
            assert paper["paper_origin"] == origin
            assert paper["verification_status"] == ("verified" if origin == "verified_past_paper" else "unverified")
            assert paper["question_count"] == len(sources) and paper["q_type_counts"] == {"single": len(sources)}
