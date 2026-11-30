from fastapi import APIRouter

from app.schemas.admission import (
    AdmissionSchoolOut, AdmissionTargetCreateIn, AdmissionTargetOut,
    AdmissionTargetOverviewOut, AdmissionTargetUpdateIn, CandidateCategory,
    MajorMappingOut, SchoolType, ScoreLineCreateIn, ScoreLineRecordOut, ScoreLineType,
)
from app.services import admission_service as service
from app.services.core import DB, ERROR_RESPONSES

router = APIRouter(prefix="/admission", tags=["admission"], responses=ERROR_RESPONSES)


@router.get("/majors", response_model=list[MajorMappingOut])
async def list_majors(
    db: DB, q: str | None = None, joint_group: str | None = None, policy_year: int | None = None,
):
    return await service.list_majors(db, q, joint_group, policy_year)


@router.get("/schools", response_model=list[AdmissionSchoolOut])
async def list_schools(
    db: DB, q: str | None = None, school_type: SchoolType | None = None,
    city: str | None = None, joint_group: str | None = None,
):
    return await service.list_schools(db, q, school_type, city, joint_group)


@router.get("/score-lines", response_model=list[ScoreLineRecordOut])
async def list_score_lines(
    db: DB, year: int | None = None, joint_group: str | None = None,
    school_id: int | None = None, undergrad_major: str | None = None,
    candidate_category: CandidateCategory | None = None, line_type: ScoreLineType | None = None,
):
    return await service.list_score_lines(
        db, year, joint_group, school_id, undergrad_major, candidate_category, line_type,
    )


@router.post("/score-lines", response_model=ScoreLineRecordOut, status_code=201)
async def create_score_line(payload: ScoreLineCreateIn, db: DB):
    return await service.create_score_line(db, payload)


@router.get("/targets", response_model=AdmissionTargetOverviewOut)
async def list_targets(db: DB):
    return await service.list_targets(db)


@router.post("/targets", response_model=AdmissionTargetOut, status_code=201)
async def create_target(payload: AdmissionTargetCreateIn, db: DB):
    return await service.create_target(db, payload)


@router.put("/targets/{id}", response_model=AdmissionTargetOut)
async def update_target(id: int, payload: AdmissionTargetUpdateIn, db: DB):
    return await service.update_target(db, id, payload)


@router.delete("/targets/{id}")
async def delete_target(id: int, db: DB):
    return await service.delete_target(db, id)
