from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from app.schemas.common import SourceOrigin
from app.services.core import infer_source
from app.models import AttemptLog, ExamPaper, Question, WrongBook
from app.schemas.common import PageResult, QType
from app.schemas.question import QuestionCreateIn, QuestionFilterMode, QuestionFullOut, QuestionUpdateIn
from app.security import AppError
from app.services.core import (
    DB, ERROR_RESPONSES, begin_write, check_node, check_subject, commit, new_uid, require, update_fields,
)
from app.services.fsrs import USER
from app.services.grading import CORE_FIELDS, add_version, content_hash, snapshot, validate_answer

router = APIRouter(prefix="/questions", tags=["questions"], responses=ERROR_RESPONSES)


class QuestionPage(PageResult):
    items: list[QuestionFullOut]


@router.get("", response_model=QuestionPage)
async def list_questions(
    db: DB,
    subject_id: int | None = None,
    node_id: int | None = None,
    q_type: QType | None = None,
    filter_mode: QuestionFilterMode | None = None,
    source_origin: SourceOrigin | None = None,
    needs_review: bool | None = None,
    only_wrong: bool = False,
    include_archived: bool = False,
    random: bool = False,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 20,
):
    query = select(Question)
    if not include_archived:
        query = query.where(~Question.is_archived)
    if subject_id is not None:
        query = query.where(Question.subject_id == subject_id)
    if node_id is not None:
        query = query.where(Question.node_id == node_id)
    if q_type is not None:
        query = query.where(Question.q_type == q_type)
    if source_origin is not None:
        query = query.where(Question.source_origin == source_origin)
    if needs_review is not None:
        query = query.where(Question.needs_review == needs_review)
    mode = filter_mode or ("wrong" if only_wrong else "all")
    if mode == "wrong":
        query = query.where(select(WrongBook.id).where(
            WrongBook.question_id == Question.id, WrongBook.user_id == USER,
        ).exists())
    elif mode == "unanswered":
        query = query.where(~select(AttemptLog.id).where(
            AttemptLog.question_id == Question.id, AttemptLog.user_id == USER,
        ).exists())
    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    order = func.random() if random else Question.id
    items = (await db.scalars(query.order_by(order).offset((page - 1) * page_size).limit(page_size))).all()
    return {"total": total, "page": page, "page_size": page_size, "items": items}


@router.post("", response_model=QuestionFullOut, status_code=201)
async def create_question(payload: QuestionCreateIn, db: DB):
    values = payload.model_dump()
    validate_answer(payload.q_type, payload.answer_json, values["scoring_points_json"], payload.needs_review)
    await check_subject(db, payload.subject_id, payload.node_id)
    values["uid"] = new_uid(payload.uid)
    values["source_origin"] = payload.source_origin or infer_source(values["uid"])
    question = Question(**values, current_version=1, content_hash=content_hash(values))
    db.add(question)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise AppError(409, "ERR_CONFLICT", "题目 uid 已存在") from exc
    add_version(db, question)
    await commit(db)
    return question


@router.put("/{id}", response_model=QuestionFullOut)
async def update_question(id: int, payload: QuestionUpdateIn, db: DB):
    await begin_write(db)
    question = await require(db, Question, id)
    changes = update_fields(payload, ("node_id", "options_json"))
    if "node_id" in changes:
        await check_node(db, question.subject_id, changes["node_id"])
    if "stem_md" in changes and not changes["stem_md"].strip():
        raise AppError(400, "ERR_INVALID_FIELD", "题干不能为空")
    previous = snapshot(question)
    changed_core = any(field in changes and changes[field] != previous[field] for field in CORE_FIELDS)
    if changed_core:
        updated = previous | changes
        validate_answer(updated["q_type"], updated["answer_json"], updated["scoring_points_json"], changes.get("needs_review", question.needs_review))
        question.current_version += 1
        question.content_hash = content_hash(updated)
    for field, value in changes.items():
        setattr(question, field, value)
    if changed_core:
        add_version(db, question)
    await commit(db)
    return question


@router.post("/{id}/verify-ai", response_model=QuestionFullOut)
async def verify_ai(id: int, db: DB):
    await begin_write(db)
    question = await require(db, Question, id)
    question.needs_review = False
    if question.source_origin == "ai_completed":
        question.source_origin = "user_import"
    await commit(db)
    return question


@router.delete("/{id}")
async def delete_question(id: int, db: DB) -> dict[str, bool | str]:
    await begin_write(db)
    question = await require(db, Question, id)
    # Sessions retain their frozen question references through the paper.
    sections = func.json_each(ExamPaper.sections_json).table_valued("value", joins_implicitly=True)
    items = func.json_each(sections.c.value, "$.items").table_valued("value", joins_implicitly=True)
    referenced = await db.scalar(select(or_(
        select(AttemptLog.id).where(AttemptLog.question_id == id).exists(),
        select(WrongBook.id).where(WrongBook.question_id == id).exists(),
        select(ExamPaper.id).select_from(ExamPaper, sections, items).where(
            func.json_extract(items.c.value, "$.question_id") == id,
        ).exists(),
    )))
    if referenced:
        question.is_archived = True
        await commit(db)
        return {"deleted": False, "archived": True, "reason": "referenced_by_history"}
    await db.delete(question)
    await commit(db)
    return {"deleted": True, "archived": False}
