import pytest

from conftest import API, add_node, add_question, result, subject_id, submit


@pytest.mark.parametrize(("kind", "expected", "answer", "grading", "points"), [
    ("single", {"correct": "A"}, {"selected": "A"}, "correct", 1.0),
    ("single", {"correct": "A"}, {"selected": "a"}, "wrong", 0.0),
    ("multiple", {"correct": ["A", "B"]}, {"selected": ["B", "A"]}, "correct", 1.0),
    ("multiple", {"correct": ["A", "B"]}, {"selected": ["B"]}, "partial", 0.5),
    ("multiple", {"correct": ["A", "B"]}, {"selected": ["A", "D"]}, "wrong", 0.0),
    ("multiple", {"correct": ["A", "B"]}, {"selected": []}, "wrong", 0.0),
    ("judge", {"correct": True}, {"value": True}, "correct", 1.0),
    ("judge", {"correct": True}, {"value": 1}, "wrong", 0.0),
    ("fill", {"blanks": [{"acceptable": ["ABC"]}]}, {"blanks": [" ＡｂＣ "]}, "correct", 1.0),
    ("fill", {"blanks": [{"acceptable": ["ABC"]}, {"acceptable": ["B"], "case_sensitive": True}]},
     {"blanks": ["abc", "b"]}, "partial", 0.5),
    ("fill", {"blanks": [{"acceptable": ["ABC"]}]}, {"blanks": ["x"]}, "wrong", 0.0),
    ("essay", {"reference_md": "要点"}, {"text": "答案"}, "pending_review", 0.0),
    ("calc", {"reference_md": "过程"}, {"text": "过程"}, "pending_review", 0.0),
])
def test_grading(client, kind, expected, answer, grading, points):
    sid = subject_id(client)
    question = add_question(client, sid, q_type=kind, answer_json=expected)
    attempt = submit(client, question, "grading-test", answer)
    assert attempt["grading_status"] == grading
    assert attempt["score_obtained"] == points
    should_collect = grading in ("wrong", "partial")
    assert attempt["wrong_book_updated"] == should_collect
    wrong = result(client.get(f"{API}/wrong-book", params={"subject_id": sid}))
    assert [item["question_id"] for item in wrong] == ([question["id"]] if should_collect else [])


@pytest.mark.parametrize(("kind", "grade", "score"), [
    ("essay", "wrong", 0.0), ("calc", "partial", 1.5), ("essay", "correct", 3.0),
])
def test_self_grade_and_original_replay(client, kind, grade, score):
    sid = subject_id(client)
    node = add_node(client, sid, "待自评")
    question = add_question(
        client, sid, node_id=node["id"], q_type=kind, answer_json={"reference_md": "答案"},
        scoring_points_json=[{"keyword": "要点", "score": 3}],
    )
    pending = submit(client, question, "pending-test", {"text": "待批阅"})
    assert pending["grading_status"] == "pending_review"
    assert pending["max_score"] == 3
    tree = result(client.get(f"{API}/analytics/heatmap", params={"subject_id": sid}))
    pending_node = next(item for item in tree if item["id"] == node["id"])
    assert (pending_node["attempt_count"], pending_node["status"], pending_node["mastery_rate"]) == (0, "no_data", None)
    url = f"{API}/practice/attempts/{pending['attempt_id']}/self-grade"
    payload = {"grading_status": grade, "score_obtained": score}
    graded = result(client.post(url, json=payload))
    assert graded["grading_status"] == grade
    assert graded["score_obtained"] == score
    assert graded["wrong_book_updated"] == (grade == "wrong")
    result(client.post(url, json=payload), 409)
    assert submit(client, question, "pending-test", {"text": "重试"}) == pending | {"duplicate": True}
    tree = result(client.get(f"{API}/analytics/heatmap", params={"subject_id": sid}))
    graded_node = next(item for item in tree if item["id"] == node["id"])
    assert (graded_node["attempt_count"], graded_node["status"], graded_node["mastery_rate"]) == (1, "ok", score / 3)


def test_blind_json_and_version_snapshot(client):
    sid = subject_id(client)
    node = add_node(client, sid, "版本测试")
    question = add_question(client, sid, node_id=node["id"])
    secret_fields = {"answer_json", "analysis_md", "scoring_points_json"}
    for mode in ("practice", "chapter", "random", "sprint", "exam", "memorize"):
        queue = result(client.post(f"{API}/practice/session", json={
            "subject_id": sid, "node_id": node["id"], "mode": mode,
        }))
        assert len(queue["questions"]) == 1
        assert secret_fields.intersection(queue["questions"][0]) == (secret_fields if mode == "memorize" else set())

    updated = result(client.put(f"{API}/questions/{question['id']}", json={
        "answer_json": {"correct": "B"}, "analysis_md": "新版解析",
    }))
    assert updated["current_version"] == 2
    assert result(client.put(f"{API}/questions/{question['id']}", json={"difficulty": 5}))["current_version"] == 2
    old = submit(client, question, "version-old", {"selected": "A"})
    new = submit(client, updated, "version-new", {"selected": "A"})
    assert (old["question_version"], old["grading_status"], old["analysis_md"]) == (1, "correct", "初版解析")
    assert (new["question_version"], new["grading_status"], new["analysis_md"]) == (2, "wrong", "新版解析")


def test_default_exam_profiles(client):
    profiles = result(client.get(f"{API}/exam-profiles"))
    active, historical = profiles
    assert (active["name"], active["joint_group"], active["policy_status"], active["is_default"]) == (
        "2027 默认备考", "ligong3", "active", True,
    )
    assert (historical["name"], historical["exam_date"], historical["policy_status"], historical["is_default"]) == (
        "2026 历史参考", "2026-04-18", "historical", False,
    )
    expected = {"politics": (100, 60), "english": (100, 60), "math1": (150, 90), "it_intro": (150, 90)}
    for profile in profiles:
        assert {row["subject_code"]: (row["full_score"], row["duration_min"])
                for row in profile["subject_configs_json"]} == expected
    switched = result(client.put(f"{API}/exam-profiles/{historical['id']}", json={"is_default": True}))
    assert switched["is_default"]
    assert result(client.get(f"{API}/workspace/state"))["active_profile_id"] == historical["id"]
    assert [profile["id"] for profile in result(client.get(f"{API}/exam-profiles")) if profile["is_default"]] == [
        historical["id"]
    ]


@pytest.mark.parametrize(("headers", "error"), [
    ({"host": "outside.invalid"}, "ERR_INVALID_HOST"),
    ({"origin": "https://outside.invalid"}, "ERR_INVALID_ORIGIN"),
])
def test_rejected_write_has_strict_security_headers(client, headers, error):
    response = client.post(f"{API}/practice/session", json={"subject_id": 1}, headers=headers)
    assert result(response, 403)["code"] == error
    csp = response.headers.get("content-security-policy", "")
    for directive in ("default-src 'self'", "script-src 'self'", "frame-ancestors 'none'"):
        assert directive in csp
