from datetime import datetime

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.routers import sync
from conftest import API, add_question, result, subject_id


PROGRESS = f"{API}/sync/local-progress"
OLDER = "2099-01-01T08:00:00Z"
NEWER = "2099-01-01T09:00:00Z"


@pytest.fixture
def progress(client):
    sid = subject_id(client)
    question = add_question(client, sid)
    card = result(client.post(f"{API}/flashcards", json={
        "subject_id": sid, "front_md": "测试正面", "back_md": "测试背面",
    }), 201)
    result(client.post(f"{API}/knowledge/notes", json={
        "subject_id": sid, "title": "测试笔记", "raw_text_md": "测试正文",
    }), 201)
    profile = next(row for row in result(client.get(f"{API}/exam-profiles")) if row["is_default"])
    return {
        "attempt_logs": [{"question_uid": question["uid"], "client_submission_id": "cloud-attempt",
                          "grading_status": "wrong", "created_at": OLDER}],
        "wrong_book": [{"question_uid": question["uid"], "wrong_count": 2,
                        "last_wrong_at": OLDER, "updated_at": OLDER}],
        "fsrs_states": [{"card_uid": card["uid"], "state": "review", "reps": 1,
                         "due_at": NEWER, "updated_at": OLDER}],
        "fsrs_review_logs": [{"card_uid": card["uid"], "client_review_id": "cloud-review",
                              "rating": 3, "reviewed_at": OLDER}],
        "daily_plans": [{"exam_year": profile["exam_year"], "plan_date": "2099-01-01",
                         "target_questions": 40, "target_flashcards": 30, "target_focus_minutes": 90,
                         "updated_at": OLDER}],
        "focus_sessions": [{"subject_code": "math1", "client_session_id": "cloud-focus",
                            "study_date": "2099-01-01", "duration_minutes": 25,
                            "started_at": OLDER, "completed_at": NEWER}],
        "admission_targets": [{"school_name": "测试大学", "undergrad_major": "计算机科学与技术",
                               "target_score": 350, "updated_at": OLDER}],
    }


@pytest.mark.parametrize("ip", ["127.0.0.1", "::1", "testclient"])
def test_loopback_can_export_and_apply(client, ip):
    local = TestClient(client.app, base_url="http://localhost", client=(ip, 40000))
    result(local.get(PROGRESS))
    assert result(local.post(PROGRESS, json={}))["applied"] == 0


def test_non_loopback_is_denied_by_middleware_and_router(client):
    # The outer Host middleware rejects LAN peers before dispatch in the full app.
    peer = ("192.168.1.20", 40000)
    remote = TestClient(client.app, base_url="http://localhost", client=peer)
    result(remote.get(PROGRESS), 403)
    result(remote.post(PROGRESS, json={}), 403)

    router_app = FastAPI(exception_handlers=client.app.exception_handlers)
    router_app.include_router(sync.router, prefix=API)
    with TestClient(router_app, base_url="http://localhost", client=peer) as remote:
        assert result(remote.get(PROGRESS), 403)["code"] == "ERR_SYNC_LOCAL_ONLY"
        assert result(remote.post(PROGRESS, json={}), 403)["code"] == "ERR_SYNC_LOCAL_ONLY"


def test_round_trip_all_progress_without_content_and_skip_replay(client, progress):
    assert result(client.post(PROGRESS, json=progress)) == {
        "applied": 7, "skipped": 0, "breakdown": dict.fromkeys(progress, 1),
    }
    exported = result(client.get(PROGRESS))
    assert exported.keys() == progress.keys()
    for domain, (expected,) in progress.items():
        matches = [
            row for row in exported[domain]
            if all(
                datetime.fromisoformat(row[key]) == datetime.fromisoformat(value)
                if key.endswith("_at") else row[key] == value
                for key, value in expected.items()
            )
        ]
        assert len(matches) == 1, domain
        assert not {"id", "user_id", "subject_id", "card_id", "question_id", "exam_profile_id"} & matches[0].keys()
    assert result(client.post(PROGRESS, json=progress)) == {
        "applied": 0, "skipped": 7, "breakdown": dict.fromkeys(progress, 0),
    }
    assert result(client.get(PROGRESS)) == exported


def test_wrong_book_and_fsrs_lww_preserve_max_wrong_count(client, progress):
    wrong, = progress["wrong_book"]
    state, = progress["fsrs_states"]
    assert result(client.post(PROGRESS, json={"wrong_book": [wrong], "fsrs_states": [state]}))["applied"] == 2
    newer = {
        "wrong_book": [wrong | {"wrong_count": 1, "mastery_status": "mastered",
                                "user_note_md": "新备注", "updated_at": NEWER}],
        "fsrs_states": [state | {"reps": 5, "updated_at": NEWER}],
    }
    assert result(client.post(PROGRESS, json=newer))["applied"] == 2
    older = {
        "wrong_book": [wrong | {"wrong_count": 7, "user_note_md": "旧备注"}],
        "fsrs_states": [state],
    }
    merged = result(client.post(PROGRESS, json=older))
    assert (merged["applied"], merged["skipped"]) == (1, 1)
    assert merged["breakdown"]["wrong_book"] == 1
    assert merged["breakdown"]["fsrs_states"] == 0

    exported = result(client.get(PROGRESS))
    wrong_row = next(row for row in exported["wrong_book"] if row["question_uid"] == wrong["question_uid"])
    state_row = next(row for row in exported["fsrs_states"] if row["card_uid"] == state["card_uid"])
    assert (wrong_row["mastery_status"], wrong_row["user_note_md"], wrong_row["wrong_count"]) == ("mastered", "新备注", 7)
    assert state_row["reps"] == 5
    assert datetime.fromisoformat(wrong_row["updated_at"]) == datetime.fromisoformat(NEWER)
    assert datetime.fromisoformat(state_row["updated_at"]) == datetime.fromisoformat(NEWER)
