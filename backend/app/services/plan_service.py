from collections import Counter
from datetime import date, datetime, timedelta, tzinfo

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import (
    AttemptLog, DailyStudyPlan, ExamProfile, Flashcard, FocusSession, FsrsReviewLog,
    FsrsState, KnowledgeNode, Question, QuestionVersion, Subject, UserWorkspaceState,
    WrongBook,
)
from app.models.base import utc_now
from app.schemas.m3 import (
    DailyPlanOut, DailyPlanUpdateIn, FocusDayTrendOut, FocusSessionCreateIn,
    FocusSessionOut, FocusStatsOut, FocusSubjectStatOut, SprintOverviewOut,
    SprintQuestionBriefOut, SprintWeakNodeOut, SubjectPlanAllocationOut,
)
from app.security import AppError
from app.services.analytics import attempt_totals, mastery
from app.services.core import begin_write, commit
from app.services.fsrs import USER, as_utc, day_window, local_zone

DAY = timedelta(days=1)
OBJECTIVE_TYPES = ("single", "multiple", "judge", "fill")


async def daily_plan(db: AsyncSession, update: DailyPlanUpdateIn | None = None) -> DailyPlanOut:
    if update is not None:
        await begin_write(db)
    now = utc_now()
    workspace = await _workspace(db)
    exam = await _active_exam(db, workspace)
    start, end = await day_window(db, now)
    zone = _zone(workspace)
    plan_date = start.astimezone(zone).date().isoformat()
    remaining = _days_remaining(exam, now.astimezone(zone).date())
    plan = await _find_plan(db, exam, plan_date)
    if update is not None:
        if exam is None:
            raise AppError(404, "ERR_NOT_FOUND", "考试配置不存在")
        plan = await _save_plan(db, exam.id, plan, plan_date, remaining, update)
    return await _plan_output(db, exam, plan, plan_date, remaining, start, end)


async def create_focus_session(db: AsyncSession, payload: FocusSessionCreateIn) -> FocusSessionOut:
    await begin_write(db)
    existing = await db.scalar(
        select(FocusSession).where(FocusSession.client_session_id == payload.client_session_id)
    )
    if existing is not None:
        subject = await db.get(Subject, existing.subject_id) if existing.subject_id is not None else None
        output = _focus_output(existing, subject.name if subject else None, replay=True)
        await db.rollback()
        return output

    subject = await _require_subject(db, payload.subject_id)
    completed = as_utc(payload.completed_at) if payload.completed_at is not None else utc_now()
    started = (
        as_utc(payload.started_at) if payload.started_at is not None
        else completed - timedelta(minutes=payload.duration_minutes)
    )
    if completed < started:
        raise AppError(400, "ERR_INVALID_TIME_RANGE", "专注结束时间不能早于开始时间")
    start, _ = await day_window(db, completed)
    zone = _zone(await _workspace(db))
    session = FocusSession(
        user_id=USER, client_session_id=payload.client_session_id, subject_id=payload.subject_id,
        mode=payload.mode, duration_minutes=payload.duration_minutes, note=payload.note,
        started_at=started, completed_at=completed, study_date=start.astimezone(zone).date().isoformat(),
    )
    db.add(session)
    await commit(db)
    return _focus_output(session, subject.name if subject else None)


async def focus_stats(db: AsyncSession, days: int) -> FocusStatsOut:
    workspace = await _workspace(db)
    zone = _zone(workspace)
    rollover = workspace.day_rollover_hour if workspace else settings.day_rollover_hour
    start, end = await day_window(db, utc_now())
    today = start.astimezone(zone).date()
    first = today - DAY * (days - 1)
    trend = {
        day: FocusDayTrendOut(
            study_date=day.isoformat(), total_minutes=0, session_count=0,
            questions_done=0, flashcards_done=0,
        )
        for day in (first + DAY * offset for offset in range(days))
    }
    subject_minutes: Counter[int | None] = Counter()
    subject_sessions: Counter[int | None] = Counter()
    objective_totals: Counter[int] = Counter()
    correct_totals: Counter[int] = Counter()
    practiced_subjects: set[int] = set()
    first_key, today_key = first.isoformat(), today.isoformat()
    focus_history = await db.execute(
        select(
            FocusSession.study_date, FocusSession.subject_id,
            func.sum(FocusSession.duration_minutes), func.count(),
        )
        .where(FocusSession.user_id == USER, FocusSession.study_date <= today_key)
        .group_by(FocusSession.study_date, FocusSession.subject_id)
    )
    activity_days = set()
    for study_date, subject_id, minutes, count in focus_history:
        day = date.fromisoformat(study_date)
        activity_days.add(day)
        if study_date >= first_key:
            trend[day].total_minutes += minutes
            trend[day].session_count += count
            subject_minutes[subject_id] += minutes
            subject_sessions[subject_id] += count

    # The historical question version determines whether an attempt was objective.
    q_type = func.coalesce(QuestionVersion.snapshot_json["q_type"].as_string(), Question.q_type)
    attempts = await db.execute(
        _valid_attempts(AttemptLog.created_at, Question.subject_id, AttemptLog.grading_status, q_type)
        .outerjoin(QuestionVersion, and_(
            QuestionVersion.question_id == AttemptLog.question_id,
            QuestionVersion.version == AttemptLog.question_version,
        ))
        .where(AttemptLog.created_at < end)
    )
    for stamp, subject_id, status, kind in attempts:
        day = _activity_date(stamp, zone, rollover)
        activity_days.add(day)
        if day in trend:
            trend[day].questions_done += 1
            practiced_subjects.add(subject_id)
            if kind in OBJECTIVE_TYPES:
                objective_totals[subject_id] += 1
                correct_totals[subject_id] += status == "correct"

    reviews = await db.scalars(select(FsrsReviewLog.reviewed_at).where(
        FsrsReviewLog.user_id == USER, FsrsReviewLog.reviewed_at < end,
    ))
    for stamp in reviews:
        day = _activity_date(stamp, zone, rollover)
        activity_days.add(day)
        if day in trend:
            trend[day].flashcards_done += 1

    recent = await db.execute(
        select(FocusSession, Subject.name).outerjoin(Subject, Subject.id == FocusSession.subject_id)
        .where(FocusSession.user_id == USER)
        .order_by(FocusSession.completed_at.desc(), FocusSession.id.desc()).limit(20)
    )
    subject_names = {subject.id: subject.name for subject in await db.scalars(_subjects())}
    subject_names[None] = "未分科"
    by_subject = [
        FocusSubjectStatOut(
            subject_id=key, subject_name=name, total_minutes=subject_minutes[key],
            session_count=subject_sessions[key],
            accuracy_rate=correct_totals[key] / objective_totals[key] if objective_totals[key] else None,
        )
        for key, name in subject_names.items()
        if subject_sessions[key] or key in practiced_subjects
    ]
    return FocusStatsOut(
        days=days, today_minutes=trend[today].total_minutes,
        total_minutes=sum(subject_minutes.values()), total_sessions=sum(subject_sessions.values()),
        streak_days=_streak(today, activity_days), by_subject=by_subject,
        daily_trend=list(trend.values()),
        recent_sessions=[_focus_output(session, name) for session, name in recent],
    )


async def sprint_overview(
    db: AsyncSession, subject_id: int | None, limit: int,
) -> SprintOverviewOut:
    await _require_subject(db, subject_id)
    now = utc_now()
    workspace = await _workspace(db)
    exam = await _active_exam(db, workspace)
    remaining = _days_remaining(exam, now.astimezone(_zone(workspace)).date())
    breakdown = _wrong_questions(Question.node_id, WrongBook.mastery_status, func.count())
    frequent = _wrong_questions(WrongBook, Question, Subject.name).join(Subject, Subject.id == Question.subject_id)
    nodes = select(KnowledgeNode, Subject.name).join(Subject, Subject.id == KnowledgeNode.subject_id)
    if subject_id is not None:
        breakdown = breakdown.where(Question.subject_id == subject_id)
        frequent = frequent.where(Question.subject_id == subject_id)
        nodes = nodes.where(KnowledgeNode.subject_id == subject_id)
    mastered_count = 0
    wrong_by_node = Counter()
    for node_id, status, count in await db.execute(
        breakdown.group_by(Question.node_id, WrongBook.mastery_status)
    ):
        if status == "mastered":
            mastered_count += count
        else:
            wrong_by_node[node_id] += count
    due_by_node = await _due_counts(db, Flashcard.node_id, now, subject_id)
    totals = await attempt_totals(db, Question.node_id, subject_id)
    weak_nodes = _rank_nodes(await db.execute(nodes), totals, wrong_by_node, due_by_node)
    frequent = frequent.where(WrongBook.mastery_status != "mastered").order_by(
        WrongBook.wrong_count.desc(), WrongBook.last_wrong_at.desc(), Question.id,
    ).limit(limit)
    questions = [
        SprintQuestionBriefOut(
            question_id=question.id, subject_id=question.subject_id, subject_name=name,
            node_id=question.node_id, q_type=question.q_type, stem_preview=question.stem_md[:120],
            wrong_count=wrong.wrong_count, mastery_status=wrong.mastery_status,
            last_wrong_at=as_utc(wrong.last_wrong_at),
        )
        for wrong, question, name in await db.execute(frequent)
    ]
    overdue = sum(due_by_node.values())
    active_wrong = sum(wrong_by_node.values())
    return SprintOverviewOut(
        exam_profile_id=exam.id if exam else 0, exam_profile_name=exam.name if exam else "",
        days_remaining=remaining, filtered_mastered_questions=mastered_count,
        active_wrong_total=active_wrong, overdue_flashcards_total=overdue,
        high_priority_nodes=weak_nodes, high_freq_wrong_questions=questions,
        daily_sprint_prescription=_prescription(remaining, weak_nodes, overdue, active_wrong),
    )


async def _workspace(db: AsyncSession) -> UserWorkspaceState | None:
    return await db.scalar(select(UserWorkspaceState).where(UserWorkspaceState.user_id == USER))


def _zone(workspace: UserWorkspaceState | None) -> tzinfo:
    return local_zone(workspace.timezone if workspace else settings.default_timezone)


async def _active_exam(
    db: AsyncSession, workspace: UserWorkspaceState | None,
) -> ExamProfile | None:
    if workspace and workspace.active_profile_id is not None:
        exam = await db.get(ExamProfile, workspace.active_profile_id)
        if exam is not None:
            return exam
    return await db.scalar(select(ExamProfile).order_by(ExamProfile.id).limit(1))


def _days_remaining(exam: ExamProfile | None, today: date) -> int | None:
    return (exam.exam_date - today).days if exam and exam.exam_date else None


def _in_sprint(remaining: int | None) -> bool:
    return remaining is not None and 0 <= remaining <= 30


def _target_defaults(remaining: int | None) -> tuple[int, int, int]:
    return (45, 40, 120) if _in_sprint(remaining) else (30, 25, 90)


async def _find_plan(
    db: AsyncSession, exam: ExamProfile | None, plan_date: str,
) -> DailyStudyPlan | None:
    if exam is None:
        return None
    return await db.scalar(select(DailyStudyPlan).where(
        DailyStudyPlan.user_id == USER, DailyStudyPlan.exam_profile_id == exam.id,
        DailyStudyPlan.plan_date == plan_date,
    ))


async def _save_plan(
    db: AsyncSession, exam_id: int, plan: DailyStudyPlan | None,
    plan_date: str, remaining: int | None, update: DailyPlanUpdateIn,
) -> DailyStudyPlan:
    if plan is None:
        questions, flashcards, minutes = _target_defaults(remaining)
        plan = DailyStudyPlan(
            user_id=USER, exam_profile_id=exam_id, plan_date=plan_date,
            target_questions=questions, target_flashcards=flashcards,
            target_focus_minutes=minutes,
        )
        db.add(plan)
    for name, value in update.model_dump(exclude_none=True).items():
        setattr(plan, name, value)
    await commit(db)
    return plan


async def _plan_output(
    db: AsyncSession, exam: ExamProfile | None, plan: DailyStudyPlan | None,
    plan_date: str, remaining: int | None, start: datetime, end: datetime,
) -> DailyPlanOut:
    if plan is None:
        question_goal, card_goal, focus_goal = _target_defaults(remaining)
    else:
        question_goal = plan.target_questions
        card_goal = plan.target_flashcards
        focus_goal = plan.target_focus_minutes
    questions = dict((await db.execute(
        _valid_attempts(Question.subject_id, func.count())
        .where(AttemptLog.created_at >= start, AttemptLog.created_at < end)
        .group_by(Question.subject_id)
    )).all())
    reviews = await db.scalar(select(func.count()).select_from(FsrsReviewLog).where(
        FsrsReviewLog.user_id == USER, FsrsReviewLog.reviewed_at >= start, FsrsReviewLog.reviewed_at < end,
    ))
    focus = dict((await db.execute(
        select(FocusSession.subject_id, func.sum(FocusSession.duration_minutes))
        .where(FocusSession.user_id == USER, FocusSession.study_date == plan_date)
        .group_by(FocusSession.subject_id)
    )).all())
    question_count, focus_minutes = sum(questions.values()), sum(focus.values())
    rate = (question_count / question_goal + reviews / card_goal + focus_minutes / focus_goal) / 3
    allocations = await _allocations(db, question_goal, end, questions, focus)
    return DailyPlanOut(
        plan_date=plan_date, exam_profile_id=exam.id if exam else 0,
        exam_profile_name=exam.name if exam else "",
        exam_date=exam.exam_date.isoformat() if exam and exam.exam_date else None,
        days_remaining=remaining, is_sprint_window=_in_sprint(remaining),
        target_questions=question_goal, target_flashcards=card_goal, target_focus_minutes=focus_goal,
        completed_questions=question_count, completed_flashcards=reviews,
        completed_focus_minutes=focus_minutes, completion_rate=min(1.0, rate),
        note=plan.note if plan else None, allocations=allocations,
    )


async def _allocations(
    db: AsyncSession, target: int, end: datetime, questions: dict, focus: dict,
) -> list[SubjectPlanAllocationOut]:
    subjects = (await db.scalars(_subjects())).all()
    available = (await db.scalars(select(Question.subject_id).distinct())).all()
    due = await _due_counts(db, Flashcard.subject_id, end)
    wrong = dict((await db.execute(
        _wrong_questions(Question.subject_id, func.count()).where(WrongBook.mastery_status != "mastered")
        .group_by(Question.subject_id)
    )).all())
    weights = {key: 1 + wrong.get(key, 0) + due.get(key, 0) for key in available}
    weight_total = sum(weights.values())
    shares = {key: divmod(target * weight, weight_total) for key, weight in weights.items()}
    recommended = {key: count for key, (count, _) in shares.items()}
    if shares:
        leftover = target - sum(recommended.values())
        for key in sorted(shares, key=lambda key: (-shares[key][1], key))[:leftover]:
            recommended[key] += 1
    return [
        SubjectPlanAllocationOut(
            subject_id=subject.id, subject_code=subject.code, subject_name=subject.name,
            recommended_questions=recommended.get(subject.id, 0),
            due_flashcards=due.get(subject.id, 0), wrong_count=wrong.get(subject.id, 0),
            completed_questions_today=questions.get(subject.id, 0),
            focus_minutes_today=focus.get(subject.id, 0),
        )
        for subject in subjects
    ]


def _subjects():
    return select(Subject).order_by(Subject.sort_order, Subject.id)


async def _require_subject(db: AsyncSession, subject_id: int | None) -> Subject | None:
    if subject_id is None:
        return None
    subject = await db.get(Subject, subject_id)
    if subject is None:
        raise AppError(404, "ERR_SUBJECT_NOT_FOUND", f"科目 {subject_id} 不存在")
    return subject


def _focus_output(
    session: FocusSession, subject_name: str | None, *, replay: bool = False,
) -> FocusSessionOut:
    return FocusSessionOut.model_validate(session).model_copy(update={
        "subject_name": subject_name, "idempotent_replay": replay,
        "started_at": as_utc(session.started_at), "completed_at": as_utc(session.completed_at),
    })


def _valid_attempts(*columns):
    return select(*columns).select_from(AttemptLog).join(Question, Question.id == AttemptLog.question_id).where(
        AttemptLog.user_id == USER, AttemptLog.mode != "memorize",
        AttemptLog.grading_status.in_(("correct", "partial", "wrong")),
    )


def _activity_date(stamp: datetime, zone: tzinfo, rollover: int) -> date:
    local = as_utc(stamp).astimezone(zone)
    return local.date() - DAY if local.hour < rollover else local.date()


def _streak(today: date, active: set[date]) -> int:
    day = today if today in active else today - DAY
    streak = 0
    while day in active:
        streak += 1
        day -= DAY
    return streak


def _wrong_questions(*columns):
    return select(*columns).select_from(WrongBook).join(Question, Question.id == WrongBook.question_id).where(
        WrongBook.user_id == USER,
    )


async def _due_counts(
    db: AsyncSession, by, cutoff: datetime, subject_id: int | None = None,
) -> dict[int | None, int]:
    query = (
        select(by, func.count()).select_from(Flashcard).join(FsrsState, FsrsState.card_id == Flashcard.id)
        .where(
            Flashcard.user_id == USER, FsrsState.user_id == USER,
            FsrsState.state != "new", FsrsState.due_at < cutoff,
        ).group_by(by)
    )
    if subject_id is not None:
        query = query.where(Flashcard.subject_id == subject_id)
    return dict((await db.execute(query)).all())


def _rank_nodes(rows, totals, wrong_by_node, due_by_node) -> list[SprintWeakNodeOut]:
    ranked = []
    for node, name in rows:
        rate = mastery(*totals.get(node.id, (0, 0, 0)))
        wrong, due = wrong_by_node[node.id], due_by_node.get(node.id, 0)
        if rate == 1 and not wrong and not due:
            continue
        priority = node.weight * (2 - (rate or 0.0)) + 2 * wrong + due
        ranked.append(SprintWeakNodeOut(
            node_id=node.id, subject_id=node.subject_id, subject_name=name, title=node.title,
            exam_weight=node.weight, wrong_count=wrong, mastery_rate=rate, due_flashcards=due,
            priority_score=priority,
        ))
    return sorted(ranked, key=lambda item: (-item.priority_score, item.node_id))[:10]


def _prescription(
    remaining: int | None, nodes: list[SprintWeakNodeOut], overdue: int, wrong: int,
) -> str:
    if remaining is None:
        opening = "考试日期待定。"
    elif remaining < 0:
        opening = "本次考试已结束，安排考后复盘。"
    elif remaining == 0:
        opening = "今天考试，短时复盘后留足休息。"
    elif remaining <= 7:
        opening = f"距考试还有 {remaining} 天，集中复盘高频失分。"
    elif remaining <= 30:
        opening = f"距考试还有 {remaining} 天，安排限时练习。"
    else:
        opening = f"距考试还有 {remaining} 天，按节奏巩固基础。"
    actions = []
    if overdue:
        actions.append(f"先复习 {overdue} 张逾期卡")
    if nodes:
        actions.append("复盘" + "、".join(node.title for node in nodes[:3]))
    if wrong:
        actions.append(f"从 {wrong} 道未掌握错题中选高频题重做")
    return opening + ("，".join(actions) if actions else "完成一组基础练习并保持复习") + "。"
