from datetime import datetime, timedelta, timezone
import sqlite3

import pytest

from app.services import exam_engine, fsrs, grading, wrong_reviews
from conftest import API, add_node, add_question, result, subject_id, submit

TAG = "系统:错题FSRS"
PAPER = "真题:2024测试高数"
START = datetime(2026, 12, 4, 8, tzinfo=timezone.utc)


@pytest.fixture
def clock(monkeypatch):
    times = [START]
    monkeypatch.setattr(fsrs, "utc_now", lambda: times[0])
    monkeypatch.setattr(grading, "utc_now", lambda: times[0])
    monkeypatch.setattr(wrong_reviews, "utc_now", lambda: times[0])
    monkeypatch.setattr(exam_engine, "utc_now", lambda: times[0])
    return times


def review(client, card_id, key, answer, rating=None, status=200):
    return result(client.post(f"{API}/wrong-book/due-reviews/{card_id}/submit", json={
        "client_submission_id": key, "user_answer": answer, "time_spent_sec": 35, "self_rating": rating,
    }), status)


def due_reviews(client, sid, upcoming=False):
    return result(client.get(f"{API}/wrong-book/due-reviews", params={"subject_id": sid, "include_upcoming": upcoming}))


def test_wrong_card_is_unique_hidden_and_rescheduled(client, clock):
    sid = subject_id(client)
    question = add_question(client, sid, uid="v015-wrong", tags_json=["题型:极限", "题型:导数", PAPER])
    submit(client, question, "wrong-first", {"selected": "B"})
    replay = submit(client, question, "wrong-first", {"selected": "B"})
    assert replay["duplicate"]
    assert due_reviews(client, sid) == []
    [upcoming] = due_reviews(client, sid, True)
    assert not upcoming["is_due"]
    assert upcoming["wrong_count"] == 1
    assert upcoming["fsrs_state"]["state"] == "learning"
    assert datetime.fromisoformat(upcoming["fsrs_state"]["due_at"]) == START + timedelta(hours=24)
    assert {"answer_json", "analysis_md", "scoring_points_json"}.isdisjoint(upcoming["question"])

    clock[0] += timedelta(hours=1)
    submit(client, question, "wrong-again", {"selected": "B"})
    [updated] = due_reviews(client, sid, True)
    assert updated["card_id"] == upcoming["card_id"]
    assert updated["wrong_count"] == 2
    assert updated["fsrs_state"]["lapses"] == 1
    assert datetime.fromisoformat(updated["fsrs_state"]["due_at"]) == clock[0] + timedelta(hours=12)
    clock[0] += timedelta(hours=12)
    assert due_reviews(client, sid)[0]["is_due"]
    for endpoint in ("flashcards", "flashcards/due"):
        assert all(TAG not in row["tags_json"] for row in result(client.get(f"{API}/{endpoint}")))
        cards = result(client.get(f"{API}/{endpoint}", params={"include_wrong_fsrs": True, "subject_id": sid}))
        [card] = [row for row in cards if TAG in row["tags_json"]]
        assert card["uid"] == "wrong-fsrs-v015-wrong"
        assert card["source_question_id"] == question["id"]
        assert card["tags_json"] == [TAG, "题型:极限", "题型:导数"]


def test_weak_patterns_scores_trends_and_order(client, clock):
    sid = subject_id(client)
    node = add_node(client, sid, "旧题章节")
    weak = add_question(client, sid, tags_json=["题型:v015-weak"])
    solid = add_question(client, sid, tags_json=["题型:v015-solid"])
    legacy = add_question(client, sid, node_id=node["id"])
    for index, answer in enumerate(("A", "B", "B", "B")):
        submit(client, weak, f"weak-v015-{index}", {"selected": answer})
    for index, answer in enumerate(("B", "A", "A", "A")):
        submit(client, solid, f"solid-v015-{index}", {"selected": answer})
    clock[0] += timedelta(days=1)

    stats = result(client.get(f"{API}/wrong-book/weak-patterns", params={"subject_id": sid}))
    expected = {"v015-weak", "v015-solid", "旧题章节"}
    first, second, third = [row for row in stats if row["pattern"] in expected]
    assert [(row["pattern"], row["weak_score"], row["recent_trend"]) for row in (first, second, third)] == [
        ("v015-weak", 62, "down"), ("v015-solid", 29, "up"), ("旧题章节", 0, "flat"),
    ]
    assert (first["attempted_count"], first["wrong_attempts"], first["correct_attempts"], first["accuracy"]) == (4, 3, 1, 0.25)
    assert (first["active_wrong_count"], first["due_fsrs_count"], first["mastery_level"]) == (1, 1, "weak")
    assert (first["recommended_action"], second["recommended_action"], third["recommended_action"]) == (
        "review_due", "review_due", "drill_new",
    )
    assert third["node_id"] == legacy["node_id"]
    assert third["mastery_level"] == "untested"
    assert result(client.get(f"{API}/wrong-book/weak-patterns", params={"subject_id": sid, "limit": 1})) == [first]


def test_weak_pattern_single_attempt_uses_low_sample_recommendation(client, clock):
    sid = subject_id(client)
    wrong = add_question(client, sid, tags_json=["题型:v015-one-wrong"])
    right = add_question(client, sid, tags_json=["题型:v015-one-right"])
    submit(client, wrong, "v015-one-wrong", {"selected": "B"})
    submit(client, right, "v015-one-right", {"selected": "A"})

    for action in ("drill_new", "review_due"):
        stats = result(client.get(f"{API}/wrong-book/weak-patterns", params={"subject_id": sid}))
        patterns = {row["pattern"]: row for row in stats}
        weak = patterns["v015-one-wrong"]
        assert (weak["attempted_count"], weak["accuracy"]) == (1, 0.0)
        assert (weak["mastery_level"], weak["recommended_action"]) == ("weak", action)
        untested = patterns["v015-one-right"]
        assert (untested["attempted_count"], untested["accuracy"]) == (1, 1.0)
        assert (untested["mastery_level"], untested["recommended_action"]) == ("untested", "drill_new")
        clock[0] += timedelta(days=1)


def test_review_replay_grading_and_mastery(open_app, clock):
    with open_app() as (client, path):
        sid = subject_id(client)
        question = add_question(client, sid, uid="v015-review")
        submit(client, question, "v015-initial", {"selected": "B"})
        clock[0] += timedelta(days=1)
        card_id = due_reviews(client, sid)[0]["card_id"]
        first = review(client, card_id, "v015-first-review", {"selected": "B"}, 4)
        assert (first["grading_status"], first["rating_applied"], first["mastery_status"]) == ("wrong", 1, "unmastered")
        assert datetime.fromisoformat(first["next_due_at"]) == clock[0] + timedelta(minutes=1)
        assert review(client, card_id, "v015-first-review", {"selected": "A"}) == first
        assert due_reviews(client, sid, True)[0]["wrong_count"] == 2
        with sqlite3.connect(path) as db:
            assert db.execute("SELECT mode FROM attempt_logs WHERE id = ?", (first["attempt_id"],)).fetchone() == ("review",)
            assert db.execute("SELECT rating FROM fsrs_review_logs WHERE client_review_id = ?",
                              ("wrong-review-v015-first-review",)).fetchall() == [(1,)]

        clock[0] += timedelta(minutes=1)
        good = review(client, card_id, "v015-good-review", {"selected": "A"}, 1)
        assert (good["grading_status"], good["rating_applied"], good["mastery_status"]) == ("correct", 3, "reviewing")
        clock[0] += timedelta(days=14)
        mastered = review(client, card_id, "v015-easy-review", {"selected": "A"}, 4)
        assert mastered["scheduled_days"] >= 7
        assert mastered["mastery_status"] == "mastered"
        assert due_reviews(client, sid, True) == []
        assert review(client, card_id, "v015-first-review", {"selected": "A"}) == first

        normal_card = result(client.get(f"{API}/flashcards"))[0]
        review(client, normal_card["id"], "v015-not-wrong", {"selected": "A"}, status=404)
        review(client, card_id, "v015-initial", {"selected": "A"}, status=409)


def test_subjective_review_rating_controls_attempt(client, clock):
    sid = subject_id(client)
    question = add_question(client, sid, q_type="calc", options_json=None,
                            answer_json={"reference_md": "计算步骤"},
                            scoring_points_json=[{"keyword": "步骤", "score": 4}])
    attempt = submit(client, question, "manual-v015", {"text": "尝试"})
    result(client.post(f"{API}/practice/attempts/{attempt['attempt_id']}/self-grade", json={"grading_status": "wrong"}))
    card_id = due_reviews(client, sid, True)[0]["card_id"]
    hard = review(client, card_id, "v015-hard", {"text": "部分正确"}, 2)
    assert (hard["grading_status"], hard["rating_applied"], hard["mastery_status"]) == ("partial", 2, "unmastered")
    assert hard["scoring_points"][0]["score"] == 4
    good = review(client, card_id, "v015-default", {"text": "正确"})
    assert (good["grading_status"], good["rating_applied"]) == ("correct", 3)


def test_specialized_practice_exact_match_priority_and_fallback(client):
    sid = subject_id(client)
    node = add_node(client, sid, "旧题专项")
    right, wrong, unseen = [add_question(client, sid, tags_json=["题型:专项", PAPER]) for _ in range(3)]
    add_question(client, sid, tags_json=["题型:专项扩展", PAPER])
    add_question(client, sid, tags_json=["题型:专项", PAPER + "附录"])
    fallback = add_question(client, sid, node_id=node["id"], tags_json=[PAPER])
    submit(client, right, "correct-first", {"selected": "A"})
    submit(client, wrong, "wrong-priority", {"selected": "B"})

    def questions(pattern):
        session = result(client.post(f"{API}/practice/session", json={
            "subject_id": sid, "pattern": pattern, "source_tag": PAPER, "prefer_unanswered": True,
        }))
        return [row["id"] for row in session["questions"]]

    assert questions("专项") == [unseen["id"], wrong["id"], right["id"]]
    assert questions("旧题专项") == [fallback["id"]]


def test_past_papers_use_all_exactly_tagged_questions_in_uid_order(client, clock):
    sid = subject_id(client)
    last = add_question(client, sid, uid="v015-paper-02", tags_json=[PAPER, PAPER, "真题:无年测试"])
    first = add_question(client, sid, uid="v015-paper-01", tags_json=[PAPER])
    add_question(client, sid, uid="v015-paper-00", tags_json=[PAPER + "附录"])
    listed = result(client.get(f"{API}/exams/past-papers", params={"subject_code": "math1"}))
    paper = next(row for row in listed if row["source_tag"] == PAPER)
    assert (paper["year"], paper["subject_id"], paper["question_count"], paper["q_type_counts"]) == (2024, sid, 2, {"single": 2})
    assert next(row for row in listed if row["source_tag"] == "真题:无年测试")["year"] is None
    assert all(row["source_tag"] != PAPER for row in result(client.get(f"{API}/exams/past-papers", params={"subject_code": "english"})))

    generated = result(client.post(f"{API}/exams/papers/generate", json={
        "source_tag": PAPER, "max_questions_per_section": 1,
    }), 201)
    assert generated["mode"] == "single_subject"
    [section] = generated["sections"]
    assert [row["question_id"] for row in section["items"]] == [first["id"], last["id"]]
    assert sum(row["score"] for row in section["items"]) == section["total_score"] == generated["total_score"]
    session = result(client.post(f"{API}/exams/sessions", json={"paper_id": generated["id"]}), 201)
    url = f"{API}/exams/sessions/{session['id']}/sections/math1"
    result(client.post(url + "/start"))
    result(client.post(url + "/submit", json={
        "client_submit_id": "v015-fixed-paper",
        "answers": {str(first["id"]): {"selected": "B"}, str(last["id"]): {"selected": "A"}},
    }))
    assert due_reviews(client, sid, True)[0]["question"]["id"] == first["id"]


def test_progress_reconstructs_scheduler_card_and_replays_review(open_app, clock):
    uid = "q" * 128
    review_key = "r" * 128
    with open_app("sender") as (sender, _):
        question = add_question(sender, subject_id(sender), uid=uid)
        submit(sender, question, "v015-sync-wrong", {"selected": "B"})
        clock[0] += timedelta(days=1)
        card = due_reviews(sender, question["subject_id"])[0]
        submitted = review(sender, card["card_id"], review_key, {"selected": "A"})
        progress = result(sender.get(f"{API}/sync/local-progress"))
    with open_app("receiver") as (receiver, _):
        sid = subject_id(receiver)
        add_question(receiver, sid, uid=uid)
        applied = result(receiver.post(f"{API}/sync/local-progress", json=progress))
        assert applied["breakdown"]["fsrs_states"] == 1
        assert applied["breakdown"]["fsrs_review_logs"] == 1
        [card] = due_reviews(receiver, sid, True)
        replay = review(receiver, card["card_id"], review_key, {"selected": "B"})
        assert replay == submitted | {"attempt_id": replay["attempt_id"]}
        assert result(receiver.post(f"{API}/sync/local-progress", json=progress))["applied"] == 0
