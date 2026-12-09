from typing import Literal
from pydantic import BaseModel, Field

from app.schemas.common import OrmBase

SchoolType = Literal["public", "private", "independent"]
CandidateCategory = Literal["ordinary", "special_poor", "retired_soldier", "skill_competition"]
ScoreLineType = Literal["provincial_control", "filing_min", "admission_min"]
PolicyVerificationStatus = Literal["verified", "unverified", "sample_reference"]
TargetPriorityTier = Literal["rush", "stable", "safe"]
TargetRiskLevel = Literal["on_track", "close", "gap", "no_score"]


class MajorMappingOut(OrmBase):
    id: int
    uid: str
    junior_major_code: str
    junior_major_name: str
    undergrad_major_name: str
    joint_group: str
    exam_subjects_json: list[str] = Field(default_factory=list)
    policy_year: int
    source_ref: str
    verification_status: PolicyVerificationStatus
    note: str


class ScoreLineSummaryItem(BaseModel):
    year: int
    line_type: ScoreLineType
    candidate_category: CandidateCategory
    undergrad_major: str
    score: float
    verification_status: PolicyVerificationStatus


class AdmissionSchoolOut(OrmBase):
    id: int
    uid: str
    school_code: str
    name: str
    city: str
    school_type: SchoolType
    tuition_min: int | None = None
    tuition_max: int | None = None
    joint_groups_json: list[str] = Field(default_factory=list)
    majors_json: list[str] = Field(default_factory=list)
    official_url: str
    source_ref: str
    verification_status: PolicyVerificationStatus
    note: str
    latest_lines: list[ScoreLineSummaryItem] = Field(default_factory=list)


class ScoreLineRecordOut(OrmBase):
    id: int
    uid: str
    year: int
    joint_group: str
    undergrad_major: str
    school_id: int | None = None
    school_name: str | None = None
    school_type: SchoolType | None = None
    candidate_category: CandidateCategory
    line_type: ScoreLineType
    score: float
    full_score: int
    plan_count: int | None = None
    source_ref: str
    verification_status: PolicyVerificationStatus
    note: str


class ScoreLineCreateIn(BaseModel):
    uid: str | None = Field(default=None, max_length=128)
    year: int = Field(ge=2020, le=2035)
    joint_group: str = Field(default="ligong3", min_length=2, max_length=64)
    undergrad_major: str = Field(default="", max_length=128)
    school_id: int | None = None
    candidate_category: CandidateCategory = "ordinary"
    line_type: ScoreLineType
    score: float = Field(ge=0, le=500)
    full_score: int = Field(default=500, ge=100, le=1000)
    plan_count: int | None = Field(default=None, ge=0, le=10000)
    source_ref: str = Field(min_length=2, max_length=256)
    verification_status: PolicyVerificationStatus = "verified"
    note: str = Field(default="", max_length=500)


class AdmissionTargetCreateIn(BaseModel):
    school_id: int | None = None
    school_name: str = Field(min_length=1, max_length=128)
    undergrad_major: str = Field(min_length=1, max_length=128)
    joint_group: str = Field(default="ligong3", min_length=2, max_length=64)
    candidate_category: CandidateCategory = "ordinary"
    target_score: float = Field(ge=0, le=500)
    priority_tier: TargetPriorityTier = "stable"
    note: str = Field(default="", max_length=500)


class AdmissionTargetUpdateIn(BaseModel):
    school_id: int | None = None
    school_name: str | None = Field(default=None, min_length=1, max_length=128)
    undergrad_major: str | None = Field(default=None, min_length=1, max_length=128)
    joint_group: str | None = Field(default=None, min_length=2, max_length=64)
    candidate_category: CandidateCategory | None = None
    target_score: float | None = Field(default=None, ge=0, le=500)
    priority_tier: TargetPriorityTier | None = None
    note: str | None = Field(default=None, max_length=500)


class AdmissionTargetOut(OrmBase):
    id: int
    school_id: int | None = None
    school_name: str
    undergrad_major: str
    joint_group: str
    candidate_category: CandidateCategory
    target_score: float
    priority_tier: TargetPriorityTier
    note: str
    latest_provincial_control: float | None = None
    latest_filing_min: float | None = None
    latest_admission_min: float | None = None
    reference_year: int | None = None
    gap_to_target: float | None = None
    gap_to_latest_line: float | None = None
    risk_level: TargetRiskLevel = "no_score"


class AdmissionTargetOverviewOut(BaseModel):
    latest_mock_score: float | None = None
    latest_mock_session_id: int | None = None
    estimated_practice_score: float | None = None
    effective_current_score: float | None = None
    score_basis: Literal["mock_exam", "practice_estimate", "none"] = "none"
    latest_partial_session_id: int | None = None
    latest_partial_submitted_sections: list[str] = Field(default_factory=list)
    latest_partial_full_score: float = 0.0
    latest_partial_pending_manual_score: float = 0.0
    score_basis_note: str = ""
    targets: list[AdmissionTargetOut] = Field(default_factory=list)
