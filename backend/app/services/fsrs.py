from datetime import datetime, timedelta, timezone
from math import exp, expm1
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Flashcard, FsrsReviewLog, FsrsState, UserWorkspaceState
from app.models.base import utc_now
from app.schemas.flashcard import FsrsStateOut
from app.security import AppError
from app.services.core import has_tag

USER = settings.default_user_id
WRONG_FSRS_TAG = "系统:错题FSRS"
DAILY_NEW_LIMIT = 20
# https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm#fsrs-5
WEIGHTS = (
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
    0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
)


def as_utc(value: datetime) -> datetime:
    # SQLite does not retain the offset of UTC datetimes.
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def local_zone(name: str):
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        # Windows can lack an IANA database. These zones have fixed current offsets.
        if name == "Asia/Shanghai":
            return timezone(timedelta(hours=8), name)
        if name == "UTC":
            return timezone.utc
        raise AppError(400, "ERR_INVALID_TIMEZONE", f"不支持的时区：{name}") from exc


async def day_window(db: AsyncSession, now: datetime) -> tuple[datetime, datetime]:
    workspace = await db.scalar(select(UserWorkspaceState).where(UserWorkspaceState.user_id == USER))
    zone = local_zone(workspace.timezone if workspace else settings.default_timezone)
    hour = workspace.day_rollover_hour if workspace else settings.day_rollover_hour
    local_now = as_utc(now).astimezone(zone)
    start = local_now.replace(hour=hour, minute=0, second=0, microsecond=0)
    if local_now < start:
        start -= timedelta(days=1)
    return as_utc(start), as_utc(start + timedelta(days=1))


def new_card(**values) -> Flashcard:
    return Flashcard(user_id=USER, fsrs_state=FsrsState(user_id=USER), **values)


def state_output(state: FsrsState) -> FsrsStateOut:
    return FsrsStateOut.model_validate(state).model_copy(update={
        "due_at": as_utc(state.due_at),
        "last_review_at": as_utc(state.last_review_at) if state.last_review_at else None,
    })


async def due_review_counts(
    db: AsyncSession, by, cutoff: datetime, subject_id: int | None = None,
) -> dict[int | None, int]:
    query = (
        select(by, func.count()).select_from(Flashcard).join(FsrsState, FsrsState.card_id == Flashcard.id)
        .where(
            Flashcard.user_id == USER, FsrsState.user_id == USER,
            ~has_tag(Flashcard.tags_json, WRONG_FSRS_TAG),
            FsrsState.state != "new", FsrsState.due_at < cutoff,
        ).group_by(by)
    )
    if subject_id is not None:
        query = query.where(Flashcard.subject_id == subject_id)
    return dict((await db.execute(query)).all())


async def queue(db: AsyncSession, subject_id: int | None = None, limit: int | None = None,
                *, include_wrong_fsrs: bool = False):
    start, end = await day_window(db, utc_now())
    cards = select(Flashcard.id).where(Flashcard.user_id == USER)
    if not include_wrong_fsrs:
        cards = cards.where(~has_tag(Flashcard.tags_json, WRONG_FSRS_TAG))
    new_seen = await db.scalar(select(func.count()).select_from(FsrsReviewLog).where(
        FsrsReviewLog.user_id == USER, FsrsReviewLog.reviewed_at >= start,
        FsrsReviewLog.reviewed_at < end, FsrsReviewLog.prev_state_json["state"].as_string() == "new",
        FsrsReviewLog.card_id.in_(cards),
    ))
    query = select(Flashcard, FsrsState).outerjoin(Flashcard.fsrs_state).where(Flashcard.id.in_(cards))
    if subject_id is not None:
        query = query.where(Flashcard.subject_id == subject_id)
    reviewed = query.where(FsrsState.state != "new", FsrsState.due_at < end).order_by(
        FsrsState.due_at, Flashcard.id,
    ).limit(limit)
    due = list((await db.execute(reviewed)).all())
    daily_slots = max(0, DAILY_NEW_LIMIT - new_seen)
    remaining = daily_slots if limit is None else min(daily_slots, limit - len(due))
    if remaining:
        fresh = query.where((FsrsState.id.is_(None)) | (FsrsState.state == "new"))
        if subject_id is not None:
            # Apply the daily allowance before filtering to keep it global across subject queues.
            fresh = fresh.where(Flashcard.id.in_(select(Flashcard.id).outerjoin(Flashcard.fsrs_state).where(
                Flashcard.id.in_(cards), (FsrsState.id.is_(None)) | (FsrsState.state == "new"),
            ).order_by(Flashcard.id).limit(daily_slots)))
        due.extend((await db.execute(fresh.order_by(Flashcard.id).limit(remaining))).all())
    return due


def advance(state: FsrsState, rating: int, now: datetime) -> None:
    w = WEIGHTS
    elapsed = max(0, (now - as_utc(state.last_review_at)).days) if state.last_review_at else 0
    old_state = state.state
    stability, difficulty = state.stability, state.difficulty
    if old_state == "new":
        stability = w[rating - 1]
        difficulty = w[4] - expm1(w[5] * (rating - 1))
    else:
        if elapsed == 0:
            stability *= exp(w[17] * (rating - 3 + w[18]))
        else:
            recall = (1 + (19 / 81) * elapsed / stability) ** -0.5
            if rating == 1:
                forgotten = w[11] * difficulty ** -w[12] * ((stability + 1) ** w[13] - 1)
                relearning_cap = stability * exp(-w[17] * w[18])
                stability = min(relearning_cap, forgotten * exp(w[14] * (1 - recall)))
            else:
                multiplier = {2: w[15], 3: 1, 4: w[16]}[rating]
                growth = exp(w[8]) * (11 - difficulty) * stability ** -w[9] * expm1(w[10] * (1 - recall))
                stability *= 1 + growth * multiplier
        shifted = difficulty - w[6] * (rating - 3) * (10 - difficulty) / 9
        difficulty = w[7] * (w[4] - expm1(3 * w[5])) + (1 - w[7]) * shifted

    state.elapsed_days = elapsed
    state.stability = max(0.01, stability)
    state.difficulty = min(10, max(1, difficulty))
    state.reps += 1
    state.lapses += old_state == "review" and rating == 1
    state.last_review_at = now
    if rating == 1 or (old_state != "review" and rating == 2):
        state.state = "relearning" if old_state in ("review", "relearning") else "learning"
        state.scheduled_days = 0
        state.due_at = now + timedelta(minutes=1 if rating == 1 else 5)
    else:
        state.state = "review"
        state.scheduled_days = min(36500, max(1, int(stability + 0.5)))
        state.due_at = now + timedelta(days=state.scheduled_days)


def record_review(db: AsyncSession, state: FsrsState, card_id: int, client_id: str,
                  rating: int, now: datetime) -> FsrsReviewLog:
    previous = state_output(state).model_dump(mode="json")
    advance(state, rating, now)
    state.updated_at = now
    log = FsrsReviewLog(
        user_id=USER, client_review_id=client_id, card_id=card_id, rating=rating,
        prev_state_json=previous, next_state_json=state_output(state).model_dump(mode="json"), reviewed_at=now,
    )
    db.add(log)
    return log


def preview_intervals(state: FsrsState | None) -> dict[str, str]:
    now = utc_now()
    values = state_output(state).model_dump() if state is not None else {
        "state": "new", "stability": 0, "difficulty": 0, "reps": 0, "lapses": 0,
    }
    intervals = {}
    for rating in (1, 2, 3, 4):
        candidate = FsrsState(**values)
        advance(candidate, rating, now)
        if candidate.scheduled_days:
            intervals[str(rating)] = f"{candidate.scheduled_days}天"
        else:
            minutes = int((candidate.due_at - now).total_seconds() // 60)
            intervals[str(rating)] = f"{minutes}分钟"
    return intervals
