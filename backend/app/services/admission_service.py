from collections import defaultdict
from datetime import datetime

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdmissionSchool, AdmissionTarget, AttemptLog, ExamSession, MajorMapping, Question,
    ScoreLineRecord, Subject,
)
from app.schemas.admission import (
    AdmissionSchoolOut, AdmissionTargetCreateIn, AdmissionTargetOut,
    AdmissionTargetOverviewOut, AdmissionTargetUpdateIn, CandidateCategory, MajorMappingOut,
    SchoolType, ScoreLineCreateIn, ScoreLineRecordOut, ScoreLineSummaryItem, ScoreLineType,
)
from app.security import AppError
from app.services.analytics import mastery
from app.services.core import begin_write, commit, new_uid, require, update_fields
from app.services.exam_engine import FULL_SUBJECTS, LOCKED, session_query
from app.services.fsrs import USER, as_utc
from app.services.seed import SUBJECT_CONFIGS

TARGET_USER = "local"
SCHOOL_LINES = ("filing_min", "admission_min")


async def list_majors(
    db: AsyncSession, q: str | None, joint_group: str | None, policy_year: int | None,
) -> list[MajorMappingOut]:
    query = select(MajorMapping).order_by(MajorMapping.policy_year.desc(), MajorMapping.id)
    if q:
        query = query.where(or_(
            MajorMapping.junior_major_code.icontains(q, autoescape=True),
            MajorMapping.junior_major_name.icontains(q, autoescape=True),
            MajorMapping.undergrad_major_name.icontains(q, autoescape=True),
        ))
    if joint_group is not None:
        query = query.where(MajorMapping.joint_group == joint_group)
    if policy_year is not None:
        query = query.where(MajorMapping.policy_year == policy_year)
    return [MajorMappingOut.model_validate(row) for row in await db.scalars(query)]


async def list_schools(
    db: AsyncSession, q: str | None, school_type: SchoolType | None,
    city: str | None, joint_group: str | None,
) -> list[AdmissionSchoolOut]:
    query = select(AdmissionSchool).order_by(AdmissionSchool.id)
    if q:
        query = query.where(or_(
            AdmissionSchool.name.icontains(q, autoescape=True),
            AdmissionSchool.school_code.icontains(q, autoescape=True),
        ))
    if school_type is not None:
        query = query.where(AdmissionSchool.school_type == school_type)
    if city is not None:
        query = query.where(AdmissionSchool.city == city)
    if joint_group is not None:
        groups = func.json_each(AdmissionSchool.joint_groups_json).table_valued("value")
        query = query.where(select(1).select_from(groups).where(groups.c.value == joint_group).exists())

    schools = (await db.scalars(query)).all()
    latest = (
        select(ScoreLineRecord.school_id, func.max(ScoreLineRecord.year).label("year"))
        .where(
            ScoreLineRecord.school_id.in_([school.id for school in schools]),
            ScoreLineRecord.line_type.in_(SCHOOL_LINES),
        )
        .group_by(ScoreLineRecord.school_id).subquery()
    )
    lines = await db.scalars(select(ScoreLineRecord).join(
        latest, (latest.c.school_id == ScoreLineRecord.school_id) & (latest.c.year == ScoreLineRecord.year),
    ).where(ScoreLineRecord.line_type.in_(SCHOOL_LINES)).order_by(*_line_order()))
    summaries = defaultdict(list)
    for line in lines:
        summaries[line.school_id].append(ScoreLineSummaryItem.model_validate(line, from_attributes=True))
    return [
        AdmissionSchoolOut.model_validate(school).model_copy(update={"latest_lines": summaries[school.id]})
        for school in schools
    ]


async def list_score_lines(
    db: AsyncSession, year: int | None, joint_group: str | None, school_id: int | None,
    undergrad_major: str | None, candidate_category: CandidateCategory | None,
    line_type: ScoreLineType | None,
) -> list[ScoreLineRecordOut]:
    filters = dict(
        year=year, joint_group=joint_group, school_id=school_id, undergrad_major=undergrad_major,
        candidate_category=candidate_category, line_type=line_type,
    )
    query = select(ScoreLineRecord, AdmissionSchool).outerjoin(
        AdmissionSchool, AdmissionSchool.id == ScoreLineRecord.school_id,
    )
    query = query.where(*(
        getattr(ScoreLineRecord, key) == value for key, value in filters.items() if value is not None
    )).order_by(*_line_order())
    return [_line_output(line, school) for line, school in await db.execute(query)]


async def create_score_line(db: AsyncSession, payload: ScoreLineCreateIn) -> ScoreLineRecordOut:
    await begin_write(db)
    school = await db.get(AdmissionSchool, payload.school_id) if payload.school_id is not None else None
    line = ScoreLineRecord(**score_line_values(payload, school))
    db.add(line)
    await commit(db)
    return _line_output(line, school)


def score_line_values(payload: ScoreLineCreateIn, school: AdmissionSchool | None) -> dict:
    if payload.line_type == "provincial_control" and payload.school_id is not None:
        raise AppError(400, "ERR_SCORE_LINE_POLICY", "省控线不能关联院校")
    if payload.line_type in SCHOOL_LINES and school is None:
        raise AppError(400, "ERR_SCORE_LINE_POLICY", "投档线和录取最低分必须关联有效院校")
    if payload.score > payload.full_score:
        raise AppError(400, "ERR_SCORE_LINE_POLICY", "分数线不能超过满分")
    return payload.model_dump(exclude={"uid"}) | {"uid": new_uid(payload.uid)}


async def list_targets(db: AsyncSession) -> AdmissionTargetOverviewOut:
    targets = (await db.scalars(
        select(AdmissionTarget).where(AdmissionTarget.user_id == TARGET_USER).order_by(AdmissionTarget.id),
    )).all()
    return await _target_overview(db, targets)


async def create_target(db: AsyncSession, payload: AdmissionTargetCreateIn) -> AdmissionTargetOut:
    await begin_write(db)
    if payload.school_id is not None:
        await require(db, AdmissionSchool, payload.school_id)
    target = AdmissionTarget(user_id=TARGET_USER, **payload.model_dump())
    db.add(target)
    await commit(db)
    return (await _target_overview(db, [target])).targets[0]


async def update_target(
    db: AsyncSession, target_id: int, payload: AdmissionTargetUpdateIn,
) -> AdmissionTargetOut:
    await begin_write(db)
    target = await _require_target(db, target_id)
    fields = update_fields(payload, ("school_id",))
    if fields.get("school_id") is not None:
        await require(db, AdmissionSchool, fields["school_id"])
    for key, value in fields.items():
        setattr(target, key, value)
    await commit(db)
    return (await _target_overview(db, [target])).targets[0]


async def delete_target(db: AsyncSession, target_id: int) -> dict[str, bool]:
    await begin_write(db)
    await db.delete(await _require_target(db, target_id))
    await commit(db)
    return {"deleted": True}


def _line_order():
    return ScoreLineRecord.year.desc(), ScoreLineRecord.score.desc(), ScoreLineRecord.id.desc()


def _line_output(line: ScoreLineRecord, school: AdmissionSchool | None) -> ScoreLineRecordOut:
    return ScoreLineRecordOut.model_validate(line).model_copy(update={
        "school_name": school.name if school else None,
        "school_type": school.school_type if school else None,
    })


async def _require_target(db: AsyncSession, target_id: int) -> AdmissionTarget:
    target = await db.scalar(select(AdmissionTarget).where(
        AdmissionTarget.id == target_id, AdmissionTarget.user_id == TARGET_USER,
    ))
    if target is None:
        raise AppError(404, "ERR_NOT_FOUND", "志愿目标不存在")
    return target


def _locked_sections(session: ExamSession) -> list[str]:
    return [code for code, state in session.section_states_json.items() if state["status"] in LOCKED]


async def _latest_mocks(db: AsyncSession) -> tuple[ExamSession | None, ExamSession | None]:
    sessions = await db.scalars(session_query())
    full_subjects = set(FULL_SUBJECTS)
    latest_full = latest_partial = None
    full_key = partial_key = None
    for session in sessions:
        locked = _locked_sections(session)
        if not locked:
            continue
        section_dates = [
            as_utc(datetime.fromisoformat(session.section_states_json[code]["submitted_at"])) for code in locked
        ]
        key = (max(section_dates), session.id)
        paper_subjects = {section["section_code"] for section in session.paper.sections_json}
        if paper_subjects == set(locked) == full_subjects and session.pending_manual_score == 0:
            if full_key is None or key > full_key:
                latest_full, full_key = session, key
        elif partial_key is None or key > partial_key:
            latest_partial, partial_key = session, key
    if full_key is not None and partial_key is not None and partial_key < full_key:
        latest_partial = None
    return latest_full, latest_partial


async def _practice_score(db: AsyncSession) -> float | None:
    scores = {item["subject_code"]: item["full_score"] for item in SUBJECT_CONFIGS}
    totals = await db.execute(
        select(Subject.code, func.count(), func.sum(AttemptLog.score_obtained), func.sum(AttemptLog.max_score))
        .select_from(AttemptLog).join(Question, Question.id == AttemptLog.question_id)
        .join(Subject, Subject.id == Question.subject_id)
        .where(
            AttemptLog.user_id == USER, AttemptLog.mode.not_in(("exam", "memorize")),
            AttemptLog.grading_status.in_(("correct", "partial", "wrong")), Subject.code.in_(scores),
        )
        .group_by(Subject.code)
    )
    estimates = [
        rate * scores[code] for code, count, score, maximum in totals
        if (rate := mastery(count, score, maximum)) is not None
    ]
    return sum(estimates) if estimates else None


async def _target_overview(
    db: AsyncSession, targets: list[AdmissionTarget],
) -> AdmissionTargetOverviewOut:
    mock, partial = await _latest_mocks(db)
    mock_score = mock.auto_graded_score if mock is not None else None
    estimate = await _practice_score(db)
    effective = mock_score if mock_score is not None else estimate
    outputs = await _targets_with_references(db, targets, effective) if targets else []
    overview = AdmissionTargetOverviewOut(
        latest_mock_session_id=mock.id if mock is not None else None, latest_mock_score=mock_score,
        estimated_practice_score=estimate, effective_current_score=effective,
        score_basis="mock_exam" if mock_score is not None else "practice_estimate" if estimate is not None else "none",
        targets=outputs,
    )
    if partial is not None:
        overview.latest_partial_session_id = partial.id
        overview.latest_partial_submitted_sections = _locked_sections(partial)
        overview.latest_partial_full_score = partial.paper.total_score
        overview.latest_partial_pending_manual_score = partial.pending_manual_score
        overview.score_basis_note = (
            "最新模考尚未提交完整四科" if len(overview.latest_partial_submitted_sections) != len(FULL_SUBJECTS)
            else "最新四科模考仍有待自评题目"
        )
    return overview


async def _targets_with_references(
    db: AsyncSession, targets: list[AdmissionTarget], effective: float | None,
) -> list[AdmissionTargetOut]:
    names = [target.school_name for target in targets if target.school_id is None]
    ids_by_name = dict((await db.execute(
        select(AdmissionSchool.name, AdmissionSchool.id).where(AdmissionSchool.name.in_(names)),
    )).all())
    school_ids = [target.school_id or ids_by_name.get(target.school_name) for target in targets]
    lines = await db.scalars(select(ScoreLineRecord).where(
        ScoreLineRecord.joint_group.in_({target.joint_group for target in targets}),
        ScoreLineRecord.candidate_category.in_({target.candidate_category for target in targets}),
        or_(
            (ScoreLineRecord.line_type == "provincial_control") & ScoreLineRecord.school_id.is_(None),
            ScoreLineRecord.line_type.in_(SCHOOL_LINES) & ScoreLineRecord.school_id.in_(school_ids),
        ),
    ).order_by(*_line_order()))
    provincial = {}
    school_lines = {}
    for line in lines:
        scope = (line.joint_group, line.candidate_category)
        if line.line_type == "provincial_control":
            provincial.setdefault(scope, line)
        else:
            school_lines.setdefault((*scope, line.school_id, line.undergrad_major, line.line_type), line)
    outputs = []
    for target, school_id in zip(targets, school_ids, strict=True):
        scope = (target.joint_group, target.candidate_category)
        major_scope = (*scope, school_id, target.undergrad_major)
        control = provincial.get(scope)
        filing = school_lines.get((*major_scope, "filing_min"))
        admission = school_lines.get((*major_scope, "admission_min"))
        outputs.append(_target_output(target, effective, control, filing, admission))
    return outputs


def _target_output(
    target: AdmissionTarget, score: float | None, control: ScoreLineRecord | None,
    filing: ScoreLineRecord | None, admission: ScoreLineRecord | None,
) -> AdmissionTargetOut:
    reference = admission or filing or control
    gap = round(score - target.target_score, 1) if score is not None else None
    if gap is None:
        risk = "no_score"
    elif gap >= 0:
        risk = "on_track"
    elif gap >= -20:
        risk = "close"
    else:
        risk = "gap"
    return AdmissionTargetOut.model_validate(target).model_copy(update={
        "latest_provincial_control": control.score if control else None,
        "latest_filing_min": filing.score if filing else None,
        "latest_admission_min": admission.score if admission else None,
        "reference_year": reference.year if reference else None,
        "gap_to_target": gap, "risk_level": risk,
        "gap_to_latest_line": round(score - reference.score, 1) if score is not None and reference else None,
    })
