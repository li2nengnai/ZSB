from conftest import API, add_question, result, subject_id, submit


def test_practice_submit_returns_wrong_book_row_id(client):
    sid = subject_id(client)
    question = add_question(client, sid, q_type="multiple", answer_json={"correct": ["A", "B"]})

    wrong = submit(client, question, "v021-wrong", {"selected": []})
    assert wrong["grading_status"] == "wrong"
    entries = result(client.get(f"{API}/wrong-book", params={"subject_id": sid}))
    assert len(entries) == 1
    assert entries[0]["question_id"] == question["id"]
    wrong_book_id = entries[0]["id"]
    assert wrong_book_id is not None
    assert wrong["wrong_book_id"] == wrong_book_id

    partial = submit(client, question, "v021-partial", {"selected": ["B"]})
    assert partial["grading_status"] == "partial"
    assert partial["wrong_book_id"] == wrong_book_id

    replay = submit(client, question, "v021-wrong", {"selected": []})
    assert replay["duplicate"] is True
    assert replay["wrong_book_id"] == wrong_book_id

    correct = submit(client, question, "v021-correct", {"selected": ["A", "B"]})
    assert correct["grading_status"] == "correct"
    assert correct["wrong_book_id"] is None
