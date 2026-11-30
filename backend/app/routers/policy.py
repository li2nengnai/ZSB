from collections import Counter

from fastapi import APIRouter
from sqlalchemy import func, select, update

from app.models import ExamProfile, KnowledgeNode, Question, Subject, UserWorkspaceState, WrongBook
from app.schemas.policy import (
    ExamProfileOut, ExamProfileUpdateIn, KnowledgeNodeCreateIn, KnowledgeNodeTreeOut, SubjectSummaryOut,
)
from app.security import AppError
from app.services.analytics import attempt_totals, mastery, subject_tree
from app.services.core import DB, ERROR_RESPONSES, begin_write, check_subject, commit, new_uid, require, update_fields
from app.services.fsrs import USER, queue

router = APIRouter(tags=["policy"], responses=ERROR_RESPONSES)


@router.get("/exam-profiles", response_model=list[ExamProfileOut])
async def profiles(db: DB):
    return (await db.scalars(select(ExamProfile).order_by(ExamProfile.is_default.desc(), ExamProfile.exam_year.desc()))).all()


@router.put("/exam-profiles/{id}", response_model=ExamProfileOut)
async def update_profile(id: int, payload: ExamProfileUpdateIn, db: DB):
    await begin_write(db)
    profile = await require(db, ExamProfile, id)
    fields = update_fields(payload, ("exam_date",))
    if fields.get("is_default"):
        await db.execute(update(ExamProfile).where(ExamProfile.id != id, ExamProfile.is_default).values(is_default=False))
        await db.execute(update(UserWorkspaceState).where(UserWorkspaceState.user_id == USER).values(active_profile_id=id))
    for field, value in fields.items():
        setattr(profile, field, value)
    await commit(db)
    return profile


@router.get("/subjects", response_model=list[SubjectSummaryOut])
async def subjects(db: DB):
    rows = (await db.scalars(select(Subject).order_by(Subject.sort_order, Subject.id))).all()
    questions = dict((await db.execute(select(
        Question.subject_id, func.count(),
    ).group_by(Question.subject_id))).all())
    wrong = dict((await db.execute(select(Question.subject_id, func.count()).join(WrongBook)
                                   .where(WrongBook.user_id == USER).group_by(Question.subject_id))).all())
    due = Counter(card.subject_id for card, _state in await queue(db))
    attempts = await attempt_totals(db, Question.subject_id)
    return [SubjectSummaryOut.model_validate(subject).model_copy(update={
        "question_count": questions.get(subject.id, 0), "wrong_count": wrong.get(subject.id, 0),
        "due_card_count": due[subject.id], "mastery_rate": mastery(*attempts.get(subject.id, (0, 0, 0))),
        "mastery_status": "ok" if subject.id in attempts else "no_data",
    }) for subject in rows]


@router.get("/subjects/{subject_id}/tree", response_model=list[KnowledgeNodeTreeOut])
@router.get("/analytics/heatmap", response_model=list[KnowledgeNodeTreeOut], tags=["analytics"])
async def tree(subject_id: int, db: DB):
    await check_subject(db, subject_id)
    return await subject_tree(db, subject_id)


@router.post("/subjects/{subject_id}/nodes", response_model=KnowledgeNodeTreeOut, status_code=201)
async def create_node(subject_id: int, payload: KnowledgeNodeCreateIn, db: DB):
    parent = await check_subject(db, subject_id, payload.parent_id)
    level = parent.level + 1 if parent else 1
    if level > 5:
        raise AppError(400, "ERR_NODE_DEPTH", "考纲节点最多支持五层")
    node = KnowledgeNode(subject_id=subject_id, **(payload.model_dump() | {
        "uid": new_uid(payload.uid), "level": level,
    }))
    db.add(node)
    await commit(db)
    return node
