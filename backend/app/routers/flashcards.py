from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.models import Flashcard, FsrsReviewLog, FsrsState, KnowledgeNote, Question
from app.models.base import utc_now
from app.schemas.flashcard import FlashcardCreateIn, FlashcardOut, FsrsReviewIn, FsrsReviewOut
from app.security import AppError
from app.services.core import DB, ERROR_RESPONSES, begin_write, check_subject, commit, new_uid, require
from app.services.fsrs import USER, advance, new_card, queue, state_output

router = APIRouter(prefix="/flashcards", tags=["flashcards"], responses=ERROR_RESPONSES)


@router.get("/due", response_model=list[FlashcardOut])
async def due_cards(db: DB, subject_id: int | None = None, limit: Annotated[int, Query(ge=1, le=500)] = 100):
    if subject_id is not None:
        await check_subject(db, subject_id)
    result = []
    for card, state in await queue(db, subject_id, limit):
        # The queue loads state in the same query, including cards without a saved state.
        result.append(FlashcardOut.model_validate({
            **vars(card), "fsrs_state": state_output(state) if state else None,
        }))
    return result


@router.post("", response_model=FlashcardOut, status_code=201)
async def create_card(payload: FlashcardCreateIn, db: DB):
    await check_subject(db, payload.subject_id, payload.node_id)
    for model, source_id in ((Question, payload.source_question_id), (KnowledgeNote, payload.source_note_id)):
        if source_id is not None and (await require(db, model, source_id)).subject_id != payload.subject_id:
            raise AppError(400, "ERR_SUBJECT_MISMATCH", "卡片来源不属于此科目")
    card = new_card(**(payload.model_dump() | {"uid": new_uid(payload.uid)}))
    db.add(card)
    await commit(db)
    return card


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
    card = await db.scalar(select(Flashcard).where(Flashcard.id == card_id, Flashcard.user_id == USER)
                           .options(selectinload(Flashcard.fsrs_state)))
    if card is None:
        raise AppError(404, "ERR_NOT_FOUND", "记忆卡片不存在")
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
