import sqlite3

from conftest import API, add_node, add_question, result, subject_id, submit


FLASHCARDS = f"{API}/flashcards"
WRONG_BOOK = f"{API}/wrong-book"
QUESTIONS = f"{API}/questions"
NEW_INTERVALS = {"1": "1分钟", "2": "5分钟", "3": "3天", "4": "16天"}


def test_flashcard_edit_preview_and_delete(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        card = result(client.post(FLASHCARDS, json={
            "subject_id": sid, "front_md": "正面", "back_md": "背面", "mnemonic_hint": "提示",
        }), 201)
        url = f"{FLASHCARDS}/{card['id']}"
        assert card["interval_preview"] == NEW_INTERVALS
        assert card["fsrs_state"]["reps"] == 0

        payload = {"front_md": "新正面", "back_md": "新背面", "mnemonic_hint": None, "card_type": "qa"}
        changed = result(client.patch(url, json=payload))
        assert {key: changed[key] for key in payload} == payload | {"mnemonic_hint": ""}
        assert changed["fsrs_state"] == card["fsrs_state"]
        assert changed["interval_preview"] == NEW_INTERVALS
        assert result(client.patch(url, json={})) == changed
        result(client.patch(url, json={"front_md": ""}), 422)
        result(client.patch(url, json={"back_md": None}), 400)
        result(client.patch(url, json={"card_type": "mnemonic"}), 422)

        due = result(client.get(f"{FLASHCARDS}/due"))
        assert due and all(entry["interval_preview"] == NEW_INTERVALS for entry in due)

        review = {"client_review_id": "m8-review-001", "rating": 1}
        reviewed = result(client.post(f"{url}/review", json=review))
        after_review = result(client.patch(url, json={}))
        assert after_review["interval_preview"] == {"1": "1分钟", "2": "5分钟", "3": "1天", "4": "1天"}
        assert after_review["fsrs_state"] == reviewed["fsrs_state"]

        assert result(client.delete(url)) == {"ok": True, "id": card["id"]}
        assert all(item["id"] != card["id"] for item in result(client.get(f"{FLASHCARDS}/due")))
        result(client.patch(url, json={"front_md": "不存在"}), 404)
        result(client.delete(url), 404)
        result(client.post(f"{url}/review", json=review), 404)
        with sqlite3.connect(path) as db:
            assert db.execute("SELECT 1 FROM fsrs_states WHERE card_id = ?", (card["id"],)).fetchone() is None
            assert db.execute("SELECT 1 FROM fsrs_review_logs WHERE card_id = ?", (card["id"],)).fetchone() is None


def test_flashcard_preview_without_saved_state(open_app):
    with open_app() as (client, path):
        card = result(client.post(FLASHCARDS, json={
            "subject_id": subject_id(client), "front_md": "旧卡正面", "back_md": "旧卡背面",
        }), 201)
        with sqlite3.connect(path) as db:
            db.execute("DELETE FROM fsrs_states WHERE card_id = ?", (card["id"],))

        changed = result(client.patch(f"{FLASHCARDS}/{card['id']}", json={"back_md": "更新背面"}))
        assert changed["fsrs_state"] is None
        assert changed["interval_preview"] == NEW_INTERVALS


def test_wrong_book_tags_sort_batch_and_replay(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        frequent, recent, new, untouched = [add_question(client, sid) for _ in range(4)]
        submit(client, frequent, "m8-frequent-001", {"selected": "B"})
        submit(client, frequent, "m8-frequent-002", {"selected": "B"})
        submit(client, recent, "m8-recent-001", {"selected": "B"})
        frequent_entry = next(row for row in result(client.get(WRONG_BOOK)) if row["question_id"] == frequent["id"])
        url = f"{WRONG_BOOK}/{frequent_entry['id']}"
        assert frequent_entry["error_tag"] is None
        changed = result(client.patch(url, json={
            "error_tag": "concept", "mastery_status": "reviewing", "user_note_md": "保留备注",
        }))
        assert changed["error_tag"] == "concept"
        assert [row["id"] for row in result(client.get(WRONG_BOOK, params={"error_tag": "concept"}))] == [changed["id"]]
        result(client.patch(url, json={"error_tag": "unknown"}), 422)
        assert result(client.patch(url, json={"error_tag": None}))["error_tag"] is None

        batch = {"question_ids": [frequent["id"], new["id"], new["id"]], "error_tag": "reading"}
        assert result(client.post(f"{WRONG_BOOK}/batch", json=batch)) == {
            "added_count": 1, "updated_count": 1, "total": 2,
        }
        for repeated in (batch, {"question_ids": batch["question_ids"]}):
            assert result(client.post(f"{WRONG_BOOK}/batch", json=repeated)) == {
                "added_count": 0, "updated_count": 0, "total": 2,
            }
        assert result(client.post(f"{WRONG_BOOK}/batch", json={"question_ids": []})) == {
            "added_count": 0, "updated_count": 0, "total": 0,
        }
        result(client.post(f"{WRONG_BOOK}/batch", json={"question_ids": [untouched["id"], 999999]}), 404)

        with sqlite3.connect(path) as db:
            db.execute("UPDATE wrong_book SET last_wrong_at = '2026-01-01 00:00:00' WHERE question_id = ?", (new["id"],))
        rows = result(client.get(WRONG_BOOK))
        assert [row["question_id"] for row in rows] == [recent["id"], frequent["id"], new["id"]]
        sorted_rows = result(client.get(WRONG_BOOK, params={"sort_by": "wrong_count"}))
        assert [row["question_id"] for row in sorted_rows] == [frequent["id"], recent["id"], new["id"]]
        assert [row["wrong_count"] for row in sorted_rows] == [2, 1, 0]
        assert sorted_rows[0]["user_note_md"] == "保留备注"
        assert sorted_rows[0]["mastery_status"] == "reviewing"
        assert [row["error_tag"] for row in sorted_rows] == ["reading", None, "reading"]


def test_question_filters_and_pagination(client):
    sid = subject_id(client)
    node = add_node(client, sid, "M8 筛选")["id"]
    correct, wrong, manual = [add_question(client, sid, node_id=node) for _ in range(3)]
    judge = add_question(client, sid, node_id=node, q_type="judge", options_json=None, answer_json={"correct": True})
    submit(client, correct, "m8-correct-001", {"selected": "A"})
    submit(client, wrong, "m8-wrong-001", {"selected": "B"})
    result(client.post(f"{WRONG_BOOK}/batch", json={"question_ids": [manual["id"]]}))

    def list_filtered(**params):
        data = result(client.get(QUESTIONS, params={"subject_id": sid, "node_id": node, **params}))
        return data["total"], [row["id"] for row in data["items"]]

    all_ids = [correct["id"], wrong["id"], manual["id"], judge["id"]]
    wrong_ids = [wrong["id"], manual["id"]]
    assert list_filtered() == (4, all_ids)
    assert list_filtered(filter_mode="wrong") == (2, wrong_ids)
    assert list_filtered(only_wrong=True) == (2, wrong_ids)
    assert list_filtered(only_wrong=True, filter_mode="all") == (4, all_ids)
    assert list_filtered(filter_mode="unanswered") == (2, [manual["id"], judge["id"]])
    assert list_filtered(filter_mode="unanswered", q_type="judge") == (1, [judge["id"]])
    assert list_filtered(page=2, page_size=2) == (4, all_ids[2:])
    assert list_filtered(random=True, page_size=4)[0] == 4
    assert sorted(list_filtered(random=True, page_size=4)[1]) == all_ids
    total, sample = list_filtered(random=True, page_size=2, q_type="single")
    assert total == 3 and len(set(sample)) == 2 and set(sample) <= set(all_ids[:3])
    result(client.get(QUESTIONS, params={"filter_mode": "invalid"}), 422)


def test_startup_migrates_legacy_wrong_book(open_app):
    with open_app("legacy") as (client, path):
        question = add_question(client, subject_id(client))
        original = result(client.post(WRONG_BOOK, json={
            "question_id": question["id"], "user_note_md": "旧库备注",
        }), 201)
    with sqlite3.connect(path) as db:
        db.execute("ALTER TABLE wrong_book DROP COLUMN error_tag")
        assert "error_tag" not in {row[1] for row in db.execute("PRAGMA table_info(wrong_book)")}

    with open_app("legacy") as (client, _):
        assert result(client.get(WRONG_BOOK)) == [original]
        updated = result(client.patch(f"{WRONG_BOOK}/{original['id']}", json={"error_tag": "calculation"}))
        assert updated == original | {"error_tag": "calculation"}

    with open_app("legacy") as (client, _):
        assert result(client.get(WRONG_BOOK)) == [updated]
