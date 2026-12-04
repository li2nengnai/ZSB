from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert

from app.models import Question, WrongBook
from app.schemas.common import MasteryStatus
from app.schemas.question import (
    WrongBookBatchIn, WrongBookBatchOut, WrongBookCreateIn, WrongBookErrorTag,
    WrongBookItemOut, WrongBookPatchIn, WrongBookSort,
    WeakPatternOut, WrongFsrsDueItemOut, WrongFsrsSubmitIn, WrongFsrsSubmitOut,
)
from app.security import AppError
from app.services import wrong_reviews
from app.services.core import DB, ERROR_RESPONSES, begin_write, commit, require, update_fields
from app.services.fsrs import USER

router = APIRouter(prefix="/wrong-book", tags=["wrong-book"], responses=ERROR_RESPONSES)


def item_out(item: WrongBook, question: Question) -> WrongBookItemOut:
    return WrongBookItemOut.model_validate(vars(item) | {"question": question})


@router.get("/weak-patterns", response_model=list[WeakPatternOut])
async def weak_patterns(db: DB, subject_id: int | None = None,
                        limit: Annotated[int, Query(ge=1)] = 30):
    return await wrong_reviews.weak_patterns(db, subject_id, limit)


@router.get("/due-reviews", response_model=list[WrongFsrsDueItemOut])
async def due_reviews(db: DB, subject_id: int | None = None,
                      limit: Annotated[int, Query(ge=1)] = 20, include_upcoming: bool = False):
    return await wrong_reviews.due_reviews(db, subject_id, limit, include_upcoming)


@router.post("/due-reviews/{card_id}/submit", response_model=WrongFsrsSubmitOut)
async def submit_review(card_id: int, payload: WrongFsrsSubmitIn, db: DB):
    return await wrong_reviews.submit_review(db, card_id, payload)


@router.get("", response_model=list[WrongBookItemOut])
async def list_wrong(db: DB, subject_id: int | None = None, node_id: int | None = None,
                     mastery_status: MasteryStatus | None = None, error_tag: WrongBookErrorTag | None = None,
                     sort_by: WrongBookSort = "last_wrong_at"):
    query = select(WrongBook, Question).join(Question).where(WrongBook.user_id == USER)
    if subject_id is not None:
        query = query.where(Question.subject_id == subject_id)
    if node_id is not None:
        query = query.where(Question.node_id == node_id)
    if mastery_status is not None:
        query = query.where(WrongBook.mastery_status == mastery_status)
    if error_tag is not None:
        query = query.where(WrongBook.error_tag == error_tag)
    if sort_by == "wrong_count":
        query = query.order_by(WrongBook.wrong_count.desc())
    rows = (await db.execute(query.order_by(WrongBook.last_wrong_at.desc(), WrongBook.id))).all()
    return [item_out(item, question) for item, question in rows]


@router.post("", response_model=WrongBookItemOut, status_code=201)
async def add_wrong(payload: WrongBookCreateIn, db: DB):
    await begin_write(db)
    question = await require(db, Question, payload.question_id)
    statement = insert(WrongBook).values(
        user_id=USER, question_id=question.id, wrong_count=0, user_note_md=payload.user_note_md,
    )
    await db.execute(statement.on_conflict_do_nothing(index_elements=[WrongBook.user_id, WrongBook.question_id]))
    item = await db.scalar(select(WrongBook).where(WrongBook.user_id == USER, WrongBook.question_id == question.id))
    await commit(db)
    return item_out(item, question)


@router.post("/batch", response_model=WrongBookBatchOut)
async def batch_add_wrong(payload: WrongBookBatchIn, db: DB):
    question_ids = list(dict.fromkeys(payload.question_ids))
    error_tag = update_fields(payload).get("error_tag")
    if not question_ids:
        return WrongBookBatchOut(added_count=0, updated_count=0, total=0)

    await begin_write(db)
    existing_questions = set(await db.scalars(select(Question.id).where(Question.id.in_(question_ids))))
    for question_id in question_ids:
        if question_id not in existing_questions:
            raise AppError(404, "ERR_NOT_FOUND", f"Question {question_id} 不存在")
    existing = {
        item.question_id: item for item in await db.scalars(select(WrongBook).where(
            WrongBook.user_id == USER, WrongBook.question_id.in_(question_ids),
        ))
    }
    updated_count = 0
    for question_id in question_ids:
        item = existing.get(question_id)
        if item is None:
            db.add(WrongBook(user_id=USER, question_id=question_id, wrong_count=0, error_tag=error_tag))
        elif error_tag is not None and item.error_tag != error_tag:
            item.error_tag = error_tag
            updated_count += 1
    await commit(db)
    return WrongBookBatchOut(
        added_count=len(question_ids) - len(existing), updated_count=updated_count, total=len(question_ids),
    )


@router.patch("/{id}", response_model=WrongBookItemOut)
async def patch_wrong(id: int, payload: WrongBookPatchIn, db: DB):
    item = await db.scalar(select(WrongBook).where(WrongBook.id == id, WrongBook.user_id == USER))
    if item is None:
        raise AppError(404, "ERR_NOT_FOUND", "错题本条目不存在")
    question = await require(db, Question, item.question_id)
    for key, value in update_fields(payload, ("error_tag",)).items():
        setattr(item, key, value)
    await commit(db)
    return item_out(item, question)
