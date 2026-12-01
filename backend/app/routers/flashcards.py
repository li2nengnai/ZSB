from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.schemas.common import SourceOrigin
from app.services.core import infer_source
from app.models import Flashcard, FsrsReviewLog, FsrsState, KnowledgeNote, Question
from app.models.base import utc_now
from app.schemas.flashcard import (
    FlashcardCreateIn, FlashcardDeleteOut, FlashcardOut, FlashcardPatchIn, FsrsReviewIn, FsrsReviewOut,
)
from app.security import AppError
from app.services.core import DB, ERROR_RESPONSES, begin_write, check_subject, commit, new_uid, require, update_fields
from app.services.fsrs import USER, advance, new_card, preview_intervals, queue, state_output

router = APIRouter(prefix="/flashcards", tags=["flashcards"], responses=ERROR_RESPONSES)


def card_output(card: Flashcard, state: FsrsState | None) -> FlashcardOut:
    return FlashcardOut.model_validate({
        **vars(card),
        "fsrs_state": state_output(state) if state is not None else None,
        "interval_preview": preview_intervals(state),
    })


async def require_card(db: DB, card_id: int) -> Flashcard:
    card = await db.scalar(select(Flashcard).where(Flashcard.id == card_id, Flashcard.user_id == USER)
                           .options(selectinload(Flashcard.fsrs_state)))
    if card is None:
        raise AppError(404, "ERR_NOT_FOUND", "记忆卡片不存在")
    return card


@router.get("", response_model=list[FlashcardOut])
async def list_cards(db: DB, subject_id: int | None = None,
                     source_origin: SourceOrigin | None = None, needs_review: bool | None = None):
    query = select(Flashcard).where(Flashcard.user_id == USER).options(selectinload(Flashcard.fsrs_state))
    if subject_id is not None:
        query = query.where(Flashcard.subject_id == subject_id)
    if source_origin is not None:
        query = query.where(Flashcard.source_origin == source_origin)
    if needs_review is not None:
        query = query.where(Flashcard.needs_review == needs_review)
    return [card_output(card, card.fsrs_state) for card in await db.scalars(query.order_by(Flashcard.id))]


@router.get("/due", response_model=list[FlashcardOut])
async def due_cards(db: DB, subject_id: int | None = None, limit: Annotated[int, Query(ge=1, le=500)] = 100):
    if subject_id is not None:
        await check_subject(db, subject_id)
    return [card_output(card, state) for card, state in await queue(db, subject_id, limit)]


@router.post("", response_model=FlashcardOut, status_code=201)
async def create_card(payload: FlashcardCreateIn, db: DB):
    await check_subject(db, payload.subject_id, payload.node_id)
    for model, source_id in ((Question, payload.source_question_id), (KnowledgeNote, payload.source_note_id)):
        if source_id is not None and (await require(db, model, source_id)).subject_id != payload.subject_id:
            raise AppError(400, "ERR_SUBJECT_MISMATCH", "卡片来源不属于此科目")
    uid = new_uid(payload.uid)
    values = payload.model_dump() | {"uid": uid, "source_origin": payload.source_origin or infer_source(uid)}
    card = new_card(**values)
    db.add(card)
    await commit(db)
    return card_output(card, card.fsrs_state)


@router.patch("/{card_id}", response_model=FlashcardOut)
async def update_card(card_id: int, payload: FlashcardPatchIn, db: DB):
    card = await require_card(db, card_id)
    changes = update_fields(payload, ("mnemonic_hint",))
    if changes.get("mnemonic_hint", "") is None:
        changes["mnemonic_hint"] = ""
    for key, value in changes.items():
        setattr(card, key, value)
    await commit(db)
    return card_output(card, card.fsrs_state)


@router.delete("/{card_id}", response_model=FlashcardDeleteOut)
async def delete_card(card_id: int, db: DB):
    await db.delete(await require_card(db, card_id))
    await commit(db)
    return FlashcardDeleteOut(ok=True, id=card_id)


@router.post("/{card_id}/review", response_model=FsrsReviewOut)
async def review_card(card_id: int, payload: FsrsReviewIn, db: DB):
    await begin_write(db)
    existing = await db.scalar(select(FsrsReviewLog).where(
        FsrsReviewLog.user_id == USER, FsrsReviewLog.client_review_id == payload.client_review_id,
    ))
    if existing:
        return FsrsReviewOut(
            review_log_id=existing.id, duplicate=True, card_id=existing.card_id,
            fsrs_state=existing.next_state_json,
        )
    card = await require_card(db, card_id)
    now = utc_now()
    if card.fsrs_state is None:
        card.fsrs_state = FsrsState(
            user_id=USER, stability=0, difficulty=0, elapsed_days=0, scheduled_days=0,
            reps=0, lapses=0, state="new", due_at=now,
        )
    state = card.fsrs_state
    previous = state_output(state).model_dump(mode="json")
    advance(state, payload.rating, now)
    updated = state_output(state)
    log = FsrsReviewLog(
        user_id=USER, client_review_id=payload.client_review_id, card_id=card_id,
        rating=payload.rating, prev_state_json=previous, next_state_json=updated.model_dump(mode="json"),
        reviewed_at=now,
    )
    db.add(log)
    await commit(db)
    return FsrsReviewOut(review_log_id=log.id, duplicate=False, card_id=card_id, fsrs_state=updated)
