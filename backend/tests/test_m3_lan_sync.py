from datetime import datetime, timedelta
from hashlib import sha256
import socket
import sqlite3
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
import pytest

from app.config import settings
from conftest import API, add_question, result, submit


SYNC = f"{API}/sync"
TOKEN = "X-ZSB-Sync-Token"
HISTORICAL = "2020-01-01T00:00:00Z"


@pytest.fixture
def sync_app(open_app):
    with open_app(seeded=False) as (client, path):
        with sqlite3.connect(path) as db:
            db.execute("""INSERT INTO subjects
                (id, code, name, category, sort_order, created_at, updated_at)
                VALUES (1, 'math1', '数学', 'professional', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""")
        yield client, path


def _rows(path, sql):
    with sqlite3.connect(path) as db:
        return db.execute(sql).fetchall()


def _claim(client, code, device_id="iphone-1"):
    return client.post(f"{SYNC}/pair/claim", json={
        "pairing_code": code, "device_id": device_id, "device_name": "学习用手机", "platform": "ios",
    })


def _pair(client, device_id="iphone-1"):
    start = result(client.post(f"{SYNC}/pair/start"))
    claim = result(_claim(client, start["pairing_code"], device_id))
    return start, claim, {TOKEN: claim["sync_token"]}


def _push(client, headers, key, payload):
    return client.post(f"{SYNC}/push", headers=headers, json={"client_sync_id": key, "payload": payload})


def _pull(client, headers, since=None):
    return result(client.get(f"{SYNC}/changes", headers=headers, params={"since": since} if since else {}))


def _card(client):
    return result(client.post(f"{API}/flashcards", json={
        "subject_id": 1, "uid": "same-card-on-both-devices", "front_md": "问题", "back_md": "答案",
    }), 201)


def test_pair_round_trip_all_progress_and_audit(sync_app, monkeypatch):
    client, path = sync_app
    monkeypatch.setattr(settings, "host", "0.0.0.0")
    monkeypatch.setattr(socket, "getaddrinfo", lambda *_: [
        (socket.AF_INET, 0, 0, "", (ip, 0)) for ip in ("192.168.1.10", "127.0.0.1", "8.8.8.8", "10.0.0.1")
    ])
    peer = TestClient(client.app, base_url="http://192.168.1.10:8000", client=("192.168.1.20", 50000))
    start = result(client.post(f"{SYNC}/pair/start", json={"ttl_seconds": 60}))
    status = result(client.get(f"{SYNC}/status"))
    code = start["pairing_code"]
    assert len(code) == 6 and code.isascii() and code.isdigit()
    assert status["lan_addresses"] == ["10.0.0.1", "192.168.1.10"]
    assert status["listening_on_lan"] is True and status["port"] == settings.port
    assert status["active_pairing_code_masked"] == f"{code[:2]}**{code[-2:]}"
    assert status["active_pairing_expires_at"] == start["expires_at"]
    assert start["lan_urls"] == [f"http://{ip}:{settings.port}" for ip in status["lan_addresses"]]
    assert parse_qs(urlsplit(start["pair_uri"]).query) == {
        "host": ["10.0.0.1"], "port": [str(settings.port)], "code": [code],
    }
    assert _rows(path, "SELECT code_hash FROM sync_pairing_sessions") == [(sha256(code.encode()).hexdigest(),)]

    claim = result(_claim(peer, code))
    token = claim["sync_token"]
    headers = {TOKEN: token}
    assert claim["device"]["last_ip"] == "192.168.1.20"
    assert _rows(path, "SELECT token_hash FROM sync_devices") == [(sha256(token.encode()).hexdigest(),)]
    ping = result(peer.get(f"{SYNC}/ping", headers=headers))
    assert (ping["status"], ping["device_id"], ping["app"]) == ("ok", "iphone-1", settings.app_name)

    question = add_question(client, 1)
    card = _card(client)
    baseline = _pull(peer, headers)
    assert baseline["total_items"] == 4
    assert baseline["payload"]["workspace_state"] is not None
    assert baseline["payload"]["questions"][0]["uid"] == question["uid"]
    assert baseline["payload"]["flashcards"][0]["uid"] == card["uid"]
    assert baseline["payload"]["fsrs_states"][0]["card_uid"] == card["uid"]
    updated = (datetime.fromisoformat(baseline["server_time"]) + timedelta(microseconds=1)).isoformat()
    profile = next(row for row in result(client.get(f"{API}/exam-profiles")) if row["is_default"])

    payload = {
        "attempt_logs": [{"question_uid": question["uid"], "client_submission_id": "on-phone",
                          "grading_status": "wrong", "user_answer_json": {"selected": "B"}, "created_at": HISTORICAL}],
        "wrong_book": [{"question_uid": question["uid"], "last_wrong_at": HISTORICAL, "updated_at": updated}],
        "fsrs_states": [{"card_uid": card["uid"], "state": "review", "reps": 3,
                         "due_at": updated, "updated_at": updated}],
        "fsrs_review_logs": [{"card_uid": card["uid"], "client_review_id": "card-review", "rating": 3,
                              "reviewed_at": HISTORICAL}],
        "daily_study_plans": [{"exam_year": profile["exam_year"], "plan_date": "2026-11-30",
                               "target_questions": 40, "target_flashcards": 30, "target_focus_minutes": 90,
                               "updated_at": updated}],
        "focus_sessions": [{"subject_code": "math1", "client_session_id": "focus-on-phone",
                            "study_date": "2026-11-30", "duration_minutes": 25,
                            "started_at": HISTORICAL, "completed_at": updated}],
        "admission_targets": [{"school_name": "测试大学", "undergrad_major": "计算机科学与技术",
                               "target_score": 350, "updated_at": updated}],
        "workspace_state": {"last_route": "/practice", "updated_at": updated},
    }
    pushed = result(_push(peer, headers, "first-push", payload))
    assert pushed["idempotent_replay"] is False
    assert pushed["applied_counts"] == dict.fromkeys(payload, 1)
    assert pushed["skipped_counts"] == dict.fromkeys(payload, 0)
    pulled = _pull(peer, headers, baseline["server_time"])
    assert pulled["since"] == baseline["server_time"] and pulled["total_items"] == 10
    for domain, records in payload.items():
        expected = records[0] if isinstance(records, list) else records
        actual = pulled["payload"][domain]
        actual = actual[0] if isinstance(actual, list) else actual
        for field, value in expected.items():
            if field.endswith("_at"):
                assert datetime.fromisoformat(actual[field]) == datetime.fromisoformat(value)
            else:
                assert actual[field] == value
        assert not ({"id", "user_id", "question_id", "card_id", "subject_id", "exam_profile_id"} & actual.keys())

    status = result(client.get(f"{SYNC}/status"))
    assert status["active_pairing_code_masked"] is None
    assert [log["direction"] for log in status["recent_logs"]] == ["pull", "push", "pull"]
    assert status["recent_logs"][0]["pulled_count"] == 10
    assert status["recent_logs"][1]["pushed_applied"] == 8
    assert status["devices"][0]["last_sync_at"] == pulled["server_time"]
    assert status["devices"][0]["last_ip"] == "192.168.1.20"
    assert token not in str(status) and "token_hash" not in str(status)

    submit(client, question, "on-desktop", {"selected": "A"})
    delta = _pull(peer, headers, pulled["server_time"])
    assert delta["total_items"] == 1
    assert [item["client_submission_id"] for item in delta["payload"]["attempt_logs"]] == ["on-desktop"]
    for _ in range(20):
        _pull(peer, headers, delta["server_time"])
    assert len(result(client.get(f"{SYNC}/status"))["recent_logs"]) == 20


def test_phone_import_and_desktop_changes_converge(sync_app):
    client, path = sync_app
    _, _, headers = _pair(client)
    before = _pull(client, headers)["server_time"]
    stamp = "2020-01-02T00:00:00Z"
    note_uid, card_uid, question_uid = "wechat-note", "wechat-card", "wechat-question"
    common = {"subject_code": "math1", "source_origin": "user_import", "updated_at": stamp}
    phone = {
        "knowledge_notes": [common | {"uid": note_uid, "title": "手机笔记", "raw_text_md": "微信原文"}],
        "flashcards": [common | {"uid": card_uid, "card_type": "qa", "front_md": "手机闪卡", "back_md": "答案"}],
        "questions": [common | {"uid": question_uid, "q_type": "single", "stem_md": "手机导入题",
                               "options_json": {"A": "正确", "B": "错误"}, "answer_json": {"correct": "A"},
                               "current_version": 2, "content_hash": ""}],
        "attempt_logs": [{"question_uid": question_uid, "client_submission_id": "phone-wrong", "question_version": 1,
                          "grading_status": "wrong", "user_answer_json": {"selected": "B"}, "created_at": stamp}],
        "wrong_book": [{"question_uid": question_uid, "wrong_count": 2, "last_wrong_at": stamp, "updated_at": stamp}],
        "fsrs_states": [{"card_uid": card_uid, "state": "review", "reps": 1, "due_at": stamp, "updated_at": stamp}],
        "fsrs_review_logs": [{"card_uid": card_uid, "client_review_id": "phone-review", "rating": 3, "reviewed_at": stamp}],
    }
    pushed = result(_push(client, headers, "phone-import", phone))
    assert all(pushed["applied_counts"][domain] == 1 for domain in phone)
    assert _rows(path, "SELECT version FROM question_versions ORDER BY version") == [(1,), (2,)]
    assert _rows(path, "SELECT question_version FROM attempt_logs") == [(1,)]
    replay = result(_push(client, headers, "phone-import", phone))
    assert replay["idempotent_replay"] is True and not replay["applied_counts"]

    desktop_note = result(client.post(f"{API}/knowledge/notes", json={
        "subject_id": 1, "title": "电脑笔记", "raw_text_md": "电脑新增",
    }), 201)
    desktop_question = add_question(client, 1, stem_md="电脑题")
    assert submit(client, desktop_question, "desktop-wrong", {"selected": "B"})["grading_status"] == "wrong"
    imported_id, = _rows(path, "SELECT id FROM knowledge_notes WHERE uid = 'wechat-note'")[0]
    result(client.put(f"{API}/knowledge/notes/{imported_id}", json={"title": "电脑更新手机笔记"}))

    older = HISTORICAL
    stale = result(_push(client, headers, "phone-stale", {
        "knowledge_notes": [phone["knowledge_notes"][0] | {"title": "旧笔记", "updated_at": older}],
        "wrong_book": [phone["wrong_book"][0] | {"wrong_count": 7, "user_note_md": "旧备注", "updated_at": older}],
    }))
    assert stale["skipped_counts"]["knowledge_notes"] == 1
    assert stale["applied_counts"]["wrong_book"] == 1

    pull = _pull(client, headers, before)
    changes = pull["payload"]
    assert pull["since"] == before
    assert {row["uid"]: row["title"] for row in changes["knowledge_notes"]} == {
        note_uid: "电脑更新手机笔记", desktop_note["uid"]: "电脑笔记",
    }
    assert {row["uid"] for row in changes["questions"]} == {question_uid, desktop_question["uid"]}
    assert [row["uid"] for row in changes["flashcards"]] == [card_uid]
    assert {row["client_submission_id"] for row in changes["attempt_logs"]} == {"phone-wrong", "desktop-wrong"}
    assert {row["question_uid"]: (row["wrong_count"], row["user_note_md"]) for row in changes["wrong_book"]} == {
        question_uid: (7, ""), desktop_question["uid"]: (1, ""),
    }
    assert [row["client_review_id"] for row in changes["fsrs_review_logs"]] == ["phone-review"]
    assert {row["card_uid"]: row["reps"] for row in changes["fsrs_states"]} == {
        card_uid: 1, f"wrong-fsrs-{desktop_question['uid']}": 0,
    }
    assert changes == _pull(client, headers)["payload"]
    repush = result(_push(client, headers, "converged-phone", changes))
    assert not any(repush["applied_counts"].values())
    assert _pull(client, headers, pull["server_time"])["total_items"] == 0


def test_pairing_single_use_expiry_lockout_and_stop(sync_app):
    client, path = sync_app
    start, _, _ = _pair(client)
    result(_claim(client, start["pairing_code"], "ipad-1"), 401)
    old = result(client.post(f"{SYNC}/pair/start"))
    current = result(client.post(f"{SYNC}/pair/start"))
    assert result(client.post(f"{SYNC}/pair/stop")) == {"revoked_sessions": 1}
    assert result(client.post(f"{SYNC}/pair/stop")) == {"revoked_sessions": 0}
    for code in (old["pairing_code"], current["pairing_code"]):
        result(_claim(client, code), 401)

    expired = result(client.post(f"{SYNC}/pair/start"))
    with sqlite3.connect(path) as db:
        db.execute("UPDATE sync_pairing_sessions SET expires_at = '2020-01-01' WHERE status = 'active'")
    assert result(client.get(f"{SYNC}/status"))["active_pairing_expires_at"] is None
    result(_claim(client, expired["pairing_code"]), 401)

    live = result(client.post(f"{SYNC}/pair/start"))
    code = live["pairing_code"]
    wrong = f"{(int(code) + 1) % 1_000_000:06d}"
    for failure in range(1, 6):
        result(_claim(client, wrong), 401)
        assert _rows(path, "SELECT failed_attempts, status FROM sync_pairing_sessions ORDER BY id DESC LIMIT 1") == [
            (failure, "active" if failure < 5 else "expired"),
        ]
    result(_claim(client, code), 401)
    assert _rows(path, "SELECT status FROM sync_pairing_sessions ORDER BY id") == [
        ("claimed",), ("revoked",), ("revoked",), ("expired",), ("expired",),
    ]


def test_revoke_and_repair_rotates_token(sync_app):
    client, _ = sync_app
    _, claim, headers = _pair(client)
    result(client.delete(f"{SYNC}/devices/missing-device"), 404)
    assert result(client.delete(f"{SYNC}/devices/iphone-1")) == {"revoked": True}
    assert result(client.get(f"{SYNC}/status"))["devices"][0]["is_revoked"] is True
    for response in (
        client.get(f"{SYNC}/ping", headers=headers),
        client.get(f"{SYNC}/changes", headers=headers),
        _push(client, headers, "revoked-push", {}),
        client.get(f"{SYNC}/ping"),
    ):
        assert result(response, 401)["code"] == "ERR_SYNC_UNAUTHORIZED"
    _, renewed, new_headers = _pair(client)
    assert renewed["device"]["id"] == claim["device"]["id"]
    assert renewed["device"]["is_revoked"] is False
    assert new_headers != headers
    result(client.get(f"{SYNC}/ping", headers=new_headers))
    result(client.get(f"{SYNC}/ping", headers=headers), 401)


def test_push_replay_natural_key_duplicates_and_unknown_uids(sync_app):
    client, path = sync_app
    _, _, headers = _pair(client)
    question = add_question(client, 1)
    card = _card(client)
    attempt = {"question_uid": question["uid"], "client_submission_id": "first",
               "grading_status": "correct", "created_at": HISTORICAL}
    review = {"card_uid": card["uid"], "client_review_id": "review", "rating": 3, "reviewed_at": HISTORICAL}
    payload = {
        "attempt_logs": [attempt, attempt, attempt | {"question_uid": "unknown", "client_submission_id": "skip"}],
        "wrong_book": [{"question_uid": "unknown", "last_wrong_at": HISTORICAL, "updated_at": HISTORICAL}],
        "fsrs_states": [{"card_uid": "unknown", "due_at": HISTORICAL, "updated_at": HISTORICAL}],
        "fsrs_review_logs": [review, review, review | {"card_uid": "unknown", "client_review_id": "skip"}],
    }
    first = result(_push(client, headers, "push-same", payload))
    assert first["applied_counts"]["attempt_logs"] == first["applied_counts"]["fsrs_review_logs"] == 1
    assert {key: first["skipped_counts"][key] for key in payload} == {
        "attempt_logs": 2, "wrong_book": 1, "fsrs_states": 1, "fsrs_review_logs": 2,
    }
    replay = result(_push(client, headers, "push-same", {
        "attempt_logs": [attempt | {"client_submission_id": "would-have-inserted"}],
    }))
    assert replay["idempotent_replay"] is True and replay["server_time"] == first["server_time"]
    assert _rows(path, "SELECT client_submission_id FROM attempt_logs") == [("first",)]
    assert _rows(path, "SELECT client_review_id FROM fsrs_review_logs") == [("review",)]
    assert _rows(path, "SELECT direction, pushed_applied, pushed_skipped FROM sync_event_logs") == [("push", 2, 6)]
    assert result(client.get(f"{SYNC}/status"))["devices"][0]["last_sync_at"] == first["server_time"]


def test_failed_push_rolls_back_progress_and_audit(sync_app):
    client, path = sync_app
    _, _, headers = _pair(client)
    question = add_question(client, 1)
    payload = {
        "attempt_logs": [{"question_uid": question["uid"], "client_submission_id": "atomic",
                          "grading_status": "correct", "created_at": HISTORICAL}],
        "workspace_state": {"timezone": "Not/A/TimeZone", "updated_at": HISTORICAL},
    }
    assert result(_push(client, headers, "atomic-push", payload), 400)["code"] == "ERR_INVALID_TIMEZONE"
    assert _rows(path, "SELECT id FROM attempt_logs") == []
    assert _rows(path, "SELECT id FROM sync_event_logs") == []
    payload["workspace_state"]["timezone"] = "UTC"
    pushed = result(_push(client, headers, "atomic-push", payload))
    assert pushed["idempotent_replay"] is False
    assert pushed["applied_counts"]["attempt_logs"] == 1


def test_lww_and_wrong_count_max_with_utc_offsets(sync_app):
    client, path = sync_app
    _, _, headers = _pair(client)
    question = add_question(client, 1)
    card = _card(client)
    workspace = result(client.get(f"{API}/workspace/state"))
    newer = "2090-02-02T19:00:00+08:00"
    older = "2090-02-02T11:30:00+01:00"
    latest = "2090-02-02T12:00:00Z"

    def changes(stamp, count, label, reps):
        return {
            "wrong_book": [{"question_uid": question["uid"], "wrong_count": count, "user_note_md": label,
                            "last_wrong_at": stamp, "updated_at": stamp}],
            "fsrs_states": [{"card_uid": card["uid"], "reps": reps, "due_at": stamp, "updated_at": stamp}],
            "workspace_state": {"last_route": f"/{label}", "updated_at": stamp},
        }

    result(_push(client, headers, "lww-initial", changes(newer, 3, "newer", 8)))
    stale = result(_push(client, headers, "lww-older", changes(older, 10, "older", 1)))
    assert [stale["applied_counts"][domain] for domain in ("wrong_book", "fsrs_states", "workspace_state")] == [1, 0, 0]
    merged = _pull(client, headers)["payload"]
    wrong, = merged["wrong_book"]
    assert (wrong["wrong_count"], wrong["user_note_md"]) == (10, "newer")
    assert datetime.fromisoformat(wrong["updated_at"]) == datetime.fromisoformat(newer)
    assert merged["fsrs_states"][0]["reps"] == 8
    assert merged["workspace_state"]["last_route"] == "/newer"

    result(_push(client, headers, "lww-latest", changes(latest, 2, "latest", 10)))
    merged = _pull(client, headers)["payload"]
    assert (merged["wrong_book"][0]["wrong_count"], merged["wrong_book"][0]["user_note_md"]) == (10, "latest")
    assert merged["fsrs_states"][0]["reps"] == 10
    assert merged["workspace_state"]["last_route"] == "/latest"
    assert _rows(path, "SELECT active_profile_id FROM user_workspace_state") == [(workspace["active_profile_id"],)]


def test_sync_security_and_export_credentials(sync_app):
    client, path = sync_app
    _, claim, headers = _pair(client)
    private_host = {"Host": "192.168.1.10:8000"}
    result(client.get(f"{SYNC}/ping", headers=headers | private_host))
    for method, endpoint in (
        ("GET", f"{API}/questions"), ("GET", f"{API}/ai/providers"),
        ("GET", f"{SYNC}/status"), ("POST", f"{SYNC}/pair/start"),
        ("POST", f"{SYNC}/pair/stop"), ("DELETE", f"{SYNC}/devices/iphone-1"),
        ("GET", f"{SYNC}/ping/"),
    ):
        response = client.request(method, endpoint, headers=private_host, follow_redirects=False)
        assert result(response, 403)["code"] == "ERR_INVALID_HOST"
    for host in ("evil.com", "8.8.8.8", "169.254.0.1", "192.168.1.1.evil.com"):
        response = client.get(f"{SYNC}/ping", headers=headers | {"Host": host})
        assert result(response, 403)["code"] == "ERR_INVALID_HOST"

    peer = TestClient(client.app, base_url="http://192.168.1.10:8000", client=("172.16.0.9", 50000))
    foreign = TestClient(client.app, base_url="http://192.168.1.10:8000", client=("8.8.8.8", 50000))
    assert result(foreign.get(f"{SYNC}/ping", headers=headers), 403)["code"] == "ERR_INVALID_HOST"
    assert result(peer.post(f"{SYNC}/pair/start", headers={"Host": "localhost"}), 403)["code"] == "ERR_INVALID_HOST"
    for endpoint in (f"{API}/questions", f"{API}/ai/providers"):
        assert result(peer.get(endpoint, headers={"Host": "localhost"}), 403)["code"] == "ERR_INVALID_HOST"
    for origin in ("https://evil.com", "http://192.168.1.10", "https://192.168.1.10:8000", "null"):
        via_origin = headers | {"Origin": origin}
        assert result(peer.get(f"{SYNC}/ping", headers=via_origin), 403)["code"] == "ERR_INVALID_ORIGIN"
        assert result(_push(peer, via_origin, "origin-rejected", {}), 403)["code"] == "ERR_INVALID_ORIGIN"
    result(peer.get(f"{SYNC}/ping", headers=headers | {"Origin": "tauri://localhost"}))
    result(_push(peer, headers | {"Origin": "http://192.168.1.10:8000"}, "same-origin", {}))
    preflight = client.options(f"{SYNC}/push", headers={
        "Origin": "tauri://localhost", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": TOKEN,
    })
    assert preflight.status_code == 200 and TOKEN.lower() in preflight.headers["access-control-allow-headers"].lower()

    credential = "env:PRIVATE_TEST_AI_CREDENTIAL"
    provider = result(client.post(f"{API}/ai/providers", json={
        "name": "private-test-provider", "base_url": "https://api.openai.com/v1", "credential_ref": credential,
    }), 201)
    result(client.put(f"{API}/ai/routes", json={
        "routes": [{"task_type": "explain_wrong", "primary_provider_id": provider["id"]}],
    }))
    result(client.put(f"{API}/workspace/state", json={"practice_cursors_json": {
        "math1": {"cursor": 1, "api_key": "hidden-key", "token_hash": "hidden-hash"},
    }}))
    response = peer.get(f"{SYNC}/changes", headers=headers)
    assert result(response)["payload"]["workspace_state"]["practice_cursors_json"] == {"math1": {"cursor": 1}}
    token_hash, = _rows(path, "SELECT token_hash FROM sync_devices")[0]
    for private in (
        "ai_providers", "ai_task_routes", "private-test-provider", credential,
        "credential_ref", "api_key", "hidden-key", "token_hash", token_hash, "hidden-hash", claim["sync_token"],
    ):
        assert private not in response.text
