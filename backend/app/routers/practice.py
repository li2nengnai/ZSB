from sqlalchemy import case, func, select

from fastapi import APIRouter

from app.config import settings
from app.models import AttemptLog, ExamSession, KnowledgeNode, Question, WrongBook
from app.schemas.question import (
    PracticeSessionIn, PracticeSessionOut, PracticeSubmitIn, PracticeSubmitOut,
    QuestionBlindOut, QuestionFullOut, SelfGradeIn,
)
from app.security import AppError
from app.services.core import DB, ERROR_RESPONSES, begin_write, check_subject, commit, has_tag, node_scope
from app.services.exam_engine import recompute_session_scores
from app.services.grading import PATTERN_PREFIX, WRONG_BOOK_GRADES, grade, load_snapshot, mark_wrong

router = APIRouter(prefix="/practice", tags=["practice"], responses=ERROR_RESPONSES)


@router.post("/session", response_model=PracticeSessionOut)
async def practice_session(payload: PracticeSessionIn, db: DB):
    await check_subject(db, payload.subject_id)
    query = select(Question).where(Question.subject_id == payload.subject_id, ~Question.is_archived)
    if payload.node_id is not None:
        scope = await node_scope(db, payload.subject_id, payload.node_id)
        query = query.where(Question.node_id.in_(select(scope.c.id)))
    if payload.only_wrong or payload.mode == "review":
        query = query.join(WrongBook).where(WrongBook.user_id == settings.default_user_id)
    if payload.source_tag is not None:
        query = query.where(has_tag(Question.tags_json, payload.source_tag))
    if payload.pattern is not None:
        tagged = query.where(has_tag(Question.tags_json, PATTERN_PREFIX + payload.pattern))
        if await db.scalar(tagged.with_only_columns(Question.id).limit(1)) is not None:
            query = tagged
        else:
            query = query.join(KnowledgeNode, Question.node_id == KnowledgeNode.id).where(
                KnowledgeNode.title == payload.pattern,
            )
    if payload.prefer_unanswered:
        history = select(AttemptLog.id).where(
            AttemptLog.user_id == settings.default_user_id, AttemptLog.question_id == Question.id,
        )
        priority = case(
            (history.where(AttemptLog.grading_status == "correct").exists(), 2),
            (history.exists(), 1), else_=0,
        )
        query = query.order_by(priority)
    order = func.random() if payload.mode == "random" else Question.id
    questions = (await db.scalars(query.order_by(order).limit(payload.limit))).all()
    schema = QuestionFullOut if payload.mode == "memorize" else QuestionBlindOut
    return PracticeSessionOut(
        mode=payload.mode, total=len(questions), questions=[schema.model_validate(q) for q in questions],
    )


def submission_result(
    attempt: AttemptLog, snapshot: dict, *, duplicate: bool = False, wrong_book_updated: bool | None = None,
    wrong_book_id: int | None = None,
) -> PracticeSubmitOut:
    status = attempt.grading_status
    score = attempt.score_obtained
    if duplicate and snapshot["q_type"] in ("essay", "calc"):
        # Self-grading changes the stored status, but the original submission was pending.
        status, score = "pending_review", 0.0
    answer = snapshot["answer_json"]
    return PracticeSubmitOut(
        attempt_id=attempt.id, duplicate=duplicate, question_id=attempt.question_id,
        question_version=attempt.question_version, grading_status=status,
        score_obtained=score, max_score=attempt.max_score, correct_answer=answer,
        analysis_md=snapshot["analysis_md"],
        scoring_points=snapshot["scoring_points_json"] or answer.get("scoring_points", []),
        wrong_book_updated=status in WRONG_BOOK_GRADES if wrong_book_updated is None else wrong_book_updated,
        wrong_book_id=wrong_book_id,
    )


@router.post("/submit", response_model=PracticeSubmitOut)
async def submit_practice(payload: PracticeSubmitIn, db: DB):
    await begin_write(db)
    existing = await db.scalar(select(AttemptLog).where(
        AttemptLog.user_id == settings.default_user_id,
        AttemptLog.client_submission_id == payload.client_submission_id,
    ))
    if existing is not None:
        version = await load_snapshot(db, existing.question_id, existing.question_version)
        wrong_book_id = None
        if existing.grading_status in WRONG_BOOK_GRADES and version["q_type"] not in ("essay", "calc"):
            wrong_book_id = await db.scalar(select(WrongBook.id).where(
                WrongBook.user_id == settings.default_user_id, WrongBook.question_id == existing.question_id,
            ))
        return submission_result(existing, version, duplicate=True, wrong_book_id=wrong_book_id)
    if payload.mode in ("memorize", "exam"):
        raise AppError(400, "ERR_INVALID_PRACTICE_MODE", "此模式不支持单题提交")
    version = await load_snapshot(db, payload.question_id, payload.question_version)
    status, score, max_score = grade(version, payload.user_answer)
    attempt = AttemptLog(
        user_id=settings.default_user_id, client_submission_id=payload.client_submission_id,
        question_id=payload.question_id, question_version=payload.question_version, mode=payload.mode,
        user_answer_json=payload.user_answer, time_spent_sec=payload.time_spent_sec,
        grading_status=status, score_obtained=score, max_score=max_score,
    )
    db.add(attempt)
    wrong_book_id = await mark_wrong(db, payload.question_id) if status in WRONG_BOOK_GRADES else None
    await commit(db)
    return submission_result(attempt, version, wrong_book_id=wrong_book_id)


@router.post("/attempts/{attempt_id}/self-grade", response_model=PracticeSubmitOut)
async def self_grade(attempt_id: int, payload: SelfGradeIn, db: DB):
    await begin_write(db)
    attempt = await db.scalar(select(AttemptLog).where(
        AttemptLog.id == attempt_id, AttemptLog.user_id == settings.default_user_id,
    ))
    if attempt is None:
        raise AppError(404, "ERR_NOT_FOUND", "作答记录不存在")
    if attempt.grading_status != "pending_review":
        raise AppError(409, "ERR_ALREADY_GRADED", "仅待自评作答可以自评")
    version = await load_snapshot(db, attempt.question_id, attempt.question_version)
    status = payload.grading_status
    score = payload.score_obtained
    if score is None:
        score = attempt.max_score * {"correct": 1, "partial": 0.5, "wrong": 0}[status]
    valid = {
        "correct": score == attempt.max_score,
        "partial": 0 < score < attempt.max_score,
        "wrong": score == 0,
    }
    if not valid[status]:
        raise AppError(400, "ERR_INVALID_SCORE", "分数须与自评结果及满分相符")
    attempt.grading_status = status
    attempt.score_obtained = score
    wrong_book_id = await mark_wrong(db, attempt.question_id) if status == "wrong" else None
    if attempt.exam_session_id is not None:
        session = await db.get(ExamSession, attempt.exam_session_id)
        if session is not None:
            await db.flush()
            await recompute_session_scores(db, session)
    await commit(db)
    return submission_result(attempt, version, wrong_book_updated=status == "wrong", wrong_book_id=wrong_book_id)
