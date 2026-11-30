from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert

from app.models import Question, WrongBook
from app.schemas.common import MasteryStatus
from app.schemas.question import WrongBookCreateIn, WrongBookItemOut, WrongBookPatchIn
from app.security import AppError
from app.services.core import DB, ERROR_RESPONSES, begin_write, commit, require, update_fields
from app.services.fsrs import USER

router = APIRouter(prefix="/wrong-book", tags=["wrong-book"], responses=ERROR_RESPONSES)


def item_out(item: WrongBook, question: Question) -> WrongBookItemOut:
    return WrongBookItemOut.model_validate(vars(item) | {"question": question})


@router.get("", response_model=list[WrongBookItemOut])
async def list_wrong(db: DB, subject_id: int | None = None, node_id: int | None = None,
                     mastery_status: MasteryStatus | None = None):
    query = select(WrongBook, Question).join(Question).where(WrongBook.user_id == USER)
    if subject_id is not None:
        query = query.where(Question.subject_id == subject_id)
    if node_id is not None:
        query = query.where(Question.node_id == node_id)
    if mastery_status is not None:
        query = query.where(WrongBook.mastery_status == mastery_status)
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


@router.patch("/{id}", response_model=WrongBookItemOut)
async def patch_wrong(id: int, payload: WrongBookPatchIn, db: DB):
    item = await db.scalar(select(WrongBook).where(WrongBook.id == id, WrongBook.user_id == USER))
    if item is None:
        raise AppError(404, "ERR_NOT_FOUND", "错题本条目不存在")
    question = await require(db, Question, item.question_id)
    for key, value in update_fields(payload).items():
        setattr(item, key, value)
    await commit(db)
    return item_out(item, question)
