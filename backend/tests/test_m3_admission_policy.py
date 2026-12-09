import json
import sqlite3

import pytest

from conftest import API, add_question, result, subject_id, submit

ADMISSION = f"{API}/admission"
LINES = f"{ADMISSION}/score-lines"
TARGETS = f"{ADMISSION}/targets"
EXAMS = f"{API}/exams"
MAJOR = "计算机科学与技术"


@pytest.fixture
def policy_seed(tmp_path):
    path = tmp_path / "policy_hebei_reference.json"
    data = {
        "schema_version": "1.0",
        "region": "hebei",
        "major_mappings": [
            {
                "uid": "cs-2026", "junior_major_code": "510201", "junior_major_name": "计算机应用技术",
                "undergrad_major_name": MAJOR, "joint_group": "ligong3", "policy_year": 2026,
                "exam_subjects": ["政治", "英语", "高等数学（一）", "信息技术概论"],
            },
            {
                "uid": "software-2025", "junior_major_code": "510203", "junior_major_name": "软件技术",
                "undergrad_major_name": "软件工程", "joint_group": "ligong4", "policy_year": 2025,
            },
        ],
        "schools": [
            {
                "uid": "public", "name": "测试公办大学", "school_code": "10001", "city": "石家庄",
                "school_type": "public", "joint_groups": ["ligong3"], "majors": [MAJOR],
            },
            {
                "uid": "private", "name": "测试民办学院", "school_code": "10002", "city": "保定",
                "school_type": "private", "joint_groups": ["ligong34"], "majors": ["软件工程"],
            },
        ],
        "score_lines": [
            {
                "uid": "province-2026", "year": 2026, "joint_group": "ligong3",
                "school_uid": None, "line_type": "provincial_control", "score": 210,
                "source_ref": "测试省控线",
            },
            {
                "uid": "file-2026", "year": 2026, "joint_group": "ligong3",
                "school_uid": "public", "undergrad_major": MAJOR, "line_type": "filing_min",
                "score": 280, "source_ref": "测试投档线", "verification_status": "unverified",
            },
            {
                "uid": "admit-2026", "year": 2026, "joint_group": "ligong3",
                "school_uid": "public", "undergrad_major": MAJOR, "line_type": "admission_min",
                "score": 300, "source_ref": "测试录取线",
            },
            {
                "uid": "admit-2025", "year": 2025, "joint_group": "ligong3",
                "school_uid": "public", "undergrad_major": MAJOR, "line_type": "admission_min",
                "score": 320, "source_ref": "测试往年录取线",
            },
        ],
    }
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path, data


@pytest.fixture
def policy_app(open_app, policy_seed):
    with open_app(seeded=False) as (client, path):
        yield client, path


def _school(client):
    school, = result(client.get(f"{ADMISSION}/schools", params={"school_type": "public"}))
    return school


def _post_line(client, line_type, **fields):
    return client.post(LINES, json={
        "year": 2026, "line_type": line_type, "score": 250, "source_ref": "测试来源", **fields,
    })


def test_major_and_school_filters_and_latest_school_lines(policy_app):
    client, _ = policy_app
    for query in ("51020", "计算机应用", "科学与技术"):
        rows = result(client.get(f"{ADMISSION}/majors", params={
            "q": query, "joint_group": "ligong3", "policy_year": 2026,
        }))
        assert [row["uid"] for row in rows] == ["cs-2026"]
        assert rows[0]["exam_subjects_json"] == ["政治", "英语", "高等数学（一）", "信息技术概论"]
    assert result(client.get(f"{ADMISSION}/majors", params={"q": "%"})) == []
    assert result(client.get(f"{ADMISSION}/majors", params={"joint_group": "ligong3", "policy_year": 2025})) == []

    public, = result(client.get(f"{ADMISSION}/schools", params={
        "q": "10001", "school_type": "public", "city": "石家庄", "joint_group": "ligong3",
    }))
    assert public["name"] == "测试公办大学"
    assert [(line["year"], line["line_type"], line["score"]) for line in public["latest_lines"]] == [
        (2026, "admission_min", 300), (2026, "filing_min", 280),
    ]
    private, = result(client.get(f"{ADMISSION}/schools", params={"school_type": "private", "q": "民办"}))
    assert (private["city"], private["latest_lines"]) == ("保定", [])
    assert result(client.get(f"{ADMISSION}/schools", params={"school_type": "private", "joint_group": "ligong3"})) == []


def test_score_line_policy_filters_and_order(policy_app):
    client, _ = policy_app
    school = _school(client)
    for line_type, fields in (
        ("provincial_control", {"school_id": school["id"]}),
        ("filing_min", {}),
        ("admission_min", {}),
        ("filing_min", {"school_id": 999_999}),
        ("admission_min", {"school_id": 999_999}),
        ("provincial_control", {"score": 401, "full_score": 400}),
    ):
        assert result(_post_line(client, line_type, **fields), 400)["code"] == "ERR_SCORE_LINE_POLICY"
    provincial = result(_post_line(client, "provincial_control", year=2027, score=235), 201)
    assert provincial["school_id"] is provincial["school_name"] is provincial["school_type"] is None
    filing = result(_post_line(
        client, "filing_min", school_id=school["id"], undergrad_major=MAJOR,
        candidate_category="special_poor", year=2027, score=260,
    ), 201)
    assert (filing["school_name"], filing["school_type"]) == (school["name"], "public")
    assert result(_post_line(
        client, "admission_min", school_id=school["id"], undergrad_major=MAJOR, score=500,
    ), 201)["score"] == 500
    rows = result(client.get(LINES))
    assert [(row["year"], row["score"]) for row in rows] == [
        (2027, 260), (2027, 235), (2026, 500), (2026, 300), (2026, 280), (2026, 210), (2025, 320),
    ]
    assert result(client.get(LINES, params={
        "year": 2027, "joint_group": "ligong3", "school_id": school["id"],
        "undergrad_major": MAJOR, "candidate_category": "special_poor", "line_type": "filing_min",
    })) == [filing]
    assert result(client.get(LINES, params={"line_type": "other"}), 422)


def test_target_references_and_scope(policy_app):
    client, path = policy_app
    school_id = _school(client)["id"]
    for line_type, fields in (
        ("provincial_control", {"year": 2027, "score": 216}),
        ("provincial_control", {"year": 2028, "joint_group": "ligong4"}),
        ("provincial_control", {"year": 2028, "candidate_category": "special_poor"}),
        ("filing_min", {"year": 2027, "school_id": school_id, "undergrad_major": MAJOR, "score": 288}),
        ("admission_min", {"year": 2028, "school_id": school_id, "undergrad_major": "软件工程"}),
        ("admission_min", {"year": 2028, "school_id": school_id, "undergrad_major": MAJOR,
                           "candidate_category": "special_poor"}),
    ):
        result(_post_line(client, line_type, **fields), 201)
    body = {"school_id": school_id, "school_name": "测试公办大学", "undergrad_major": MAJOR, "target_score": 295}
    target = result(client.post(TARGETS, json=body), 201)
    assert (target["latest_provincial_control"], target["latest_filing_min"], target["latest_admission_min"]) == (
        216, 288, 300,
    )
    assert target["reference_year"] == 2026
    assert target["gap_to_latest_line"] is None
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT user_id FROM admission_targets").fetchall() == [("local",)]
        db.execute("UPDATE admission_targets SET user_id = ? WHERE id = ?", ("other", target["id"]))
    url = f"{TARGETS}/{target['id']}"
    assert result(client.get(TARGETS))["targets"] == []
    assert result(client.put(url, json={"note": "不能访问"}), 404)["code"] == "ERR_NOT_FOUND"
    assert result(client.delete(url), 404)["code"] == "ERR_NOT_FOUND"

    fallback = result(client.post(TARGETS, json=body | {
        "school_id": None, "school_name": "自定义院校", "undergrad_major": "未收录专业",
    }), 201)
    assert fallback["latest_filing_min"] is fallback["latest_admission_min"] is None
    assert (fallback["reference_year"], fallback["latest_provincial_control"]) == (2027, 216)


def test_target_crud_practice_estimate_and_latest_mock_override(open_app, policy_seed, tmp_path):
    codes = ("politics", "english", "math1", "it_intro")
    (tmp_path / "subjects.zsb.json").write_text(json.dumps({
        "exported_at": "2026-12-01T00:00:00Z",
        "meta": {"title": "练习估分测试"},
        "subjects": [{"code": code, "name": code} for code in codes],
    }), encoding="utf-8")
    with open_app(seeded=False) as (client, _):
        school = _school(client)
        target = result(client.post(TARGETS, json={
            "school_id": school["id"], "school_name": school["name"],
            "undergrad_major": MAJOR, "target_score": 295,
        }), 201)
        url = f"{TARGETS}/{target['id']}"
        overview = result(client.get(TARGETS))
        assert overview["score_basis"] == "none"
        assert overview["effective_current_score"] is None
        assert overview["targets"] == [target]
        assert (target["risk_level"], target["gap_to_target"]) == ("no_score", None)

        questions = {code: add_question(client, subject_id(client, code)) for code in codes}
        for code, question in questions.items():
            submit(client, question, f"practice-{code}", {"selected": "B" if code == "it_intro" else "A"})
        submit(client, questions["math1"], "practice-math1-wrong", {"selected": "B"})
        overview = result(client.get(TARGETS))
        assert overview["score_basis"] == "practice_estimate"
        assert overview["estimated_practice_score"] == overview["effective_current_score"] == 275
        target, = overview["targets"]
        assert (target["gap_to_target"], target["gap_to_latest_line"], target["risk_level"]) == (-20, -25, "close")
        changed = result(client.put(url, json={"target_score": 296, "priority_tier": "rush", "note": "冲刺"}))
        assert (changed["gap_to_target"], changed["risk_level"], changed["priority_tier"], changed["note"]) == (
            -21, "gap", "rush", "冲刺",
        )

        paper = result(client.post(f"{EXAMS}/papers/generate", json={}), 201)
        session = result(client.post(f"{EXAMS}/sessions", json={"paper_id": paper["id"]}), 201)
        for code in codes:
            section = f"{EXAMS}/sessions/{session['id']}/sections/{code}"
            result(client.post(f"{section}/start"))
            graded = result(client.post(f"{section}/submit", json={
                "client_submit_id": f"mock-{code}", "answers": {str(questions[code]["id"]): {"selected": "A"}},
            }))
            if code == "politics":
                assert graded["session_status"] == "in_progress"
                partial = result(client.get(TARGETS))
                assert (partial["latest_mock_session_id"], partial["latest_mock_score"]) == (None, None)
                assert (partial["score_basis"], partial["effective_current_score"]) == ("practice_estimate", 275)
                assert partial["latest_partial_session_id"] == session["id"]
                assert partial["latest_partial_submitted_sections"] == ["politics"]
        assert graded["session_status"] == "submitted"
        newer = result(client.post(f"{EXAMS}/sessions", json={"paper_id": paper["id"]}), 201)
        overview = result(client.get(TARGETS))
        assert (overview["score_basis"], overview["latest_mock_session_id"]) == ("mock_exam", session["id"])
        assert overview["estimated_practice_score"] == 275
        assert overview["latest_mock_score"] == overview["effective_current_score"] == 500
        target, = overview["targets"]
        assert (target["gap_to_target"], target["gap_to_latest_line"], target["risk_level"]) == (204, 200, "on_track")

        section = f"{EXAMS}/sessions/{newer['id']}/sections/english"
        result(client.post(f"{section}/start"))
        result(client.post(f"{section}/submit", json={
            "client_submit_id": "mock-english-zero", "answers": {str(questions["english"]["id"]): {"selected": "B"}},
        }))
        overview = result(client.get(TARGETS))
        assert (overview["score_basis"], overview["latest_mock_session_id"]) == ("mock_exam", session["id"])
        assert overview["latest_mock_score"] == overview["effective_current_score"] == 500
        assert overview["latest_partial_session_id"] == newer["id"]
        assert overview["latest_partial_submitted_sections"] == ["english"]

        assert result(client.delete(url)) == {"deleted": True}
        assert result(client.get(TARGETS))["targets"] == []
        assert result(client.delete(url), 404)["code"] == "ERR_NOT_FOUND"


def test_seed_loads_on_startup_and_is_idempotent(open_app, policy_seed):
    seed_file, data = policy_seed
    for _ in range(2):
        with open_app("policy", seeded=False) as (client, path):
            assert len(result(client.get(f"{ADMISSION}/majors"))) == 2
            assert len(result(client.get(f"{ADMISSION}/schools"))) == 2
            rows = result(client.get(LINES))
            assert len(rows) == 4
            assert {row["uid"]: row["verification_status"] for row in rows} == {
                "province-2026": "sample_reference", "file-2026": "unverified",
                "admit-2026": "sample_reference", "admit-2025": "sample_reference",
            }
    with sqlite3.connect(path) as db:
        db.execute("DELETE FROM major_mappings")
    with open_app("policy", seeded=False) as (client, _):
        assert result(client.get(f"{ADMISSION}/majors")) == []
        assert len(result(client.get(LINES))) == len(data["score_lines"])

    seed_file.unlink()
    with open_app("missing-policy", seeded=False) as (client, _):
        assert result(client.get(f"{ADMISSION}/majors")) == []
        assert result(client.get(f"{ADMISSION}/schools")) == []
        assert result(client.get(LINES)) == []
