from datetime import date
from typing import Literal
from pydantic import BaseModel, Field

from app.schemas.common import OrmBase, SubjectConfigItem, VerificationStatus


class ExamProfileOut(OrmBase):
    id: int
    uid: str
    name: str
    exam_year: int
    joint_group: str
    syllabus_version: str
    exam_date: date | None
    policy_status: Literal["historical", "active", "custom"]
    subject_configs_json: list[SubjectConfigItem]
    is_default: bool
    source_ref: str


class ExamProfileUpdateIn(BaseModel):
    name: str | None = None
    exam_year: int | None = None
    joint_group: str | None = None
    exam_date: date | None = None
    policy_status: Literal["historical", "active", "custom"] | None = None
    is_default: bool | None = None


class SubjectSummaryOut(OrmBase):
    id: int
    code: str
    name: str
    category: str
    sort_order: int
    question_count: int = 0
    wrong_count: int = 0
    due_card_count: int = 0
    mastery_rate: float | None = None
    mastery_status: Literal["ok", "no_data"] = "no_data"


class KnowledgeNodeCreateIn(BaseModel):
    uid: str | None = None
    parent_id: int | None = None
    title: str = Field(min_length=1, max_length=256)
    level: int = Field(default=1, ge=1, le=5)
    weight: int = Field(default=3, ge=1, le=5)
    verification_status: VerificationStatus = "unverified"
    summary_md: str = ""
    sort_order: int = 0


class KnowledgeNodeTreeOut(OrmBase):
    id: int
    uid: str
    subject_id: int
    parent_id: int | None
    title: str
    level: int
    weight: int
    verification_status: VerificationStatus
    summary_md: str
    sort_order: int
    attempt_count: int = 0
    mastery_rate: float | None = None
    status: Literal["ok", "no_data"] = "no_data"
    children: list["KnowledgeNodeTreeOut"] = Field(default_factory=list)


KnowledgeNodeTreeOut.model_rebuild()
