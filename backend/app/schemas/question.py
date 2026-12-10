from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

from app.schemas.common import SourceOrigin
from app.schemas.common import (
    GradingStatus,
    MasteryStatus,
    OrmBase,
    PracticeMode,
    QType,
    VerificationStatus,
)

WrongBookErrorTag = Literal["concept", "calculation", "reading", "careless", "other"]
WrongBookSort = Literal["wrong_count", "last_wrong_at"]
QuestionFilterMode = Literal["all", "unanswered", "wrong"]


class ScoringPoint(BaseModel):
    keyword: str
    score: float = Field(gt=0)
    description: str = ""


class QuestionCreateIn(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool = False
    uid: str | None = None
    subject_id: int
    node_id: int | None = None
    q_type: QType
    stem_md: str = Field(min_length=1)
    options_json: dict[str, str] | None = None
    answer_json: dict[str, Any]
    analysis_md: str = ""
    scoring_points_json: list[ScoringPoint] = Field(default_factory=list)
    difficulty: int = Field(default=3, ge=1, le=5)
    source_ref: str = "自编样例"
    license: str = "CC-BY-4.0"
    verification_status: VerificationStatus = "unverified"
    tags_json: list[str] = Field(default_factory=list)


class QuestionUpdateIn(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool | None = None
    node_id: int | None = None
    q_type: QType | None = None
    stem_md: str | None = None
    options_json: dict[str, str] | None = None
    answer_json: dict[str, Any] | None = None
    analysis_md: str | None = None
    scoring_points_json: list[ScoringPoint] | None = None
    difficulty: int | None = Field(default=None, ge=1, le=5)
    source_ref: str | None = None
    license: str | None = None
    verification_status: VerificationStatus | None = None
    tags_json: list[str] | None = None


class QuestionBlindOut(OrmBase):
    source_origin: SourceOrigin = "builtin_seed"
    needs_review: bool = False
    """练习/模拟取题专用：物理不包含答案、解析、采分点"""

    id: int
    uid: str
    subject_id: int
    node_id: int | None
    q_type: QType
    current_version: int
    stem_md: str
    options_json: dict[str, str] | None
    difficulty: int
    source_ref: str
    license: str
    verification_status: VerificationStatus
    tags_json: list[str]


class QuestionFullOut(QuestionBlindOut):
    """题库管理与背题模式专用：包含完整答案与解析"""

    is_archived: bool = False
    answer_json: dict[str, Any]
    analysis_md: str
    scoring_points_json: list[dict[str, Any]]
    created_at: datetime
    updated_at: datetime


class PracticeSessionIn(BaseModel):
    subject_id: int
    node_id: int | None = None
    mode: PracticeMode = "practice"
    limit: int = Field(default=20, ge=1, le=200)
    only_wrong: bool = False
    pattern: str | None = None
    prefer_unanswered: bool = False
    source_tag: str | None = None


class PracticeSessionOut(BaseModel):
    mode: PracticeMode
    total: int
    questions: list[QuestionBlindOut] | list[QuestionFullOut]


class PracticeSubmitIn(BaseModel):
    client_submission_id: str = Field(min_length=8, max_length=128)
    question_id: int
    question_version: int = Field(ge=1)
    mode: PracticeMode = "practice"
    user_answer: dict[str, Any]
    time_spent_sec: int = Field(default=0, ge=0, le=86400)


class PracticeSubmitOut(BaseModel):
    attempt_id: int
    duplicate: bool
    question_id: int
    question_version: int
    grading_status: GradingStatus
    score_obtained: float
    max_score: float
    correct_answer: dict[str, Any]
    analysis_md: str
    scoring_points: list[dict[str, Any]]
    wrong_book_updated: bool
    wrong_book_id: int | None = None


class SelfGradeIn(BaseModel):
    grading_status: Literal["correct", "partial", "wrong"]
    score_obtained: float | None = Field(default=None, ge=0)


class WrongBookItemOut(OrmBase):
    id: int
    question_id: int
    wrong_count: int
    mastery_status: MasteryStatus
    error_tag: WrongBookErrorTag | None
    user_note_md: str
    last_wrong_at: datetime
    question: QuestionFullOut


class WrongBookCreateIn(BaseModel):
    question_id: int
    user_note_md: str = ""


class WrongBookPatchIn(BaseModel):
    mastery_status: MasteryStatus | None = None
    user_note_md: str | None = None
    error_tag: WrongBookErrorTag | None = None


class WrongBookBatchIn(BaseModel):
    question_ids: list[int]
    error_tag: WrongBookErrorTag | None = None


class WrongBookBatchOut(BaseModel):
    added_count: int
    updated_count: int
    total: int


class PatternContext(BaseModel):
    subject_id: int
    subject_name: str
    node_id: int | None
    node_title: str | None
    pattern: str


class WeakPatternOut(PatternContext):
    total_questions: int
    attempted_count: int
    wrong_attempts: int
    correct_attempts: int
    accuracy: float
    active_wrong_count: int
    due_fsrs_count: int
    weak_score: int
    mastery_level: Literal["untested", "weak", "improving", "solid"]
    recent_trend: Literal["up", "down", "flat"]
    recommended_action: Literal["review_due", "drill_new", "maintain"]


class WrongFsrsStateOut(OrmBase):
    state: Literal["new", "learning", "review", "relearning"]
    due_at: datetime
    reps: int
    lapses: int
    stability: float
    difficulty: float


class WrongFsrsDueItemOut(PatternContext):
    card_id: int
    wrong_book_id: int
    wrong_count: int
    mastery_status: MasteryStatus
    error_tag: WrongBookErrorTag | None
    user_note_md: str
    is_due: bool
    fsrs_state: WrongFsrsStateOut
    question: QuestionBlindOut


class WrongFsrsSubmitIn(BaseModel):
    client_submission_id: str = Field(min_length=1, max_length=128)
    user_answer: dict[str, Any]
    time_spent_sec: int = Field(default=0, ge=0, le=86400)
    self_rating: Literal[1, 2, 3, 4] | None = None


class WrongFsrsSubmitOut(BaseModel):
    attempt_id: int
    grading_status: GradingStatus
    correct_answer: dict[str, Any]
    analysis_md: str
    scoring_points: list[dict[str, Any]]
    rating_applied: int
    next_due_at: datetime
    scheduled_days: int
    mastery_status: MasteryStatus
