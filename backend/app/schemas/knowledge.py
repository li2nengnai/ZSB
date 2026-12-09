from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator

from app.schemas.common import SourceOrigin
from app.schemas.common import AnnotationKind, EdgeRelationType, OrmBase, VerificationStatus


class TextAnnotation(BaseModel):
    kind: AnnotationKind
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    text: str = Field(min_length=1)
    label: str = ""


class ConfusablePair(BaseModel):
    attr: str = Field(min_length=1)
    concept: str = Field(min_length=1)
    note: str = ""


class KnowledgeNoteCreateIn(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool = False
    uid: str | None = None
    subject_id: int
    node_id: int | None = None
    title: str = Field(min_length=1, max_length=256)
    raw_text_md: str = Field(min_length=1)
    annotations_json: list[TextAnnotation] = Field(default_factory=list)
    mnemonic_text: str = ""
    confusable_pairs_json: list[ConfusablePair] = Field(default_factory=list)
    source_ref: str = "自编样例"
    license: str = "CC-BY-4.0"
    verification_status: VerificationStatus = "unverified"


class KnowledgeNoteUpdateIn(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool | None = None
    node_id: int | None = None
    title: str | None = None
    raw_text_md: str | None = None
    annotations_json: list[TextAnnotation] | None = None
    mnemonic_text: str | None = None
    confusable_pairs_json: list[ConfusablePair] | None = None
    source_ref: str | None = None
    license: str | None = None
    verification_status: VerificationStatus | None = None


class KnowledgeNoteOut(OrmBase):
    source_origin: SourceOrigin = "builtin_seed"
    needs_review: bool = False
    id: int
    uid: str
    subject_id: int
    node_id: int | None
    title: str
    raw_text_md: str
    annotations_json: list[TextAnnotation]
    mnemonic_text: str
    confusable_pairs_json: list[ConfusablePair]
    source_ref: str
    license: str
    verification_status: VerificationStatus
    updated_at: datetime

    @field_validator("annotations_json", "confusable_pairs_json", mode="before")
    @classmethod
    def _coerce_list_json(cls, value: Any) -> list[Any]:
        if isinstance(value, list):
            return value
        return []


class KnowledgeEdgeCreateIn(BaseModel):
    uid: str | None = None
    subject_id: int
    source_node_id: int
    target_node_id: int
    relation_type: EdgeRelationType = "relates"
    label: str = ""


class KnowledgeEdgeOut(OrmBase):
    id: int
    uid: str
    subject_id: int
    source_node_id: int
    target_node_id: int
    relation_type: EdgeRelationType
    label: str


class GraphNodeOut(BaseModel):
    id: int
    uid: str
    subject_id: int
    parent_id: int | None
    title: str
    level: int
    weight: int
    summary_md: str
    mastery_rate: float | None = None
    mastery_status: Literal["ok", "no_data"] = "no_data"
    urgency_level: Literal["none", "normal", "due_soon", "overdue"] = "none"
    note_count: int = 0
    question_count: int = 0
    due_card_count: int = 0


class KnowledgeGraphOut(BaseModel):
    subject_id: int
    nodes: list[GraphNodeOut]
    edges: list[KnowledgeEdgeOut]


class ToFlashcardsOut(BaseModel):
    created_count: int
    skipped_count: int
    card_ids: list[int]


class WorkspaceStateOut(OrmBase):
    active_profile_id: int | None
    last_route: str
    practice_cursors_json: dict[str, Any]
    graph_camera_state_json: dict[str, Any]
    study_mask_state_json: dict[str, Any]
    timezone: str
    day_rollover_hour: int
    updated_at: datetime


class WorkspaceStateUpdateIn(BaseModel):
    active_profile_id: int | None = None
    last_route: str | None = None
    practice_cursors_json: dict[str, Any] | None = None
    graph_camera_state_json: dict[str, Any] | None = None
    study_mask_state_json: dict[str, Any] | None = None
    timezone: str | None = None
    day_rollover_hour: int | None = Field(default=None, ge=0, le=23)
