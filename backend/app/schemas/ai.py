from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

from app.schemas.common import OrmBase, QType
from app.schemas.knowledge import ConfusablePair, TextAnnotation

AiProviderType = Literal["openai_compat", "ollama"]
AiTaskType = Literal[
    "ocr_question",
    "ocr_annotations",
    "parse_doc",
    "explain_wrong",
    "generate_variants",
    "grade_politics",
    "grade_english",
]


class AiProviderCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    provider_type: AiProviderType = "openai_compat"
    base_url: str = Field(min_length=8, max_length=512)
    credential_ref: str = Field(
        default="",
        max_length=256,
        description="凭据引用：env:VAR_NAME 或 keyring:KEY_NAME；本地 Ollama 可留空",
    )
    api_key: str | None = Field(
        default=None,
        max_length=512,
        description="可选一次性写入系统 keyring 的密钥，绝不写入 SQLite 或回显",
    )
    models_json: list[str] = Field(default_factory=list)
    priority: int = Field(default=10, ge=1, le=100)
    enabled: bool = True


class AiProviderUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    provider_type: AiProviderType | None = None
    base_url: str | None = Field(default=None, min_length=8, max_length=512)
    credential_ref: str | None = Field(default=None, max_length=256)
    api_key: str | None = Field(default=None, max_length=512)
    models_json: list[str] | None = None
    priority: int | None = Field(default=None, ge=1, le=100)
    enabled: bool | None = None


class AiProviderOut(OrmBase):
    """对外响应模型：物理不包含任何 api_key 明文字段"""

    id: int
    name: str
    provider_type: AiProviderType
    base_url: str
    credential_ref: str
    has_credential: bool = False
    is_remote: bool
    models_json: list[str]
    capabilities_json: dict[str, Any]
    priority: int
    enabled: bool
    created_at: datetime
    updated_at: datetime


class AiProviderTestOut(BaseModel):
    provider_id: int
    ok: bool
    latency_ms: int | None = None
    available_models: list[str] = Field(default_factory=list)
    vision_supported: bool = False
    json_mode_supported: bool = False
    detail: str = ""


class AiTaskRouteItemIn(BaseModel):
    task_type: AiTaskType
    primary_provider_id: int | None = None
    fallback_provider_id: int | None = None
    model_override: str | None = Field(default=None, max_length=128)
    allow_remote_upload: bool = False


class AiTaskRouteOut(OrmBase):
    id: int
    task_type: AiTaskType
    primary_provider_id: int | None
    fallback_provider_id: int | None
    model_override: str | None
    allow_remote_upload: bool
    updated_at: datetime


class AiTaskRoutesUpdateIn(BaseModel):
    routes: list[AiTaskRouteItemIn] = Field(min_length=1)


class AiExecutionMeta(BaseModel):
    provider_name: str | None = None
    model_used: str | None = None
    used_fallback: bool = False
    degraded_offline: bool = False
    latency_ms: int | None = None


class AiOcrQuestionDraft(BaseModel):
    subject_code: str = "math1"
    q_type: QType = "single"
    stem_md: str
    options_json: dict[str, str] | None = None
    answer_json: dict[str, Any] = Field(default_factory=dict)
    analysis_md: str = ""
    scoring_points_json: list[dict[str, Any]] = Field(default_factory=list)
    difficulty: int = Field(default=3, ge=1, le=5)
    tags: list[str] = Field(default_factory=list)


class AiOcrQuestionOut(BaseModel):
    meta: AiExecutionMeta
    draft: AiOcrQuestionDraft
    warnings: list[str] = Field(default_factory=list)


class AiOcrAnnotationsOut(BaseModel):
    meta: AiExecutionMeta
    title: str
    raw_text_md: str
    annotations_json: list[TextAnnotation] = Field(default_factory=list)
    mnemonic_text: str = ""
    confusable_pairs_json: list[ConfusablePair] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class AiParseDocOut(BaseModel):
    meta: AiExecutionMeta
    import_batch_id: str | None = None
    questions_preview: list[AiOcrQuestionDraft] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class AiExplainWrongIn(BaseModel):
    question_id: int
    user_answer: dict[str, Any] | None = None
    follow_up_question: str | None = Field(default=None, max_length=1000)


class AiExplainWrongOut(BaseModel):
    meta: AiExecutionMeta
    explanation_md: str
    pitfall_summary: str = ""
    key_steps: list[str] = Field(default_factory=list)


class AiGenerateVariantsIn(BaseModel):
    question_id: int
    count: int = Field(default=2, ge=1, le=5)


class AiGenerateVariantsOut(BaseModel):
    meta: AiExecutionMeta
    variants: list[AiOcrQuestionDraft] = Field(default_factory=list)


class AiGradePoliticsIn(BaseModel):
    question_id: int
    user_answer_text: str = Field(min_length=1, max_length=6000)


class AiPoliticsPointHit(BaseModel):
    keyword: str
    max_score: float
    awarded_score: float
    matched: bool
    comment: str = ""


class AiGradePoliticsOut(BaseModel):
    meta: AiExecutionMeta
    total_awarded: float
    max_score: float
    point_hits: list[AiPoliticsPointHit] = Field(default_factory=list)
    improvement_md: str = ""


class AiGradeEnglishIn(BaseModel):
    prompt_text: str = Field(min_length=1, max_length=4000)
    essay_text: str = Field(min_length=1, max_length=8000)
    max_score: float = Field(default=20.0, gt=0, le=50)


class AiGradeEnglishOut(BaseModel):
    meta: AiExecutionMeta
    estimated_score: float
    max_score: float
    grammar_issues: list[str] = Field(default_factory=list)
    upgraded_sentences: list[str] = Field(default_factory=list)
    feedback_md: str = ""
