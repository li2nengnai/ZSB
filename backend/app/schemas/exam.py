from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

from app.schemas.common import GradingStatus, OrmBase, QType, VerificationStatus

ExamMode = Literal["single_subject", "full_4_subjects"]
ExamSessionStatus = Literal["in_progress", "submitted", "expired"]
ExamSectionStatus = Literal["not_started", "in_progress", "submitted", "auto_locked"]
PastPaperOrigin = Literal["verified_past_paper", "authored_mock", "unknown"]


class ExamPaperItemRef(BaseModel):
    order: int = Field(ge=1)
    question_id: int
    question_version: int = Field(ge=1)
    score: float = Field(gt=0)


class ExamPaperSectionOut(BaseModel):
    section_code: str
    subject_id: int
    subject_name: str
    duration_min: int = Field(gt=0)
    total_score: float = Field(gt=0)
    question_count: int = Field(ge=0)
    items: list[ExamPaperItemRef] = Field(default_factory=list)


class ExamPaperGenerateIn(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    exam_profile_id: int | None = None
    mode: ExamMode = "full_4_subjects"
    subject_code: str | None = Field(
        default=None,
        description="single_subject 模式必填：politics / english / math1 / it_intro",
    )
    max_questions_per_section: int = Field(default=30, ge=1, le=100)
    source_tag: str | None = Field(default=None, pattern=r"^真题:.+")


class PastPaperSummaryOut(BaseModel):
    paper_key: str
    source_tag: str
    title: str
    year: int | None
    subject_id: int
    subject_code: str
    subject_name: str
    question_count: int
    q_type_counts: dict[str, int]
    paper_origin: PastPaperOrigin = "unknown"
    verification_status: VerificationStatus = "unverified"


class ExamPaperOut(OrmBase):
    id: int
    uid: str
    title: str
    exam_profile_id: int
    mode: ExamMode
    total_score: float
    sections: list[ExamPaperSectionOut]
    created_at: datetime


class ExamQuestionBlindOut(BaseModel):
    """模拟考交卷前严格盲卷题目：物理不包含 answer_json / analysis_md / scoring_points"""

    order: int
    question_id: int
    question_version: int
    q_type: QType
    score: float
    stem_md: str
    options_json: dict[str, str] | None
    difficulty: int
    tags_json: list[str] = Field(default_factory=list)


class ExamSectionStateOut(BaseModel):
    section_code: str
    subject_name: str
    duration_min: int
    total_score: float
    status: ExamSectionStatus
    started_at: datetime | None = None
    deadline_at: datetime | None = None
    submitted_at: datetime | None = None
    remaining_sec: int = Field(ge=0)
    answered_count: int = Field(ge=0)
    question_count: int = Field(ge=0)
    auto_graded_score: float = 0.0
    pending_manual_score: float = 0.0
    draft_answers: dict[str, dict[str, Any]] = Field(default_factory=dict)


class ExamSessionCreateIn(BaseModel):
    paper_id: int


class ExamSessionOut(BaseModel):
    id: int
    paper_id: int
    paper_title: str
    mode: ExamMode
    status: ExamSessionStatus
    total_score: float
    auto_graded_score: float
    pending_manual_score: float
    created_at: datetime
    submitted_at: datetime | None = None
    sections: list[ExamSectionStateOut]


class ExamSectionStartOut(BaseModel):
    session_id: int
    section_code: str
    status: ExamSectionStatus
    started_at: datetime
    deadline_at: datetime
    remaining_sec: int = Field(ge=0)
    questions: list[ExamQuestionBlindOut]
    draft_answers: dict[str, dict[str, Any]] = Field(default_factory=dict)


class ExamSectionDraftIn(BaseModel):
    answers: dict[str, dict[str, Any]] = Field(
        default_factory=dict,
        description="key 为 str(question_id)，value 为与 2.1 节一致的 user_answer 结构",
    )


class ExamSectionDraftOut(BaseModel):
    session_id: int
    section_code: str
    status: ExamSectionStatus
    saved_count: int
    remaining_sec: int = Field(ge=0)
    auto_locked: bool = False


class ExamSectionSubmitIn(BaseModel):
    client_submit_id: str = Field(min_length=8, max_length=128)
    answers: dict[str, dict[str, Any]] | None = None


class ExamSectionSubmitOut(BaseModel):
    session_id: int
    section_code: str
    duplicate: bool
    status: ExamSectionStatus
    auto_graded_score: float
    pending_manual_score: float
    max_score: float
    session_status: ExamSessionStatus


class ExamReportItemOut(BaseModel):
    order: int
    question_id: int
    question_version: int
    q_type: QType
    attempt_id: int | None = None
    stem_md: str
    options_json: dict[str, str] | None = None
    user_answer: dict[str, Any] | None = None
    grading_status: GradingStatus
    score_obtained: float
    max_score: float
    correct_answer: dict[str, Any]
    analysis_md: str
    scoring_points: list[dict[str, Any]] = Field(default_factory=list)


class ExamReportSectionOut(BaseModel):
    section_code: str
    subject_name: str
    status: ExamSectionStatus
    auto_graded_score: float
    pending_manual_score: float
    max_score: float
    submitted_at: datetime | None = None
    # 未交卷科目保持 items=[]，防止通过 report 提前泄漏答案
    items: list[ExamReportItemOut] = Field(default_factory=list)


class ExamPatternBreakdownOut(BaseModel):
    pattern: str
    subject_code: str
    total_count: int = Field(ge=1)
    wrong_count: int = Field(ge=0)
    earned_score: float = Field(ge=0)
    max_score: float = Field(ge=0)
    loss_score: float = Field(ge=0)
    accuracy_pct: float = Field(ge=0, le=100)


class ExamReportOut(BaseModel):
    session_id: int
    paper_id: int
    paper_title: str
    status: ExamSessionStatus
    total_max_score: float
    auto_graded_score: float
    pending_manual_score: float
    submitted_at: datetime | None = None
    sections: list[ExamReportSectionOut]
    pattern_breakdown: list[ExamPatternBreakdownOut] = Field(default_factory=list)
