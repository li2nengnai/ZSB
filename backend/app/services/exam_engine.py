from datetime import datetime, timedelta, timezone
from math import ceil

from sqlalchemy import func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.models import (
    AttemptLog, ExamPaper, ExamProfile, ExamSession, Question, QuestionVersion, Subject, UserWorkspaceState,
)
from app.models.base import utc_now
from app.schemas.exam import (
    ExamPaperGenerateIn, ExamPaperOut, ExamPatternBreakdownOut, ExamQuestionBlindOut, ExamReportItemOut,
    ExamReportOut, ExamReportSectionOut, ExamSectionDraftIn, ExamSectionDraftOut, ExamSectionStartOut,
    ExamSectionStateOut, ExamSectionSubmitIn, ExamSectionSubmitOut, ExamSessionOut, PastPaperOrigin,
    PastPaperSummaryOut,
)
from app.security import AppError
from app.services.core import begin_write, commit, has_tag, new_uid, require
from app.services.grading import PATTERN_PREFIX, WRONG_BOOK_GRADES, grade, mark_wrong

LOCKED = {"submitted", "auto_locked"}
FULL_SUBJECTS = ("politics", "english", "math1", "it_intro")
PAST_PAPER_PREFIX = "真题:"


async def past_papers(db: AsyncSession, subject_code: str | None) -> list[PastPaperSummaryOut]:
    query = select(Subject, Question.q_type, Question.tags_json, Question.source_ref, Question.verification_status).join(
        Question, Question.subject_id == Subject.id,
    ).where(~Question.is_archived)
    if subject_code is not None:
        query = query.where(Subject.code == subject_code)
    papers = {}
    origins: dict[tuple[int, str], set[PastPaperOrigin]] = {}
    for subject, q_type, tags, source, verification in await db.execute(query):
        origin = _question_paper_origin(source, verification)
        for tag in dict.fromkeys(tags):
            if not tag.startswith(PAST_PAPER_PREFIX) or tag == PAST_PAPER_PREFIX:
                continue
            key = tag[len(PAST_PAPER_PREFIX):]
            group = (subject.id, key)
            if group not in papers:
                prefix = key[:4]
                papers[group] = PastPaperSummaryOut(
                    paper_key=key, source_tag=tag, title=key,
                    year=int(prefix) if len(prefix) == 4 and prefix.isascii() and prefix.isdigit() else None,
                    subject_id=subject.id, subject_code=subject.code, subject_name=subject.name,
                    question_count=0, q_type_counts={},
                )
                origins[group] = set()
            paper = papers[group]
            paper.question_count += 1
            paper.q_type_counts[q_type] = paper.q_type_counts.get(q_type, 0) + 1
            origins[group].add(origin)
    for group, paper in papers.items():
        if "authored_mock" in origins[group]:
            paper.paper_origin = "authored_mock"
        elif origins[group] == {"verified_past_paper"}:
            paper.paper_origin = "verified_past_paper"
            paper.verification_status = "verified"
    return sorted(papers.values(), key=lambda paper: (-(paper.year or 0), paper.paper_key, paper.subject_code))


def _question_paper_origin(source: str, verification: str) -> PastPaperOrigin:
    source = source.casefold()
    if any(marker in source for marker in ("自编", "模拟", "仿真", "mock")):
        return "authored_mock"
    if verification == "verified" and any(marker in source for marker in ("真题", "原卷", "past paper")):
        return "verified_past_paper"
    return "unknown"


def paper_out(paper: ExamPaper) -> ExamPaperOut:
    return ExamPaperOut(
        id=paper.id, uid=paper.uid, title=paper.title, exam_profile_id=paper.exam_profile_id,
        mode=paper.mode, total_score=paper.total_score, sections=paper.sections_json,
        created_at=paper.created_at.replace(tzinfo=timezone.utc),
    )


async def generate_paper(db: AsyncSession, payload: ExamPaperGenerateIn) -> ExamPaperOut:
    await begin_write(db)
    if payload.exam_profile_id is None:
        profile = await db.scalar(select(ExamProfile).join(
            UserWorkspaceState, UserWorkspaceState.active_profile_id == ExamProfile.id,
        ).where(UserWorkspaceState.user_id == settings.default_user_id))
        if profile is None:
            profile = await db.scalar(select(ExamProfile).where(ExamProfile.is_default).limit(1))
        if profile is None:
            raise AppError(404, "ERR_NOT_FOUND", "默认考试配置不存在")
    else:
        profile = await require(db, ExamProfile, payload.exam_profile_id)
    configs = {item["subject_code"]: item for item in profile.subject_configs_json}
    mode = payload.mode
    subject_code = payload.subject_code
    if payload.source_tag is not None:
        mode = "single_subject"
        if subject_code is None:
            matching = (await db.scalars(select(Subject.code).join(Question).where(
                ~Question.is_archived, has_tag(Question.tags_json, payload.source_tag),
            ).distinct())).all()
            if len(matching) != 1:
                raise AppError(400, "ERR_EXAM_SUBJECT", "真题套卷须匹配唯一科目")
            subject_code = matching[0]
    codes = FULL_SUBJECTS if mode == "full_4_subjects" else (subject_code,)
    if any(code not in configs for code in codes):
        raise AppError(400, "ERR_EXAM_SUBJECT", "考试配置缺少指定科目")

    subjects = {row.code: row for row in (await db.scalars(select(Subject).where(Subject.code.in_(codes)))).all()}
    sections = []
    for code in codes:
        subject = subjects.get(code)
        if subject is None:
            raise AppError(400, "ERR_EXAM_SUBJECT", "题库缺少指定科目")
        query = select(Question.id, Question.current_version).where(Question.subject_id == subject.id, ~Question.is_archived)
        if payload.source_tag is not None:
            query = query.where(has_tag(Question.tags_json, payload.source_tag)).order_by(Question.uid)
        else:
            query = query.order_by(func.random()).limit(payload.max_questions_per_section)
        questions = (await db.execute(query)).all()
        if not questions:
            raise AppError(400, "ERR_EXAM_EMPTY_SECTION", f"{subject.name}题库为空，无法组卷")
        total = configs[code]["full_score"]
        scores = [total / len(questions)] * (len(questions) - 1)
        scores.append(total - sum(scores))
        sections.append({
            "section_code": code, "subject_id": subject.id, "subject_name": subject.name,
            "duration_min": configs[code]["duration_min"], "total_score": total,
            "question_count": len(questions),
            "items": [{"order": order, "question_id": qid, "question_version": version, "score": score}
                      for order, ((qid, version), score) in enumerate(zip(questions, scores), 1)],
        })
    paper = ExamPaper(
        uid=new_uid(None), title=payload.title or f"{profile.name} · 模拟考", exam_profile_id=profile.id,
        mode=mode, total_score=sum(section["total_score"] for section in sections), sections_json=sections,
    )
    db.add(paper)
    await commit(db)
    return paper_out(paper)


def session_query():
    return select(ExamSession).options(selectinload(ExamSession.paper)).where(
        ExamSession.user_id == settings.default_user_id,
    )


async def create_session(db: AsyncSession, paper_id: int) -> ExamSessionOut:
    await begin_write(db)
    paper = await require(db, ExamPaper, paper_id)
    session = ExamSession(
        paper=paper, user_id=settings.default_user_id,
        section_states_json={section["section_code"]: {"status": "not_started"} for section in paper.sections_json},
    )
    db.add(session)
    await commit(db)
    return session_out(session, utc_now())


def _remaining(state: dict, now: datetime) -> int:
    if state["status"] != "in_progress":
        return 0
    return max(0, ceil((datetime.fromisoformat(state["deadline_at"]) - now).total_seconds()))


def session_out(session: ExamSession, now: datetime) -> ExamSessionOut:
    sections = []
    for section in session.paper.sections_json:
        state = session.section_states_json[section["section_code"]]
        sections.append(ExamSectionStateOut(
            **state, section_code=section["section_code"], subject_name=section["subject_name"],
            duration_min=section["duration_min"], total_score=section["total_score"],
            question_count=section["question_count"], remaining_sec=_remaining(state, now),
            answered_count=len(state.get("draft_answers", {})),
        ))
    return ExamSessionOut(
        id=session.id, paper_id=session.paper_id, paper_title=session.paper.title, mode=session.paper.mode,
        status=session.status, total_score=session.paper.total_score, auto_graded_score=session.auto_graded_score,
        pending_manual_score=session.pending_manual_score, created_at=session.created_at.replace(tzinfo=timezone.utc),
        submitted_at=_submitted_at(session), sections=sections,
    )


async def _load_session(db: AsyncSession, session_id: int) -> tuple[ExamSession, datetime]:
    await begin_write(db)
    session = await db.scalar(session_query().where(ExamSession.id == session_id))
    if session is None:
        raise AppError(404, "ERR_NOT_FOUND", "模拟考会话不存在")
    now = utc_now()
    await _reconcile_timeouts(db, session, now)
    return session, now


async def _snapshots(db: AsyncSession, section: dict) -> dict:
    keys = [(item["question_id"], item["question_version"]) for item in section["items"]]
    rows = await db.execute(select(QuestionVersion.question_id, QuestionVersion.version, QuestionVersion.snapshot_json)
                            .where(tuple_(QuestionVersion.question_id, QuestionVersion.version).in_(keys)))
    snapshots = {(qid, version): snapshot for qid, version, snapshot in rows}
    if len(snapshots) != len(keys):
        raise AppError(404, "ERR_QUESTION_VERSION", "试卷所锁定的题目版本不存在")
    return snapshots


def _section(session: ExamSession, code: str) -> tuple[dict, dict]:
    for section in session.paper.sections_json:
        if section["section_code"] == code:
            return section, session.section_states_json[code]
    raise AppError(404, "ERR_NOT_FOUND", "试卷科目不存在")


def _save_state(session: ExamSession, code: str, state: dict) -> None:
    session.section_states_json = session.section_states_json | {code: state}


def _check_answers(section: dict, answers: dict) -> None:
    if answers.keys() - {str(item["question_id"]) for item in section["items"]}:
        raise AppError(400, "ERR_EXAM_ANSWER", "答案包含不属于本科目的题目")


async def _lock_section(db: AsyncSession, session: ExamSession, section: dict, state: dict,
                        answers: dict, now: datetime, client_submit_id: str | None = None) -> dict:
    code = section["section_code"]
    snapshots = await _snapshots(db, section)
    attempts = []
    for item in section["items"]:
        qid, version, maximum = item["question_id"], item["question_version"], item["score"]
        answer = answers.get(str(qid), {})
        status, fraction, _ = grade(snapshots[qid, version], answer)
        attempt = AttemptLog(
            user_id=session.user_id, client_submission_id=f"exam:{session.id}:{code}:{qid}",
            question_id=qid, question_version=version, mode="exam", exam_session_id=session.id,
            user_answer_json=answer, grading_status=status, score_obtained=maximum * fraction, max_score=maximum,
        )
        db.add(attempt)
        attempts.append(attempt)
        if status in WRONG_BOOK_GRADES:
            await mark_wrong(db, qid, now)
    await db.flush()

    auto_score, pending_score = _scores(attempts)
    state = state | {
        "status": "auto_locked" if client_submit_id is None else "submitted",
        "submitted_at": now.isoformat(), "client_submit_id": client_submit_id, "draft_answers": answers,
        "auto_graded_score": auto_score, "pending_manual_score": pending_score,
        "attempt_ids": [attempt.id for attempt in attempts],
    }
    _save_state(session, code, state)
    _update_session_totals(session)
    if all(row["status"] in LOCKED for row in session.section_states_json.values()):
        session.status = "submitted"
        session.submitted_at = now
    return state


async def _reconcile_timeouts(db: AsyncSession, session: ExamSession, now: datetime) -> None:
    for section in session.paper.sections_json:
        state = session.section_states_json[section["section_code"]]
        if state["status"] == "in_progress" and now > datetime.fromisoformat(state["deadline_at"]):
            await _lock_section(db, session, section, state, state.get("draft_answers", {}), now)


async def get_session(db: AsyncSession, session_id: int) -> ExamSessionOut:
    session, now = await _load_session(db, session_id)
    await commit(db)
    return session_out(session, now)


async def start_section(db: AsyncSession, session_id: int, code: str) -> ExamSectionStartOut:
    session, now = await _load_session(db, session_id)
    section, state = _section(session, code)
    snapshots = await _snapshots(db, section)
    if state["status"] == "not_started":
        state = {
            "status": "in_progress", "started_at": now.isoformat(),
            "deadline_at": (now + timedelta(minutes=section["duration_min"])).isoformat(),
        }
        _save_state(session, code, state)
    await commit(db)
    return ExamSectionStartOut(
        session_id=session_id, section_code=code, status=state["status"], started_at=state["started_at"],
        deadline_at=state["deadline_at"], remaining_sec=_remaining(state, now),
        questions=[ExamQuestionBlindOut.model_validate(snapshots[item["question_id"], item["question_version"]] | item)
                   for item in section["items"]], draft_answers=state.get("draft_answers", {}),
    )


async def save_draft(db: AsyncSession, session_id: int, code: str,
                     payload: ExamSectionDraftIn) -> ExamSectionDraftOut:
    session, now = await _load_session(db, session_id)
    section, state = _section(session, code)
    locked = state["status"] in LOCKED
    if not locked:
        if state["status"] != "in_progress":
            await commit(db)
            raise AppError(409, "ERR_EXAM_NOT_STARTED", "请先开始本科目考试")
        _check_answers(section, payload.answers)
        state = state | {"draft_answers": payload.answers}
        _save_state(session, code, state)
    await commit(db)
    return ExamSectionDraftOut(
        session_id=session_id, section_code=code, status=state["status"], auto_locked=locked,
        remaining_sec=_remaining(state, now), saved_count=len(state.get("draft_answers", {})),
    )


async def submit_section(db: AsyncSession, session_id: int, code: str,
                         payload: ExamSectionSubmitIn) -> ExamSectionSubmitOut:
    session, now = await _load_session(db, session_id)
    section, state = _section(session, code)
    duplicate = state["status"] in LOCKED
    if not duplicate:
        if state["status"] != "in_progress":
            await commit(db)
            raise AppError(409, "ERR_EXAM_NOT_STARTED", "请先开始本科目考试")
        answers = state.get("draft_answers", {}) if payload.answers is None else payload.answers
        _check_answers(section, answers)
        state = await _lock_section(db, session, section, state, answers, now, payload.client_submit_id)
    await commit(db)
    return ExamSectionSubmitOut(
        session_id=session_id, section_code=code, duplicate=duplicate, status=state["status"],
        auto_graded_score=state["auto_graded_score"], pending_manual_score=state["pending_manual_score"],
        max_score=section["total_score"], session_status=session.status,
    )


def _scores(attempts) -> tuple[float, float]:
    return (sum(attempt.score_obtained for attempt in attempts),
            sum(attempt.max_score for attempt in attempts if attempt.grading_status == "pending_review"))


def _update_session_totals(session: ExamSession) -> None:
    states = session.section_states_json.values()
    session.auto_graded_score = sum(state.get("auto_graded_score", 0) for state in states)
    session.pending_manual_score = sum(state.get("pending_manual_score", 0) for state in states)


async def _session_attempts(db: AsyncSession, session: ExamSession) -> dict[int, AttemptLog]:
    attempts = await db.scalars(select(AttemptLog).where(
        AttemptLog.exam_session_id == session.id, AttemptLog.user_id == session.user_id,
    ))
    return {attempt.id: attempt for attempt in attempts}


async def recompute_session_scores(db: AsyncSession, session: ExamSession) -> None:
    attempts = await _session_attempts(db, session)
    for code, state in session.section_states_json.items():
        if state["status"] not in LOCKED:
            continue
        attempt_ids = state["attempt_ids"]
        # Hard deletes in older builds could cascade to attempts in a frozen section.
        if any(attempt_id not in attempts for attempt_id in attempt_ids):
            continue
        auto_score, pending_score = _scores([attempts[attempt_id] for attempt_id in attempt_ids])
        _save_state(session, code, state | {
            "auto_graded_score": auto_score, "pending_manual_score": pending_score,
        })
    _update_session_totals(session)


async def repair_legacy_session_scores(db: AsyncSession) -> None:
    # Older builds left scores stale after self-grading and while sections were still open.
    await begin_write(db)
    sessions = await db.scalars(select(ExamSession).where(
        (ExamSession.status == "in_progress") | (ExamSession.pending_manual_score > 0),
        select(AttemptLog.id).where(AttemptLog.exam_session_id == ExamSession.id).exists(),
    ))
    for session in sessions:
        await recompute_session_scores(db, session)
    await commit(db)


def _submitted_at(session: ExamSession) -> datetime | None:
    return session.submitted_at.replace(tzinfo=timezone.utc) if session.submitted_at else None


async def report(db: AsyncSession, session_id: int) -> ExamReportOut:
    session, _ = await _load_session(db, session_id)
    await db.flush()
    attempts = await _session_attempts(db, session)
    sections = []
    for section in session.paper.sections_json:
        code = section["section_code"]
        state = session.section_states_json[code]
        items = []
        if state["status"] in LOCKED:
            snapshots = await _snapshots(db, section)
            section_attempts = [attempts[attempt_id] for attempt_id in state["attempt_ids"]]
            items = _report_items(section, snapshots, section_attempts)
        sections.append(ExamReportSectionOut(
            section_code=code, subject_name=section["subject_name"], status=state["status"],
            auto_graded_score=state.get("auto_graded_score", 0),
            pending_manual_score=state.get("pending_manual_score", 0),
            max_score=section["total_score"], submitted_at=state.get("submitted_at"), items=items,
        ))
    result = ExamReportOut(
        session_id=session.id, paper_id=session.paper_id, paper_title=session.paper.title,
        status=session.status, total_max_score=session.paper.total_score, submitted_at=_submitted_at(session),
        auto_graded_score=session.auto_graded_score, pending_manual_score=session.pending_manual_score, sections=sections,
        pattern_breakdown=await _pattern_breakdown(db, sections),
    )
    await commit(db)
    return result


async def _pattern_breakdown(
    db: AsyncSession, sections: list[ExamReportSectionOut],
) -> list[ExamPatternBreakdownOut]:
    question_ids = {item.question_id for section in sections for item in section.items}
    if not question_ids:
        return []
    # Backfill updates current tags without changing the snapshots used for grading.
    tags_by_question = {question_id: tags for question_id, tags in await db.execute(
        select(Question.id, Question.tags_json).where(Question.id.in_(question_ids))
    )}
    groups: dict[tuple[str, str], ExamPatternBreakdownOut] = {}
    for section in sections:
        for item in section.items:
            tags = tags_by_question.get(item.question_id, [])
            for tag in dict.fromkeys(tags):
                if not tag.startswith(PATTERN_PREFIX) or tag == PATTERN_PREFIX:
                    continue
                pattern = tag[len(PATTERN_PREFIX):]
                key = (section.section_code, pattern)
                wrong = item.grading_status in ("wrong", "partial") or item.score_obtained < item.max_score
                if key not in groups:
                    groups[key] = ExamPatternBreakdownOut(
                        pattern=pattern, subject_code=section.section_code, total_count=1, wrong_count=int(wrong),
                        earned_score=item.score_obtained, max_score=item.max_score, loss_score=0, accuracy_pct=0,
                    )
                else:
                    row = groups[key]
                    row.total_count += 1
                    row.wrong_count += wrong
                    row.earned_score += item.score_obtained
                    row.max_score += item.max_score
    for row in groups.values():
        row.loss_score = round(max(0, row.max_score - row.earned_score), 2)
        if row.max_score:
            row.accuracy_pct = round(row.earned_score / row.max_score * 100, 1)
    return sorted(groups.values(), key=lambda row: (-row.loss_score, -row.wrong_count, row.pattern))


def _report_items(section: dict, snapshots: dict, attempts: list[AttemptLog]) -> list[ExamReportItemOut]:
    items = []
    for item, attempt in zip(section["items"], attempts, strict=True):
        snapshot = snapshots[attempt.question_id, attempt.question_version]
        answer = snapshot["answer_json"]
        items.append(ExamReportItemOut(
            order=item["order"], question_id=attempt.question_id, question_version=attempt.question_version,
            q_type=snapshot["q_type"], stem_md=snapshot["stem_md"], options_json=snapshot["options_json"],
            attempt_id=attempt.id, user_answer=attempt.user_answer_json, grading_status=attempt.grading_status,
            score_obtained=attempt.score_obtained, max_score=attempt.max_score, correct_answer=answer,
            analysis_md=snapshot["analysis_md"], scoring_points=snapshot["scoring_points_json"] or answer.get("scoring_points", []),
        ))
    return items
