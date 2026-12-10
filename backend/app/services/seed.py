from datetime import date
import json
from pathlib import Path

from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import database
from app.config import settings
from app.models import AdmissionSchool, ExamProfile, MajorMapping, ScoreLineRecord, Subject, UserWorkspaceState
from app.schemas.admission import ScoreLineCreateIn
from app.services.core import begin_write
from app.services.packages import apply_package, parse_package

SEED_DIR = Path(__file__).resolve().parents[2] / "seed_data"
SUBJECT_CONFIGS = [
    {"subject_code": code, "full_score": score, "duration_min": minutes, "category": category}
    for code, score, minutes, category in (
        ("politics", 100, 60, "common"), ("english", 100, 60, "common"),
        ("math1", 150, 90, "professional"), ("it_intro", 150, 90, "professional"),
    )
]


async def seed_if_empty(app: FastAPI) -> None:
    app.state.import_batches = {}
    async with database.AsyncSessionLocal() as db:
        await begin_write(db)
        if await db.scalar(select(ExamProfile.id).limit(1)) is None:
            db.add_all([
                ExamProfile(
                    uid="exam-2026-ligong3", name="2026 历史参考", exam_year=2026,
                    joint_group="ligong3", syllabus_version="2026", exam_date=date(2026, 4, 18),
                    policy_status="historical", subject_configs_json=SUBJECT_CONFIGS,
                ),
                ExamProfile(
                    uid="exam-2027-ligong3", name="2027 默认备考", exam_year=2027,
                    joint_group="ligong3", syllabus_version="2027", policy_status="active",
                    subject_configs_json=SUBJECT_CONFIGS, is_default=True,
                ),
            ])
            await db.flush()
        await _seed_workspace(db)
        if await db.scalar(select(Subject.id).limit(1)) is None:
            paths = sorted(SEED_DIR.glob("*.zsb.json"))
        else:
            paths = [SEED_DIR / "hebei_2026_core_pack.zsb.json"]
        for path in paths:
            if not path.is_file():
                continue
            source = parse_package(json.loads(path.read_text(encoding="utf-8")))
            await apply_package(db, source, persist=True)
        await _seed_admission(db, SEED_DIR / "policy_hebei_reference.json")
        await db.commit()


async def _seed_workspace(db: AsyncSession) -> None:
    user_id = settings.default_user_id
    if await db.scalar(select(UserWorkspaceState.id).where(UserWorkspaceState.user_id == user_id)) is not None:
        return
    profile_id = await db.scalar(
        select(ExamProfile.id).where(ExamProfile.is_default)
        .order_by(ExamProfile.exam_year.desc(), ExamProfile.id.asc()).limit(1)
    )
    if profile_id is not None:
        db.add(UserWorkspaceState(
            user_id=user_id, active_profile_id=profile_id,
            timezone=settings.default_timezone, day_rollover_hour=settings.day_rollover_hour,
        ))


async def _seed_admission(db: AsyncSession, path: Path) -> None:
    if not path.is_file():
        return
    if await db.scalar(select(AdmissionSchool.id).limit(1)) is not None:
        return
    if await db.scalar(select(MajorMapping.id).limit(1)) is not None:
        return

    from app.services.admission_service import score_line_values

    data = json.loads(path.read_text(encoding="utf-8"))
    for entry in data["major_mappings"]:
        values = dict(entry)
        values["exam_subjects_json"] = values.pop("exam_subjects", [])
        db.add(MajorMapping(**values))
    schools = {}
    for entry in data["schools"]:
        values = dict(entry)
        values["joint_groups_json"] = values.pop("joint_groups", [])
        values["majors_json"] = values.pop("majors", [])
        school = AdmissionSchool(**values)
        schools[school.uid] = school
        db.add(school)
    await db.flush()
    for entry in data["score_lines"]:
        values = dict(entry)
        school_uid = values.pop("school_uid", None)
        school = schools[school_uid] if school_uid is not None else None
        values.setdefault("verification_status", "sample_reference")
        payload = ScoreLineCreateIn.model_validate(values | {"school_id": school.id if school else None})
        statement = insert(ScoreLineRecord).values(**score_line_values(payload, school))
        await db.execute(statement.on_conflict_do_nothing(index_elements=[ScoreLineRecord.uid]))
