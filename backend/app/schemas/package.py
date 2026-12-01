from datetime import datetime
from typing import Any, Literal
from app.schemas.import_records import SyncedImportInboxItem, SyncedImportReport
from pydantic import BaseModel, Field

from app.schemas.common import SourceOrigin
from app.schemas.common import (
    CardType,
    EdgeRelationType,
    QType,
    VerificationStatus,
)
from app.schemas.knowledge import ConfusablePair, TextAnnotation


class ZsbPackageMeta(BaseModel):
    title: str = Field(min_length=1, max_length=256)
    exam_year_ref: int = 2026
    joint_group: str = "ligong3"
    license: str = "CC-BY-4.0"
    source_ref: str = "自编样例"


class ZsbPackageSubject(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=128)
    category: Literal["common", "professional"] = "common"
    sort_order: int = 0


class ZsbPackageNode(BaseModel):
    uid: str = Field(min_length=1, max_length=128)
    subject_code: str
    parent_uid: str | None = None
    title: str = Field(min_length=1, max_length=256)
    level: int = Field(default=1, ge=1, le=5)
    weight: int = Field(default=3, ge=1, le=5)
    verification_status: VerificationStatus = "unverified"
    summary_md: str = ""
    sort_order: int = 0


class ZsbPackageQuestion(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool = False
    uid: str = Field(min_length=1, max_length=128)
    subject_code: str
    node_uid: str | None = None
    q_type: QType
    stem_md: str = Field(min_length=1)
    options_json: dict[str, str] | None = None
    answer_json: dict[str, Any]
    analysis_md: str = ""
    scoring_points_json: list[dict[str, Any]] = Field(default_factory=list)
    difficulty: int = Field(default=3, ge=1, le=5)
    source_ref: str = "自编样例"
    license: str = "CC-BY-4.0"
    verification_status: VerificationStatus = "unverified"
    tags: list[str] = Field(default_factory=list)


class ZsbPackageFlashcard(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool = False
    uid: str = Field(min_length=1, max_length=128)
    subject_code: str
    node_uid: str | None = None
    source_question_uid: str | None = None
    source_note_uid: str | None = None
    card_type: CardType = "basic"
    front_md: str = Field(min_length=1)
    back_md: str = Field(min_length=1)
    mnemonic_hint: str = ""
    source_ref: str = "自编样例"
    license: str = "CC-BY-4.0"
    tags: list[str] = Field(default_factory=list)


class ZsbPackageNote(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool = False
    uid: str = Field(min_length=1, max_length=128)
    subject_code: str
    node_uid: str | None = None
    title: str = Field(min_length=1, max_length=256)
    raw_text_md: str = Field(min_length=1)
    annotations_json: list[TextAnnotation] = Field(default_factory=list)
    mnemonic_text: str = ""
    confusable_pairs_json: list[ConfusablePair] = Field(default_factory=list)
    source_ref: str = "自编样例"
    license: str = "CC-BY-4.0"
    verification_status: VerificationStatus = "unverified"


class ZsbPackageEdge(BaseModel):
    uid: str = Field(min_length=1, max_length=128)
    subject_code: str
    source_node_uid: str
    target_node_uid: str
    relation_type: EdgeRelationType = "relates"
    label: str = ""


class ZsbPackageSchema(BaseModel):
    """可验证的 .zsb.json 共享包与种子数据标准协议（严禁包含个人进度或凭据）"""

    schema_version: Literal["1.0"] = "1.0"
    exported_at: datetime
    meta: ZsbPackageMeta
    subjects: list[ZsbPackageSubject] = Field(default_factory=list)
    knowledge_nodes: list[ZsbPackageNode] = Field(default_factory=list)
    questions: list[ZsbPackageQuestion] = Field(default_factory=list)
    flashcards: list[ZsbPackageFlashcard] = Field(default_factory=list)
    knowledge_notes: list[ZsbPackageNote] = Field(default_factory=list)
    knowledge_edges: list[ZsbPackageEdge] = Field(default_factory=list)
    import_reports: list[SyncedImportReport] = Field(default_factory=list)
    import_inbox: list[SyncedImportInboxItem] = Field(default_factory=list)


class ImportPreviewOut(BaseModel):
    import_batch_id: str
    file_type: Literal["zsb_json", "markdown", "excel", "pdf_text"]
    counts: dict[str, int]
    duplicate_counts: dict[str, int]
    warnings: list[str] = Field(default_factory=list)
    sample_questions: list[ZsbPackageQuestion] = Field(default_factory=list)
    sample_flashcards: list[ZsbPackageFlashcard] = Field(default_factory=list)


class ImportConfirmIn(BaseModel):
    import_batch_id: str = Field(min_length=8, max_length=128)
    duplicate_policy: Literal["skip"] = "skip"
    include_inserted_ids: bool = False


class ImportConfirmOut(BaseModel):
    inserted: dict[str, int]
    skipped: dict[str, int]
    inserted_ids: dict[str, list[int]] | None = None
