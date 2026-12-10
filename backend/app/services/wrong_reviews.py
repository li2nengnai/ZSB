from collections import defaultdict
from datetime import timedelta

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AttemptLog, Flashcard, FsrsReviewLog, FsrsState, KnowledgeNode, Question, Subject, WrongBook
from app.models.base import utc_now
from app.schemas.question import (
    PatternContext, WeakPatternOut, WrongFsrsDueItemOut, WrongFsrsSubmitIn, WrongFsrsSubmitOut,
)
from app.security import AppError
from app.services.core import begin_write, commit, has_tag
from app.services.fsrs import USER, WRONG_FSRS_TAG, as_utc, record_review, state_output
from app.services.grading import PATTERN_PREFIX, WRONG_FSRS_PREFIX, grade, load_snapshot

REVIEW_PREFIX = "wrong-review-"


def pattern_context(question: Question, subject_name: str, node_title: str | None) -> PatternContext:
    pattern = next(
        (tag[len(PATTERN_PREFIX):] for tag in question.tags_json if tag.startswith(PATTERN_PREFIX)),
        node_title if node_title is not None else "未分类题型",
    )
    return PatternContext(subject_id=question.subject_id, subject_name=subject_name,
                          node_id=question.node_id, node_title=node_title, pattern=pattern)


def review_rows():
    return (select(Flashcard, FsrsState, WrongBook, Question, Subject.name, KnowledgeNode.title)
            .join(FsrsState, FsrsState.card_id == Flashcard.id)
            .join(Question, Question.id == Flashcard.source_question_id)
            .join(WrongBook, WrongBook.question_id == Question.id)
            .join(Subject, Subject.id == Question.subject_id)
            .outerjoin(KnowledgeNode, KnowledgeNode.id == Question.node_id)
            .where(Flashcard.user_id == USER, FsrsState.user_id == USER, WrongBook.user_id == USER,
                   Flashcard.uid == WRONG_FSRS_PREFIX + Question.uid,
                   has_tag(Flashcard.tags_json, WRONG_FSRS_TAG)))


async def weak_patterns(db: AsyncSession, subject_id: int | None, limit: int) -> list[WeakPatternOut]:
    questions = (select(Question, Subject.name, KnowledgeNode.title, WrongBook.id)
                 .join(Subject, Subject.id == Question.subject_id)
                 .outerjoin(KnowledgeNode, KnowledgeNode.id == Question.node_id)
                 .outerjoin(WrongBook, and_(WrongBook.question_id == Question.id,
                                           WrongBook.user_id == USER, WrongBook.mastery_status != "mastered")))
    attempts = (select(AttemptLog.question_id, AttemptLog.grading_status)
                .join(Question, AttemptLog.question_id == Question.id)
                .where(AttemptLog.user_id == USER, AttemptLog.mode != "memorize",
                       AttemptLog.grading_status.in_(("correct", "wrong", "partial"))))
    due = review_rows().with_only_columns(Question.id).where(
        WrongBook.mastery_status != "mastered", FsrsState.due_at <= utc_now(),
    )
    if subject_id is not None:
        questions = questions.where(Question.subject_id == subject_id)
        attempts = attempts.where(Question.subject_id == subject_id)
        due = due.where(Question.subject_id == subject_id)
    due_ids = set(await db.scalars(due))
    groups: dict[tuple[int, str], dict] = {}
    by_question = {}
    for question, subject_name, node_title, wrong_id in await db.execute(questions.order_by(Question.uid)):
        context = pattern_context(question, subject_name, node_title)
        group = groups.setdefault((question.subject_id, context.pattern), {
            "context": context, "total": 0, "active": 0, "due": 0,
        })
        group["total"] += 1
        group["active"] += wrong_id is not None
        group["due"] += question.id in due_ids
        by_question[question.id] = (question.subject_id, context.pattern)
    history: dict[tuple[int, str], list[bool]] = defaultdict(list)
    for question_id, status in await db.execute(attempts.order_by(AttemptLog.created_at, AttemptLog.id)):
        history[by_question[question_id]].append(status == "correct")
    results = [pattern_result(group["context"], group["total"], group["active"], group["due"], history[key])
               for key, group in groups.items()]
    results.sort(key=lambda row: (-row.weak_score, -row.active_wrong_count, row.pattern, row.subject_id))
    return results[:limit]


def pattern_result(context: PatternContext, total: int, active: int, due: int, history: list[bool]) -> WeakPatternOut:
    attempted = len(history)
    correct = sum(history)
    accuracy = correct / attempted if attempted else 0.0
    score = 0
    mastery = "untested"
    action = "drill_new"
    trend = "flat"
    if attempted:
        score = round(min(100, (1 - accuracy) * 65 * min(1, attempted / 3) + min(25, active * 8) + min(10, due * 5)))
        if attempted < 3:
            mastery = "weak" if active > 0 or accuracy < 0.6 else "untested"
            action = "review_due" if due else "drill_new"
        else:
            mastery = "weak" if score >= 55 else "improving" if score >= 25 else "solid"
            action = "review_due" if due else "drill_new" if mastery == "weak" else "maintain"
    if attempted >= 4:
        recent = sum(history[-3:])
        older = attempted - 3
        delta = 10 * (recent * older - 3 * (correct - recent))
        trend = "up" if delta >= 3 * older else "down" if delta <= -3 * older else "flat"
    return WeakPatternOut(
        **context.model_dump(), total_questions=total, attempted_count=attempted, correct_attempts=correct,
        wrong_attempts=attempted - correct, accuracy=accuracy, active_wrong_count=active, due_fsrs_count=due,
        weak_score=score, mastery_level=mastery, recent_trend=trend, recommended_action=action,
    )


async def due_reviews(db: AsyncSession, subject_id: int | None, limit: int, include_upcoming: bool):
    now = utc_now()
    cutoff = now + timedelta(hours=48) if include_upcoming else now
    query = review_rows().where(WrongBook.mastery_status != "mastered", FsrsState.due_at <= cutoff)
    if subject_id is not None:
        query = query.where(Question.subject_id == subject_id)
    rows = await db.execute(query.order_by(FsrsState.due_at, Flashcard.id).limit(limit))
    return [WrongFsrsDueItemOut(
        **pattern_context(question, subject_name, node_title).model_dump(), card_id=card.id, wrong_book_id=wrong.id,
        wrong_count=wrong.wrong_count, mastery_status=wrong.mastery_status, error_tag=wrong.error_tag,
        user_note_md=wrong.user_note_md, is_due=as_utc(state.due_at) <= now,
        fsrs_state=state_output(state).model_dump(), question=question,
    ) for card, state, wrong, question, subject_name, node_title in rows]


async def submit_review(db: AsyncSession, card_id: int, payload: WrongFsrsSubmitIn) -> WrongFsrsSubmitOut:
    await begin_write(db)
    row = (await db.execute(review_rows().where(Flashcard.id == card_id))).one_or_none()
    if row is None:
        raise AppError(404, "ERR_NOT_FOUND", "错题复习卡不存在")
    _, state, wrong, question, _, _ = row
    client_id = payload.client_submission_id
    review_id = REVIEW_PREFIX + client_id
    attempt = await db.scalar(select(AttemptLog).where(
        AttemptLog.user_id == USER, AttemptLog.client_submission_id == client_id,
    ))
    if attempt is not None:
        log = await db.scalar(select(FsrsReviewLog).where(
            FsrsReviewLog.user_id == USER, FsrsReviewLog.client_review_id == review_id,
            FsrsReviewLog.card_id == card_id,
        ))
        if log is None or attempt.question_id != question.id or attempt.mode != "review":
            raise AppError(409, "ERR_SUBMISSION_CONFLICT", "提交标识已被其他作答使用")
        version = await load_snapshot(db, question.id, attempt.question_version)
        return review_result(attempt, version, log)

    version = await load_snapshot(db, question.id, question.current_version)
    status, score, maximum = grade(version, payload.user_answer)
    rating = payload.self_rating or 3
    if question.q_type in ("calc", "essay"):
        status = {1: "wrong", 2: "partial", 3: "correct", 4: "correct"}[rating]
        score = maximum * {1: 0, 2: 0.5, 3: 1, 4: 1}[rating]
    elif status != "correct":
        rating = 1
    elif rating == 1:
        rating = 3
    now = utc_now()
    attempt = AttemptLog(
        user_id=USER, client_submission_id=client_id, question_id=question.id,
        question_version=question.current_version, mode="review", user_answer_json=payload.user_answer,
        grading_status=status, score_obtained=score, max_score=maximum, time_spent_sec=payload.time_spent_sec,
        created_at=now,
    )
    db.add(attempt)
    log = record_review(db, state, card_id, review_id, rating, now)
    if rating == 1:
        wrong.wrong_count += 1
        wrong.last_wrong_at = now
        wrong.mastery_status = "unmastered"
    elif rating >= 3:
        wrong.mastery_status = "mastered" if state.reps >= 2 and state.scheduled_days >= 7 else "reviewing"
    wrong.updated_at = now
    log.next_state_json["mastery_status"] = wrong.mastery_status
    await commit(db)
    return review_result(attempt, version, log)


def review_result(attempt: AttemptLog, version: dict, log: FsrsReviewLog) -> WrongFsrsSubmitOut:
    answer = version["answer_json"]
    return WrongFsrsSubmitOut(
        attempt_id=attempt.id, grading_status=attempt.grading_status, correct_answer=answer,
        analysis_md=version["analysis_md"], scoring_points=version["scoring_points_json"] or answer.get("scoring_points", []),
        rating_applied=log.rating, next_due_at=log.next_state_json["due_at"],
        scheduled_days=log.next_state_json["scheduled_days"], mastery_status=log.next_state_json["mastery_status"],
    )
