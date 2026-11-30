from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field

from app.schemas.common import OrmBase

FocusMode = Literal["pomodoro", "deep", "custom"]


class SubjectPlanAllocationOut(BaseModel):
    subject_id: int
    subject_code: str
    subject_name: str
    recommended_questions: int
    due_flashcards: int
    wrong_count: int
    completed_questions_today: int
    focus_minutes_today: int


class DailyPlanOut(BaseModel):
    plan_date: str
    exam_profile_id: int
    exam_profile_name: str
    exam_date: str | None = None
    days_remaining: int | None = None
    is_sprint_window: bool = False
    target_questions: int
    target_flashcards: int
    target_focus_minutes: int
    completed_questions: int
    completed_flashcards: int
    completed_focus_minutes: int
    completion_rate: float
    note: str | None = None
    allocations: list[SubjectPlanAllocationOut] = Field(default_factory=list)


class DailyPlanUpdateIn(BaseModel):
    target_questions: int | None = Field(default=None, ge=5, le=300)
    target_flashcards: int | None = Field(default=None, ge=5, le=300)
    target_focus_minutes: int | None = Field(default=None, ge=15, le=600)
    note: str | None = Field(default=None, max_length=500)


class FocusSessionCreateIn(BaseModel):
    client_session_id: str = Field(min_length=4, max_length=128)
    subject_id: int | None = None
    mode: FocusMode = "pomodoro"
    duration_minutes: int = Field(ge=1, le=180)
    started_at: datetime | None = None
    completed_at: datetime | None = None
    note: str | None = Field(default=None, max_length=300)


class FocusSessionOut(OrmBase):
    id: int
    client_session_id: str
    subject_id: int | None = None
    subject_name: str | None = None
    mode: str
    duration_minutes: int
    study_date: str
    started_at: datetime
    completed_at: datetime
    note: str | None = None
    idempotent_replay: bool = False


class FocusSubjectStatOut(BaseModel):
    subject_id: int | None = None
    subject_name: str
    total_minutes: int
    session_count: int
    accuracy_rate: float | None = None


class FocusDayTrendOut(BaseModel):
    study_date: str
    total_minutes: int
    session_count: int
    questions_done: int
    flashcards_done: int


class FocusStatsOut(BaseModel):
    days: int
    today_minutes: int
    total_minutes: int
    total_sessions: int
    streak_days: int
    by_subject: list[FocusSubjectStatOut] = Field(default_factory=list)
    daily_trend: list[FocusDayTrendOut] = Field(default_factory=list)
    recent_sessions: list[FocusSessionOut] = Field(default_factory=list)


class SprintWeakNodeOut(BaseModel):
    node_id: int
    subject_id: int
    subject_name: str
    title: str
    exam_weight: float
    wrong_count: int
    mastery_rate: float | None = None
    due_flashcards: int
    priority_score: float


class SprintQuestionBriefOut(BaseModel):
    question_id: int
    subject_id: int
    subject_name: str
    node_id: int | None = None
    q_type: str
    stem_preview: str
    wrong_count: int
    mastery_status: str
    last_wrong_at: datetime | None = None


class SprintOverviewOut(BaseModel):
    exam_profile_id: int
    exam_profile_name: str
    days_remaining: int | None = None
    filtered_mastered_questions: int
    active_wrong_total: int
    overdue_flashcards_total: int
    high_priority_nodes: list[SprintWeakNodeOut] = Field(default_factory=list)
    high_freq_wrong_questions: list[SprintQuestionBriefOut] = Field(default_factory=list)
    daily_sprint_prescription: str
