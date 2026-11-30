from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import sqlite3

import pytest

from conftest import API, add_node, add_question, result, subject_id, submit


def snapshot(client, sid):
    return [result(client.get(f"{API}/{path}", params={"subject_id": sid})) for path in (
        "wrong-book", "flashcards/due", "analytics/heatmap", "workspace/state",
    )]


def test_idempotent_attempt_reviews_and_restart(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        root = add_node(client, sid, "重启保持")
        empty = add_node(client, sid, "无作答", parent_id=root["id"])
        question = add_question(client, sid, node_id=root["id"])
        with ThreadPoolExecutor(max_workers=2) as pool:
            attempts = list(pool.map(lambda _: submit(client, question, "same-submission", {"selected": "B"}), range(2)))
        original, replay = sorted(attempts, key=lambda value: value["duplicate"])
        assert not original["duplicate"]
        assert replay == original | {"duplicate": True}

        card = result(client.post(f"{API}/flashcards", json={
            "subject_id": sid, "node_id": root["id"], "source_question_id": question["id"],
            "front_md": "问题", "back_md": "答案",
        }), 201)
        url = f"{API}/flashcards/{card['id']}/review"
        with ThreadPoolExecutor(max_workers=2) as pool:
            reviews = list(pool.map(lambda _: result(client.post(url, json={
                "client_review_id": "review-original", "rating": 3,
            })), range(2)))
        review, review_replay = sorted(reviews, key=lambda value: value["duplicate"])
        assert not review["duplicate"]
        assert review_replay == review | {"duplicate": True}
        assert review["fsrs_state"]["stability"] == 3.173
        assert review["fsrs_state"]["scheduled_days"] == 3
        another = result(client.post(url, json={"client_review_id": "review-second", "rating": 1}))
        assert another["fsrs_state"]["reps"] == 2
        assert another["fsrs_state"]["due_at"] != review["fsrs_state"]["due_at"]
        assert result(client.post(url, json={"client_review_id": "review-original", "rating": 4})) == (
            review | {"duplicate": True}
        )

        workspace = {"last_route": "/practice", "practice_cursors_json": {"math1": {"question": question["id"]}},
                     "graph_camera_state_json": {"node": root["id"]}, "study_mask_state_json": {"level": 2},
                     "timezone": "UTC", "day_rollover_hour": 0}
        result(client.put(f"{API}/workspace/state", json=workspace))
        before = snapshot(client, sid)
        assert before[0][0]["wrong_count"] == 1
        assert before[1][0]["id"] == card["id"]
        branch = next(node for node in before[2] if node["id"] == root["id"])
        assert (branch["attempt_count"], branch["mastery_rate"]) == (1, 0.0)
        assert (branch["children"][0]["id"], branch["children"][0]["status"],
                branch["children"][0]["mastery_rate"]) == (empty["id"], "no_data", None)
        assert all(before[3][key] == value for key, value in workspace.items())
        with sqlite3.connect(path) as db:
            assert db.execute("SELECT count(*) FROM attempt_logs WHERE client_submission_id = 'same-submission'").fetchone() == (1,)
            assert db.execute("SELECT count(*) FROM fsrs_review_logs WHERE client_review_id = 'review-original'").fetchone() == (1,)
            assert db.execute("PRAGMA foreign_key_check").fetchall() == []

    with open_app() as (restarted, reopened_path):
        assert path == reopened_path
        assert snapshot(restarted, sid) == before
        assert result(restarted.post(url, json={"client_review_id": "review-original", "rating": 2})) == (
            review | {"duplicate": True}
        )


def test_fsrs5_post_lapse_stability_cap(client, monkeypatch):
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    monkeypatch.setattr("app.routers.flashcards.utc_now", lambda: now)
    card = result(client.post(f"{API}/flashcards", json={
        "subject_id": subject_id(client), "front_md": "问题", "back_md": "答案",
    }), 201)
    url = f"{API}/flashcards/{card['id']}/review"
    first = result(client.post(url, json={"client_review_id": "review-first", "rating": 3}))["fsrs_state"]
    assert first["scheduled_days"] == 3

    now += timedelta(days=30)
    lapse = result(client.post(url, json={"client_review_id": "review-lapse", "rating": 1}))["fsrs_state"]
    assert lapse["state"] == "relearning"
    assert lapse["lapses"] == 1
    # Py-FSRS v5.1.3 reference sequence with fuzzing disabled.
    assert lapse["stability"] == pytest.approx(2.253917374345, abs=1e-12)

    now += timedelta(minutes=1)
    relearned = result(client.post(url, json={"client_review_id": "review-relearn", "rating": 3}))["fsrs_state"]
    assert relearned["stability"] == pytest.approx(3.173, abs=1e-12)
    assert relearned["scheduled_days"] == 3


def test_due_order_and_new_allowance(open_app, monkeypatch):
    fixed = datetime(2026, 11, 28, 19, 30, tzinfo=timezone.utc)
    monkeypatch.setattr("app.services.fsrs.utc_now", lambda: fixed)
    monkeypatch.setattr("app.routers.flashcards.utc_now", lambda: fixed)
    with open_app() as (client, path):
        sid = subject_id(client, "english")
        params = {"subject_id": sid}
        result(client.put(f"{API}/workspace/state", json={"timezone": "Asia/Shanghai", "day_rollover_hour": 4}))
        start = datetime(2026, 11, 27, 20, tzinfo=timezone.utc)
        end = start + timedelta(days=1)
        with sqlite3.connect(path) as db:
            ids = [row[0] for row in db.execute("SELECT id FROM flashcards WHERE subject_id = ? ORDER BY id", (sid,))]
            assert len(ids) >= 4
            for card_id, when in zip(ids[:4], (start - timedelta(hours=2), start - timedelta(days=1),
                                              start + timedelta(hours=1), end)):
                db.execute("UPDATE fsrs_states SET state = 'review', stability = 1, difficulty = 5, due_at = ? WHERE card_id = ?",
                           (when.replace(tzinfo=None).isoformat(" ", timespec="microseconds"), card_id))
        due = result(client.get(f"{API}/flashcards/due", params=params | {"limit": 3}))
        assert [card["id"] for card in due] == [ids[1], ids[0], ids[2]]
        limited = result(client.get(f"{API}/flashcards/due", params=params | {"limit": 4}))
        assert [card["id"] for card in limited[:3]] == [ids[1], ids[0], ids[2]]
        assert limited[3]["fsrs_state"]["state"] == "new"
        all_due = result(client.get(f"{API}/flashcards/due", params={"limit": 500}))
        assert ids[3] not in {card["id"] for card in all_due}
        new = [card for card in all_due if card["fsrs_state"]["state"] == "new"]
        assert len(new) == 20
        result(client.post(f"{API}/flashcards/{new[0]['id']}/review", json={"client_review_id": "new-review", "rating": 3}))
        next_due = result(client.get(f"{API}/flashcards/due", params={"limit": 500}))
        assert sum(card["fsrs_state"]["state"] == "new" for card in next_due) == 19


def test_note_cards_and_graph(client):
    sid = subject_id(client)
    start = add_node(client, sid, "关联一")
    end = add_node(client, sid, "关联二", parent_id=start["id"])
    edge = result(client.post(f"{API}/knowledge/edges", json={
        "subject_id": sid, "source_node_id": start["id"], "target_node_id": end["id"], "relation_type": "contrasts",
    }), 201)
    note = result(client.post(f"{API}/knowledge/notes", json={
        "subject_id": sid, "node_id": end["id"], "title": "勾画", "raw_text_md": "关键词重点",
        "annotations_json": [
            {"kind": "box", "start": 0, "end": 3, "text": "关键词"},
            {"kind": "underline", "start": 3, "end": 5, "text": "重点"},
        ],
        "confusable_pairs_json": [{"attr": "特点", "concept": "概念"}],
    }), 201)
    url = f"{API}/knowledge/notes/{note['id']}/to-flashcards"
    first = result(client.post(url))
    second = result(client.post(url))
    assert first["created_count"] == second["skipped_count"] == 3
    assert second["created_count"] == 0
    assert first["card_ids"] == second["card_ids"]
    graph = result(client.get(f"{API}/knowledge/graph", params={"subject_id": sid}))
    linked = next(node for node in graph["nodes"] if node["id"] == end["id"])
    assert linked["note_count"] == 1
    assert linked["urgency_level"] == "normal"
    assert edge["id"] in {link["id"] for link in graph["edges"]}
    result(client.delete(f"{API}/knowledge/edges/{edge['id']}"))
