from datetime import datetime, timedelta, timezone
import json
import sqlite3

import pytest

from app.services import exam_engine
from conftest import API, add_question, result, subject_id

EXAMS = f"{API}/exams"
SUBJECTS = {"politics": (100, 60), "english": (100, 60), "math1": (150, 90), "it_intro": (150, 90)}


@pytest.fixture
def exam_app(open_app):
    with open_app(seeded=False) as (client, path):
        package = {
            "exported_at": "2026-11-30T00:00:00Z", "meta": {"title": "模拟考测试科目"},
            "subjects": [{"code": code, "name": code} for code in SUBJECTS],
        }
        batch = result(client.post(f"{API}/packages/preview", files={
            "file": ("subjects.zsb.json", json.dumps(package), "application/json"),
        }))
        result(client.post(f"{API}/import/confirm", json={"import_batch_id": batch["import_batch_id"]}))
        yield client, path


def generate(client, **fields):
    return result(client.post(f"{EXAMS}/papers/generate", json=fields), 201)


def open_session(client, paper):
    session = result(client.post(f"{EXAMS}/sessions", json={"paper_id": paper["id"]}), 201)
    return session, f"{EXAMS}/sessions/{session['id']}"


def test_full_paper_snapshot_scoring_and_blind_report(exam_app):
    client, _ = exam_app
    questions = {code: add_question(client, subject_id(client, code), stem_md=f"初版 {code}")
                 for code in SUBJECTS}
    paper = generate(client)
    assert paper["total_score"] == 500
    assert {section["section_code"]: (section["total_score"], section["duration_min"])
            for section in paper["sections"]} == SUBJECTS
    assert result(client.get(f"{EXAMS}/papers"))[0] == paper

    question = questions["math1"]
    updated = result(client.put(f"{API}/questions/{question['id']}", json={
        "stem_md": "新版数学题", "answer_json": {"correct": "B"}, "analysis_md": "新版解析",
    }))
    assert updated["current_version"] == 2
    session, url = open_session(client, paper)
    assert result(client.get(f"{EXAMS}/sessions"))[0]["id"] == session["id"]
    math = f"{url}/sections/math1"
    started = result(client.post(f"{math}/start"))
    blind = started["questions"][0]
    assert blind["stem_md"] == "初版 math1"
    assert blind["question_version"] == 1
    assert {"answer_json", "analysis_md", "scoring_points", "scoring_points_json"}.isdisjoint(blind)
    assert all(section["items"] == [] for section in result(client.get(f"{url}/report"))["sections"])

    answers = {str(question["id"]): {"selected": "A"}}
    assert result(client.put(f"{math}/draft", json={"answers": answers}))["saved_count"] == 1
    resumed = result(client.post(f"{math}/start"))
    assert resumed["started_at"] == started["started_at"]
    assert resumed["deadline_at"] == started["deadline_at"]
    assert 0 < resumed["remaining_sec"] <= 90 * 60
    assert resumed["draft_answers"] == answers
    math_state = next(section for section in result(client.get(url))["sections"] if section["section_code"] == "math1")
    assert math_state["draft_answers"] == answers
    assert math_state["answered_count"] == 1
    assert 0 < math_state["remaining_sec"] <= resumed["remaining_sec"]

    marked = result(client.post(f"{math}/submit", json={"client_submit_id": "submit-math"}))
    assert marked["auto_graded_score"] == 150 and marked["session_status"] == "in_progress"
    report = result(client.get(f"{url}/report"))
    math_report = next(section for section in report["sections"] if section["section_code"] == "math1")
    assert math_report["items"][0]["correct_answer"] == {"correct": "A"}
    assert math_report["items"][0]["analysis_md"] == "初版解析"
    assert all(not section["items"] for section in report["sections"] if section["section_code"] != "math1")

    for code in ("politics", "english", "it_intro"):
        section = f"{url}/sections/{code}"
        result(client.post(f"{section}/start"))
        result(client.post(f"{section}/submit", json={
            "client_submit_id": f"submit-{code}", "answers": {str(questions[code]["id"]): {"selected": "A"}},
        }))
    finished = result(client.get(url))
    assert finished["status"] == "submitted"
    assert finished["auto_graded_score"] == 500
    assert finished["submitted_at"]


def test_single_subject_cap_and_exact_total(exam_app):
    client, _ = exam_app
    sid = subject_id(client, "politics")
    for index in range(8):
        add_question(client, sid, stem_md=f"测试题 {index}")
    for fields in ({}, {"subject_code": "other"}):
        response = client.post(f"{EXAMS}/papers/generate", json={"mode": "single_subject", **fields})
        assert result(response, 400)["code"] == "ERR_EXAM_SUBJECT"
    paper = generate(client, mode="single_subject", subject_code="politics", max_questions_per_section=7)
    section, = paper["sections"]
    items = section["items"]
    assert len({item["question_id"] for item in items}) == section["question_count"] == 7
    assert [item["order"] for item in items] == list(range(1, 8))
    assert sum(item["score"] for item in items) == section["total_score"] == 100


def test_submit_idempotency_and_manual_scores(exam_app):
    client, path = exam_app
    sid = subject_id(client)
    objective = add_question(client, sid)
    essay = add_question(client, sid, q_type="essay", stem_md="主观题", options_json=None,
                        answer_json={"reference_md": "示例"}, scoring_points_json=[{"keyword": "关键", "score": 3}])
    session, url = open_session(client, generate(client, mode="single_subject", subject_code="math1"))
    section = f"{url}/sections/math1"
    result(client.post(f"{section}/start"))
    payload = {"client_submit_id": "original-submit", "answers": {
        str(objective["id"]): {"selected": "B"}, str(essay["id"]): {"text": "关键"},
    }}
    first = result(client.post(f"{section}/submit", json=payload))
    assert (first["auto_graded_score"], first["pending_manual_score"], first["session_status"]) == (0, 75, "submitted")
    assert first["duplicate"] is False
    for key in ("original-submit", "different-submit"):
        duplicate = result(client.post(f"{section}/submit", json={"client_submit_id": key, "answers": {}}))
        assert duplicate == first | {"duplicate": True}
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT client_submission_id, mode FROM attempt_logs ORDER BY question_id").fetchall() == [
            (f"exam:{session['id']}:math1:{question['id']}", "exam") for question in (objective, essay)
        ]
        assert db.execute("SELECT question_id, wrong_count FROM wrong_book").fetchall() == [(objective["id"], 1)]

    report = result(client.get(f"{url}/report"))
    item = next(item for item in report["sections"][0]["items"] if item["question_id"] == essay["id"])
    assert item["grading_status"] == "pending_review" and item["score_obtained"] == 0
    result(client.post(f"{API}/practice/attempts/{item['attempt_id']}/self-grade", json={
        "grading_status": "partial", "score_obtained": 45,
    }))
    refreshed = result(client.get(f"{url}/report"))
    assert refreshed["pending_manual_score"] == 0
    assert refreshed["auto_graded_score"] == 45
    assert refreshed["sections"][0]["auto_graded_score"] == 45


@pytest.mark.parametrize("entry", ["detail", "draft", "submit", "report"])
def test_timeout_uses_only_persisted_draft(exam_app, monkeypatch, entry):
    client, path = exam_app
    question = add_question(client, subject_id(client))
    session, url = open_session(client, generate(client, mode="single_subject", subject_code="math1"))
    section = f"{url}/sections/math1"
    clock = datetime(2026, 11, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(exam_engine, "utc_now", lambda: clock)
    result(client.post(f"{section}/start"))
    saved = {str(question["id"]): {"selected": "A"}}
    late = {str(question["id"]): {"selected": "B"}}
    clock += timedelta(minutes=90)
    assert result(client.put(f"{section}/draft", json={"answers": saved}))["status"] == "in_progress"
    clock += timedelta(microseconds=1)
    if entry == "detail":
        result(client.get(url))
    elif entry == "draft":
        assert result(client.put(f"{section}/draft", json={"answers": late}))["auto_locked"] is True
    elif entry == "submit":
        assert result(client.post(f"{section}/submit", json={
            "client_submit_id": "late-submit", "answers": late,
        }))["duplicate"] is True
    else:
        result(client.get(f"{url}/report"))
    status = result(client.get(url))
    assert status["status"] == "submitted"
    assert status["sections"][0]["status"] == "auto_locked"
    assert status["sections"][0]["draft_answers"] == saved
    assert status["sections"][0]["remaining_sec"] == 0
    assert result(client.put(f"{section}/draft", json={"answers": late}))["auto_locked"] is True
    report = result(client.get(f"{url}/report"))
    assert report["auto_graded_score"] == 150
    assert report["sections"][0]["items"][0]["user_answer"] == {"selected": "A"}
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT count(*) FROM attempt_logs WHERE exam_session_id = ?",
                          (session["id"],)).fetchone() == (1,)
