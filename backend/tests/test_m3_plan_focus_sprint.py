from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import sqlite3

import pytest

from app.config import settings
from app.routers import policy
from app.services import plan_service
from conftest import API, add_node, add_question, result, subject_id, submit

PLAN = f"{API}/plan/today"
SESSIONS = f"{API}/focus/sessions"
STATS = f"{API}/focus/stats"
SPRINT = f"{API}/sprint/overview"
NOW = datetime(2026, 11, 30, 19, tzinfo=timezone.utc)
DAY_START = datetime(2026, 11, 29, 20, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def fixed_clock(monkeypatch):
    monkeypatch.setattr(plan_service, "utc_now", lambda: NOW)
    monkeypatch.setattr(policy, "utc_now", lambda: NOW)


def _write(path, statement, values=()):
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute(statement, values)


def _rows(path, statement):
    with sqlite3.connect(path) as db:
        return db.execute(statement).fetchall()


def _sqlite_stamp(stamp):
    return stamp.replace(tzinfo=None).isoformat(sep=" ", timespec="microseconds")


def _focus(client, key, minutes=25, **fields):
    return result(client.post(SESSIONS, json={
        "client_session_id": key, "duration_minutes": minutes, **fields,
    }))


def _card(client, sid, **fields):
    return result(client.post(f"{API}/flashcards", json={
        "subject_id": sid, "front_md": "问题", "back_md": "答案", **fields,
    }), 201)


def _review(client, card_id, key):
    result(client.post(f"{API}/flashcards/{card_id}/review", json={
        "client_review_id": key, "rating": 3,
    }))


def _set_exam_date(client, profile_id, exam_date):
    result(client.put(f"{API}/exam-profiles/{profile_id}", json={"exam_date": exam_date}))


def test_today_profile_defaults_and_non_null_upsert(open_app):
    with open_app() as (client, path):
        profiles = result(client.get(f"{API}/exam-profiles"))
        default = next(row for row in profiles if row["is_default"])
        other = next(row for row in profiles if row["exam_year"] == 2026)
        assert default["exam_year"] == 2027
        assert _rows(path, "SELECT user_id, active_profile_id, timezone, day_rollover_hour FROM user_workspace_state") == [
            (settings.default_user_id, default["id"], settings.default_timezone, settings.day_rollover_hour),
        ]
        normal = result(client.get(PLAN))
        assert (normal["exam_profile_id"], normal["plan_date"]) == (default["id"], "2026-11-30")
        assert (normal["exam_date"], normal["days_remaining"]) == (None, None)
        assert (normal["target_questions"], normal["target_flashcards"], normal["target_focus_minutes"]) == (30, 25, 90)
        assert normal["is_sprint_window"] is False
        assert result(client.get(PLAN)) == normal
        assert _rows(path, "SELECT id FROM daily_study_plans") == []

        result(client.put(f"{API}/workspace/state", json={"active_profile_id": other["id"]}))
        for exam_date, remaining, sprint in (
            ("2027-01-01", 31, False), ("2026-12-31", 30, True),
            ("2026-12-01", 0, True), ("2026-11-30", -1, False),
            (None, None, False),
        ):
            _set_exam_date(client, other["id"], exam_date)
            plan = result(client.get(PLAN))
            assert plan["exam_profile_id"] == other["id"]
            assert plan["exam_profile_name"] == other["name"]
            assert (plan["exam_date"], plan["days_remaining"], plan["is_sprint_window"]) == (
                exam_date, remaining, sprint,
            )
            targets = (45, 40, 120) if sprint else (30, 25, 90)
            assert (plan["target_questions"], plan["target_flashcards"], plan["target_focus_minutes"]) == targets

        _set_exam_date(client, other["id"], "2026-12-31")
        updated = result(client.put(PLAN, json={"target_questions": 50, "note": "优先数学"}))
        assert updated["target_questions"] == 50
        assert updated["target_flashcards"] == 40
        assert updated["target_focus_minutes"] == 120
        assert updated["note"] == "优先数学"
        updated = result(client.put(PLAN, json={
            "target_questions": None, "target_flashcards": 37, "note": None,
        }))
        assert updated["target_questions"] == 50
        assert updated["target_flashcards"] == 37
        assert updated["note"] == "优先数学"
        assert result(client.get(PLAN)) == updated

        result(client.put(f"{API}/workspace/state", json={"active_profile_id": None}))
        assert result(client.get(PLAN)) == normal
        _write(path, "DELETE FROM user_workspace_state")
        assert result(client.get(PLAN)) == normal
        assert _rows(path, "SELECT exam_profile_id, plan_date FROM daily_study_plans") == [
            (other["id"], "2026-11-30"),
        ]


def test_today_aggregates_only_valid_activity_and_allocates_targets(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        question = add_question(client, sid)
        for key, answer, stamp in (
            ("attempt-start", "A", DAY_START),
            ("attempt-today", "B", NOW),
            ("attempt-before", "A", DAY_START - timedelta(microseconds=1)),
            ("attempt-next", "A", DAY_START + timedelta(days=1)),
            ("attempt-memorize", "A", NOW),
        ):
            attempt = submit(client, question, key, {"selected": answer})
            _write(path, "UPDATE attempt_logs SET created_at = ? WHERE id = ?",
                   (_sqlite_stamp(stamp), attempt["attempt_id"]))
        _write(path, "UPDATE attempt_logs SET mode = 'memorize' WHERE client_submission_id = ?",
               ("attempt-memorize",))
        essay = add_question(client, sid, q_type="essay", answer_json={"reference_md": "答案"})
        pending = submit(client, essay, "attempt-pending", {"text": "待批阅"})
        _write(path, "UPDATE attempt_logs SET created_at = ? WHERE id = ?",
               (_sqlite_stamp(NOW), pending["attempt_id"]))

        card = _card(client, sid)
        _review(client, card["id"], "review-today")
        _review(client, card["id"], "review-next")
        for key, stamp in (("review-today", NOW), ("review-next", DAY_START + timedelta(days=1))):
            _write(path, "UPDATE fsrs_review_logs SET reviewed_at = ? WHERE client_review_id = ?",
                   (_sqlite_stamp(stamp), key))
        _write(path, "UPDATE fsrs_states SET due_at = ? WHERE card_id = ?",
               (_sqlite_stamp(NOW + timedelta(minutes=1)), card["id"]))
        new = _card(client, sid)
        _write(path, "UPDATE fsrs_states SET due_at = ? WHERE card_id = ?",
               (_sqlite_stamp(NOW), new["id"]))
        boundary = _card(client, sid)
        _write(path, "UPDATE fsrs_states SET state = 'review', due_at = ? WHERE card_id = ?",
               (_sqlite_stamp(DAY_START + timedelta(days=1)), boundary["id"]))
        _write(path, "UPDATE fsrs_states SET due_at = ? WHERE card_id IN "
               "(SELECT id FROM flashcards WHERE source_question_id = ?)", (_sqlite_stamp(NOW), question["id"]))

        _focus(client, "focus-today", subject_id=sid)
        _focus(client, "focus-next", subject_id=sid, completed_at=(DAY_START + timedelta(days=1)).isoformat())
        plan = result(client.put(PLAN, json={
            "target_questions": 5, "target_flashcards": 5, "target_focus_minutes": 15,
        }))
        assert (plan["completed_questions"], plan["completed_flashcards"], plan["completed_focus_minutes"]) == (2, 1, 25)
        assert plan["completion_rate"] == pytest.approx((2 / 5 + 1 / 5 + 25 / 15) / 3)
        allocation = next(row for row in plan["allocations"] if row["subject_id"] == sid)
        assert (allocation["wrong_count"], allocation["due_flashcards"]) == (1, 1)
        assert {row["id"]: row["due_card_count"] for row in result(client.get(f"{API}/subjects"))} == {
            row["subject_id"]: row["due_flashcards"] for row in plan["allocations"]
        }
        assert (allocation["completed_questions_today"], allocation["focus_minutes_today"]) == (2, 25)
        assert allocation["recommended_questions"] > 0
        assert sum(row["recommended_questions"] for row in plan["allocations"]) == 5
        _focus(client, "focus-extra", minutes=30)
        assert result(client.get(PLAN))["completion_rate"] == 1.0


def test_focus_replay_is_transactional(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = [
                pool.submit(_focus, client, "focus-shared", minutes, subject_id=sid, note=note)
                for minutes, note in ((25, "复习"), (37, "刷题"))
            ]
            first, replay = sorted(
                (request.result() for request in requests), key=lambda row: row["idempotent_replay"],
            )
        assert first["idempotent_replay"] is False
        assert replay == first | {"idempotent_replay": True}
        assert first["study_date"] == "2026-11-30"
        assert first["subject_name"]
        assert datetime.fromisoformat(first["completed_at"]) == NOW
        assert datetime.fromisoformat(first["started_at"]) == NOW - timedelta(minutes=first["duration_minutes"])
        assert _rows(path, "SELECT id FROM focus_sessions") == [(first["id"],)]
        stats = result(client.get(STATS, params={"days": 1}))
        assert (stats["total_sessions"], stats["total_minutes"]) == (1, first["duration_minutes"])


def test_focus_validation_and_rollover(open_app):
    with open_app() as (client, path):
        payload = {"client_session_id": "focus-invalid", "duration_minutes": 25}
        absent = result(client.post(SESSIONS, json=payload | {"subject_id": 999999}), 404)
        assert absent["code"] == "ERR_SUBJECT_NOT_FOUND"
        reversed_time = result(client.post(SESSIONS, json=payload | {
            "started_at": "2026-12-01T04:01:00+08:00", "completed_at": "2026-11-30T20:00:00Z",
        }), 400)
        assert reversed_time["code"] == "ERR_INVALID_TIME_RANGE"
        assert _rows(path, "SELECT id FROM focus_sessions") == []

        end_only = _focus(client, "focus-boundary", completed_at="2026-12-01T04:00:00+08:00")
        assert end_only["study_date"] == "2026-12-01"
        assert datetime.fromisoformat(end_only["started_at"]).isoformat() == "2026-11-30T19:35:00+00:00"
        start_only = _focus(client, "focus-start-only", started_at="2026-12-01T02:35:00+08:00")
        assert datetime.fromisoformat(start_only["completed_at"]) == NOW


def test_focus_stats_activity_types_zero_fill_streak_and_recent(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        other = subject_id(client, "english")
        question = add_question(client, sid)
        multiple = add_question(client, sid, q_type="multiple", answer_json={"correct": ["A", "B"]})
        essay = add_question(client, other, q_type="essay", answer_json={"reference_md": "答案"})
        correct = submit(client, question, "stats-correct", {"selected": "A"})
        wrong = submit(client, question, "stats-wrong", {"selected": "B"})
        partial = submit(client, multiple, "stats-partial", {"selected": ["A"]})
        pending = submit(client, essay, "stats-pending", {"text": "待批阅"})
        memorize = submit(client, question, "stats-memorize", {"selected": "A"})
        for attempt, stamp in (
            (correct, NOW - timedelta(days=1)), (wrong, NOW - timedelta(days=1)),
            (partial, NOW - timedelta(days=2)), (pending, NOW), (memorize, NOW),
        ):
            _write(path, "UPDATE attempt_logs SET created_at = ? WHERE id = ?",
                   (_sqlite_stamp(stamp), attempt["attempt_id"]))
        _write(path, "UPDATE attempt_logs SET mode = 'memorize' WHERE id = ?", (memorize["attempt_id"],))
        card_id = _card(client, sid)["id"]
        _review(client, card_id, "stats-review")
        _write(path, "UPDATE fsrs_review_logs SET reviewed_at = ? WHERE client_review_id = ?",
               (_sqlite_stamp(NOW - timedelta(days=3)), "stats-review"))
        latest = _focus(client, "stats-yesterday", subject_id=other,
                        completed_at=(NOW - timedelta(days=1)).isoformat())
        old_sessions = [
            _focus(client, f"stats-old-{index}", minutes=1, completed_at=(
                NOW - timedelta(days=7, minutes=index)
            ).isoformat())
            for index in range(21)
        ]

        stats = result(client.get(STATS))
        assert (stats["days"], stats["today_minutes"], stats["total_minutes"], stats["total_sessions"]) == (7, 0, 25, 1)
        assert stats["streak_days"] == 3
        assert [
            (row["study_date"], row["questions_done"], row["flashcards_done"], row["total_minutes"], row["session_count"])
            for row in stats["daily_trend"]
        ] == [
            ("2026-11-24", 0, 0, 0, 0), ("2026-11-25", 0, 0, 0, 0),
            ("2026-11-26", 0, 0, 0, 0), ("2026-11-27", 0, 1, 0, 0),
            ("2026-11-28", 1, 0, 0, 0), ("2026-11-29", 2, 0, 25, 1),
            ("2026-11-30", 0, 0, 0, 0),
        ]
        subjects = {row["subject_id"]: row for row in stats["by_subject"]}
        assert subjects[sid]["accuracy_rate"] == pytest.approx(1 / 3)
        assert subjects[sid]["session_count"] == 0
        assert subjects[other]["accuracy_rate"] is None
        assert subjects[other]["total_minutes"] == 25
        assert stats["recent_sessions"][0]["subject_name"] == latest["subject_name"]
        assert [row["id"] for row in stats["recent_sessions"]] == [
            latest["id"], *[row["id"] for row in old_sessions[:19]],
        ]
        assert result(client.get(STATS, params={"days": 1}))["streak_days"] == 3
        _focus(client, "stats-today")
        assert result(client.get(STATS, params={"days": 1}))["streak_days"] == 4
        assert len(result(client.get(STATS, params={"days": 90}))["daily_trend"]) == 90
        for days in (0, 91):
            result(client.get(STATS, params={"days": days}), 422)


def test_sprint_scopes_mastered_questions_and_ranks_combined_weakness(open_app):
    with open_app() as (client, path):
        sid = subject_id(client)
        other = subject_id(client, "english")
        profile = result(client.get(PLAN))["exam_profile_id"]
        _set_exam_date(client, profile, "2026-12-06")
        _write(path, "DELETE FROM knowledge_nodes WHERE subject_id = ?", (sid,))
        weak = add_node(client, sid, "薄弱考点", weight=3)
        heavy = add_node(client, sid, "权重较高", weight=5)
        learned = add_node(client, sid, "已经掌握", weight=5)
        for index in range(10):
            add_node(client, sid, f"待学考点 {index}", weight=1)
        stem = "高频错题" * 35
        recent = add_question(client, sid, node_id=weak["id"], stem_md=stem)
        older = add_question(client, sid, node_id=weak["id"], stem_md="较早错题")
        mastered = add_question(client, sid, node_id=learned["id"], stem_md="已掌握错题")
        elsewhere = add_question(client, other, stem_md="另一科错题")
        for question, status, count, stamp in (
            (recent, "reviewing", 5, "2026-11-29 20:00:00"),
            (older, "unmastered", 5, "2026-11-28 20:00:00"),
            (mastered, "mastered", 99, "2026-11-30 00:00:00"),
            (elsewhere, "mastered", 100, "2026-11-30 00:00:00"),
        ):
            result(client.post(f"{API}/wrong-book", json={"question_id": question["id"]}), 201)
            _write(path, "UPDATE wrong_book SET mastery_status = ?, wrong_count = ?, last_wrong_at = ? WHERE question_id = ?",
                   (status, count, stamp, question["id"]))
        submit(client, mastered, "sprint-mastered", {"selected": "A"})
        submit(client, recent, "sprint-weak", {"selected": "B"})
        for index in range(2):
            card = _card(client, sid, node_id=weak["id"])
            _review(client, card["id"], f"sprint-overdue-{index}")
            _write(path, "UPDATE fsrs_states SET due_at = ? WHERE card_id = ?",
                   (_sqlite_stamp(NOW - timedelta(seconds=1)), card["id"]))
        new = _card(client, sid, node_id=learned["id"])
        _write(path, "UPDATE fsrs_states SET due_at = ? WHERE card_id = ?",
               (_sqlite_stamp(NOW - timedelta(days=1)), new["id"]))
        due_now = _card(client, sid, node_id=learned["id"])
        _review(client, due_now["id"], "sprint-due-now")
        _write(path, "UPDATE fsrs_states SET due_at = ? WHERE card_id = ?",
               (_sqlite_stamp(NOW), due_now["id"]))

        sprint = result(client.get(SPRINT, params={"subject_id": sid, "limit": 2}))
        assert sprint["days_remaining"] == 5
        assert sprint["filtered_mastered_questions"] == 1
        assert sprint["active_wrong_total"] == 2
        assert sprint["overdue_flashcards_total"] == 2
        assert [row["question_id"] for row in sprint["high_freq_wrong_questions"]] == [recent["id"], older["id"]]
        assert sprint["high_freq_wrong_questions"][0]["stem_preview"] == stem[:120]
        ranked = sprint["high_priority_nodes"]
        assert len(ranked) == 10
        assert [row["priority_score"] for row in ranked] == sorted(
            (row["priority_score"] for row in ranked), reverse=True,
        )
        assert ranked[0]["node_id"] == weak["id"]
        assert ranked[0]["mastery_rate"] == 0.0
        assert ranked[0]["due_flashcards"] == 2
        scores = {row["node_id"]: row["priority_score"] for row in ranked}
        assert scores[weak["id"]] > scores[heavy["id"]]
        assert learned["id"] not in scores
        assert "薄弱考点" in sprint["daily_sprint_prescription"]
        assert "2 张逾期卡" in sprint["daily_sprint_prescription"]
        assert result(client.get(SPRINT, params={"limit": 1}))["filtered_mastered_questions"] == 2
        assert result(client.get(SPRINT, params={"subject_id": 999999}), 404)["code"] == "ERR_SUBJECT_NOT_FOUND"
        for limit in (0, 101):
            result(client.get(SPRINT, params={"limit": limit}), 422)


def test_empty_database_fallback_and_unassigned_focus(open_app):
    with open_app(seeded=False) as (client, path):
        _write(path, "DELETE FROM exam_profiles")
        plan = result(client.get(PLAN))
        assert (plan["exam_profile_id"], plan["exam_profile_name"], plan["exam_date"]) == (0, "", None)
        assert (plan["completion_rate"], plan["allocations"]) == (0.0, [])
        assert result(client.put(PLAN, json={"target_questions": 42}), 404)["code"] == "ERR_NOT_FOUND"
        sprint = result(client.get(SPRINT))
        assert sprint["exam_profile_id"] == 0
        assert sprint["days_remaining"] is None
        assert sprint["high_priority_nodes"] == sprint["high_freq_wrong_questions"] == []
        assert "考试日期待定" in sprint["daily_sprint_prescription"]
        stats = result(client.get(STATS))
        assert (stats["streak_days"], stats["total_sessions"], stats["by_subject"], stats["recent_sessions"]) == (0, 0, [], [])
        session = _focus(client, "empty-focus")
        assert session["subject_id"] is None and session["subject_name"] is None
        assert result(client.get(STATS))["by_subject"] == [{
            "subject_id": None, "subject_name": "未分科", "total_minutes": 25,
            "session_count": 1, "accuracy_rate": None,
        }]


def test_m3_writes_retain_origin_guard(open_app):
    with open_app() as (client, path):
        headers = {"Origin": "https://foreign.example"}
        put = client.put(PLAN, headers=headers, json={"target_questions": 42})
        post = client.post(SESSIONS, headers=headers, json={
            "client_session_id": "blocked-focus", "duration_minutes": 25,
        })
        assert result(put, 403)["code"] == "ERR_INVALID_ORIGIN"
        assert result(post, 403)["code"] == "ERR_INVALID_ORIGIN"
        assert _rows(path, "SELECT id FROM daily_study_plans") == []
        assert _rows(path, "SELECT id FROM focus_sessions") == []
