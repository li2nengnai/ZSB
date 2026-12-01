from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


SyncPlatform = Literal["ios", "ipados", "desktop", "web"]
SyncDirection = Literal["pull", "push"]


class SyncDeviceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    device_id: str
    device_name: str
    platform: SyncPlatform
    is_revoked: bool
    last_sync_at: datetime | None
    last_ip: str
    created_at: datetime
    updated_at: datetime


class SyncEventLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    device_id: str
    client_sync_id: str
    direction: SyncDirection
    pulled_count: int
    pushed_applied: int
    pushed_skipped: int
    server_watermark: datetime
    created_at: datetime


class SyncStatusOut(BaseModel):
    lan_addresses: list[str]
    port: int
    listening_on_lan: bool
    active_pairing_expires_at: datetime | None = None
    active_pairing_code_masked: str | None = None
    devices: list[SyncDeviceOut] = Field(default_factory=list)
    recent_logs: list[SyncEventLogOut] = Field(default_factory=list)


class SyncPairStartIn(BaseModel):
    ttl_seconds: int = Field(default=300, ge=60, le=900)


class SyncPairStartOut(BaseModel):
    pairing_code: str = Field(min_length=6, max_length=6)
    expires_at: datetime
    lan_urls: list[str]
    pair_uri: str


class SyncPairStopOut(BaseModel):
    revoked_sessions: int


class SyncPairClaimIn(BaseModel):
    pairing_code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    device_id: str = Field(min_length=4, max_length=128)
    device_name: str = Field(min_length=1, max_length=128)
    platform: SyncPlatform = "ios"


class SyncPairClaimOut(BaseModel):
    device: SyncDeviceOut
    sync_token: str
    server_time: datetime


class SyncPingOut(BaseModel):
    status: Literal["ok"] = "ok"
    app: str
    device_id: str
    server_time: datetime


class SyncAttemptLogItem(BaseModel):
    client_submission_id: str = Field(min_length=1, max_length=128)
    question_uid: str = Field(min_length=1, max_length=128)
    question_version: int = Field(default=1, ge=1)
    mode: str = Field(default="practice", max_length=32)
    user_answer_json: dict[str, Any] = Field(default_factory=dict)
    grading_status: str = Field(max_length=32)
    score_obtained: float = Field(default=0.0, ge=0.0)
    max_score: float = Field(default=1.0, ge=0.0)
    time_spent_sec: int = Field(default=0, ge=0)
    created_at: datetime


class SyncWrongBookItem(BaseModel):
    question_uid: str = Field(min_length=1, max_length=128)
    wrong_count: int = Field(default=1, ge=0)
    mastery_status: Literal["unmastered", "reviewing", "mastered"] = "unmastered"
    user_note_md: str = ""
    last_wrong_at: datetime
    updated_at: datetime


class SyncFsrsStateItem(BaseModel):
    card_uid: str = Field(min_length=1, max_length=128)
    stability: float = 0.0
    difficulty: float = 0.0
    elapsed_days: int = 0
    scheduled_days: int = 0
    reps: int = 0
    lapses: int = 0
    state: Literal["new", "learning", "review", "relearning"] = "new"
    due_at: datetime
    last_review_at: datetime | None = None
    updated_at: datetime


class SyncFsrsReviewLogItem(BaseModel):
    client_review_id: str = Field(min_length=1, max_length=128)
    card_uid: str = Field(min_length=1, max_length=128)
    rating: int = Field(ge=1, le=4)
    prev_state_json: dict[str, Any] = Field(default_factory=dict)
    next_state_json: dict[str, Any] = Field(default_factory=dict)
    reviewed_at: datetime


class SyncDailyPlanItem(BaseModel):
    exam_year: int = Field(ge=2020, le=2100)
    plan_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    target_questions: int = Field(ge=1, le=500)
    target_flashcards: int = Field(ge=1, le=500)
    target_focus_minutes: int = Field(ge=10, le=720)
    note: str | None = None
    updated_at: datetime


class SyncFocusSessionItem(BaseModel):
    client_session_id: str = Field(min_length=1, max_length=128)
    subject_code: str | None = None
    mode: str = Field(default="pomodoro", max_length=24)
    duration_minutes: int = Field(ge=1, le=360)
    study_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    started_at: datetime
    completed_at: datetime
    note: str | None = None


class SyncAdmissionTargetItem(BaseModel):
    school_name: str = Field(min_length=1, max_length=128)
    undergrad_major: str = Field(min_length=1, max_length=128)
    joint_group: str = Field(default="ligong3", max_length=64)
    candidate_category: str = Field(default="ordinary", max_length=32)
    target_score: float = Field(ge=0.0, le=500.0)
    priority_tier: Literal["rush", "stable", "safe"] = "stable"
    note: str = ""
    updated_at: datetime


class SyncWorkspaceStateItem(BaseModel):
    last_route: str = "/"
    practice_cursors_json: dict[str, Any] = Field(default_factory=dict)
    graph_camera_state_json: dict[str, Any] = Field(default_factory=dict)
    study_mask_state_json: dict[str, Any] = Field(default_factory=dict)
    timezone: str = "Asia/Shanghai"
    day_rollover_hour: int = Field(default=4, ge=0, le=12)
    updated_at: datetime


from app.schemas.import_records import SyncedImportInboxItem, SyncedImportReport, SyncedProvenance


class SyncChangesPayload(BaseModel):
    import_reports: list[SyncedImportReport] = Field(default_factory=list)
    import_inbox: list[SyncedImportInboxItem] = Field(default_factory=list)
    provenance: list[SyncedProvenance] = Field(default_factory=list)
    attempt_logs: list[SyncAttemptLogItem] = Field(default_factory=list)
    wrong_book: list[SyncWrongBookItem] = Field(default_factory=list)
    fsrs_states: list[SyncFsrsStateItem] = Field(default_factory=list)
    fsrs_review_logs: list[SyncFsrsReviewLogItem] = Field(default_factory=list)
    daily_study_plans: list[SyncDailyPlanItem] = Field(default_factory=list)
    focus_sessions: list[SyncFocusSessionItem] = Field(default_factory=list)
    admission_targets: list[SyncAdmissionTargetItem] = Field(default_factory=list)
    workspace_state: SyncWorkspaceStateItem | None = None


class SyncPullOut(BaseModel):
    server_time: datetime
    since: datetime | None = None
    total_items: int
    payload: SyncChangesPayload


class SyncPushIn(BaseModel):
    client_sync_id: str = Field(min_length=4, max_length=128)
    payload: SyncChangesPayload


class SyncPushOut(BaseModel):
    client_sync_id: str
    idempotent_replay: bool
    applied_counts: dict[str, int]
    skipped_counts: dict[str, int]
    server_time: datetime
