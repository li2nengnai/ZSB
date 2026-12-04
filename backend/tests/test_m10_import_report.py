import json
import sqlite3
from itertools import count

from conftest import API, add_question, result, subject_id, submit
from test_m3_lan_sync import _pair, _pull, _push


def question_by_id(client, question_id):
    for page in count(1):
        data = result(client.get(f"{API}/questions", params={"page": page, "page_size": 200}))
        question = next((row for row in data["items"] if row["id"] == question_id), None)
        if question is not None:
            return question
        if page * data["page_size"] >= data["total"]:
            raise AssertionError(f"Question {question_id} missing")


def report_for(question_id):
    return {
        "id": "test-report", "created_at": "2026-04-01T00:00:00Z",
        "source_name": "导数复习", "source_kind": "chat_text", "file_count": 1, "ai_enhanced": False,
        "stats": dict.fromkeys((
            "inserted_notes", "inserted_flashcards", "inserted_questions", "exact_duplicates",
            "near_duplicates_merged", "near_duplicates_skipped", "ai_completed_count", "inbox_quarantined",
        ), 0) | {"inserted_questions": 1},
        "knowledge_summary_md": "导数表示函数在该点的瞬时变化率。",
        "subject_breakdown": [{
            "subject_code": "math1", "notes": 0, "questions": 1, "flashcards": 0,
            "covered_chapters": ["导数"], "missing_chapters": ["积分"],
        }],
        "highlights": ["导数的定义"], "action_suggestions": [],
        "inserted_note_ids": [], "inserted_question_ids": [question_id], "inserted_flashcard_ids": [],
    }


def test_provenance_filters_verify_and_pending_grading(client):
    sid = subject_id(client)
    question = add_question(client, sid, source_origin="ai_completed", needs_review=True)
    pending = add_question(client, sid, uid="wechat-missing-answer", answer_json={}, needs_review=True)
    assert pending["source_origin"] == "user_import"
    page = result(client.get(f"{API}/questions", params={"source_origin": "ai_completed", "needs_review": True}))
    assert [row["id"] for row in page["items"]] == [question["id"]]
    assert submit(client, pending, "m10-pending", {"choice": "A"})["grading_status"] == "pending_review"

    verified = result(client.post(f"{API}/questions/{question['id']}/verify-ai"))
    assert (verified["source_origin"], verified["needs_review"]) == ("user_import", False)
    assert verified["current_version"] == question["current_version"]
    for path in ("knowledge/notes", "flashcards"):
        rows = result(client.get(f"{API}/{path}", params={"source_origin": "official_research", "needs_review": False}))
        assert rows and all(row["source_origin"] == "official_research" and not row["needs_review"] for row in rows)


def test_reports_and_inbox_survive_restart_and_capsule(open_app):
    with open_app("report-origin") as (client, _):
        question = add_question(client, subject_id(client), uid="wechat-m10-derivative", answer_json={}, needs_review=True)
        result(client.post(f"{API}/questions/{question['id']}/verify-ai"))
        report = result(client.post(f"{API}/import-reports", json=report_for(question["id"])))
        assert report["inserted_question_ids"] == [question["id"]]
        note = result(client.post(f"{API}/import-reports/{report['id']}/save-note"))
        assert result(client.post(f"{API}/import-reports/{report['id']}/save-note")) == note
        inbox = {
            "id": "fragment", "created_at": report["created_at"], "source_name": report["source_name"],
            "source_kind": report["source_kind"], "subject_code": "math1", "raw_text": "���", "reason": "乱码",
        }
        assert result(client.post(f"{API}/import-inbox", json=inbox)) == inbox
        capsule = result(client.get(f"{API}/packages/export", params={"include_notes_content": True}))

    with open_app("report-origin") as (client, _):
        assert result(client.get(f"{API}/import-reports")) == [report]
        assert result(client.get(f"{API}/import-inbox")) == [inbox]
        assert result(client.delete(f"{API}/import-inbox", params={"id": inbox["id"]})) == {"deleted": True}
        assert result(client.get(f"{API}/import-inbox")) == []

    with open_app("report-copy") as (client, _):
        add_question(client, subject_id(client), uid="offset-ids")
        preview = result(client.post(f"{API}/packages/preview", files={
            "file": ("capsule.zsb.json", json.dumps(capsule).encode(), "application/json"),
        }))
        result(client.post(f"{API}/packages/confirm", json={
            "import_batch_id": preview["import_batch_id"], "duplicate_policy": "skip",
        }))
        restored = result(client.get(f"{API}/import-reports"))[0]
        assert restored["id"] == report["id"]
        assert restored["inserted_question_ids"] != report["inserted_question_ids"]
        restored_question = question_by_id(client, restored["inserted_question_ids"][0])
        assert restored_question["uid"] == question["uid"]
        assert restored_question["answer_json"] == {} and restored_question["needs_review"] is False
        assert result(client.get(f"{API}/import-inbox")) == [inbox]


def test_existing_sqlite_adds_provenance_and_backfills_legacy_uids(open_app):
    with open_app("m10-legacy") as (client, path):
        first = add_question(client, subject_id(client), uid="wechat-before-m10")
        second = add_question(client, subject_id(client), uid="hb-research-legacy-test")
    with sqlite3.connect(path) as connection:
        for table in ("questions", "knowledge_notes", "flashcards"):
            connection.execute(f"ALTER TABLE {table} DROP COLUMN source_origin")
            connection.execute(f"ALTER TABLE {table} DROP COLUMN needs_review")
    with open_app("m10-legacy") as (client, _):
        for row, source in ((first, "user_import"), (second, "official_research")):
            reloaded = question_by_id(client, row["id"])
            assert reloaded["source_origin"] == source
            assert reloaded["needs_review"] is False


def test_lan_sync_report_inbox_and_provenance(client):
    question = add_question(client, subject_id(client), uid="wechat-lan-sync")
    _, _, headers = _pair(client, "m10-peer")
    cursor = _pull(client, headers)["server_time"]
    stamp = "2030-01-01T00:00:00Z"
    report = report_for(0) | {"updated_at": stamp, "question_uids": [question["uid"]]}
    inbox = {
        "id": "lan-inbox", "created_at": stamp, "updated_at": stamp, "source_name": "LAN",
        "source_kind": "chat_text", "subject_code": "math1", "raw_text": "���", "reason": "乱码",
    }
    provenance = {
        "kind": "questions", "uid": question["uid"], "updated_at": stamp,
        "source_origin": "ai_completed", "needs_review": True,
    }
    pushed = result(_push(client, headers, "m10-push", {
        "import_reports": [report], "import_inbox": [inbox], "provenance": [provenance],
    }))
    assert {key: pushed["applied_counts"][key] for key in ("import_reports", "import_inbox", "provenance")} == {
        "import_reports": 1, "import_inbox": 1, "provenance": 1,
    }
    assert result(client.get(f"{API}/import-reports"))[0]["inserted_question_ids"] == [question["id"]]
    assert result(client.get(f"{API}/import-inbox"))[0]["id"] == inbox["id"]
    assert result(client.get(f"{API}/questions", params={"source_origin": "ai_completed"}))["total"] == 1
    result(client.delete(f"{API}/import-inbox", params={"id": inbox["id"]}))
    pulled = _pull(client, headers, cursor)["payload"]
    assert pulled["import_reports"][0]["question_uids"] == [question["uid"]]
    assert pulled["import_inbox"][0]["deleted"] is True
    assert any(
        row["uid"] == question["uid"] and row["needs_review"] for row in pulled["provenance"]
    )
