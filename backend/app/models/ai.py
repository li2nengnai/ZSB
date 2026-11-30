from sqlalchemy import Boolean, ForeignKey, Integer, JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class AiProvider(Base, TimestampMixin):
    """M2 多渠道 AI 供应方（严禁存储明文 API Key，仅存 credential_ref）"""

    __tablename__ = "ai_providers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    provider_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default="openai_compat"
    )  # openai_compat / ollama
    base_url: Mapped[str] = mapped_column(String(512), nullable=False)
    # Credential reference ONLY: "env:BUDDYPOOL_API_KEY" | "keyring:zsb_buddypool" | ""
    credential_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    is_remote: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    models_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    capabilities_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class AiTaskRoute(Base, TimestampMixin):
    """M2 AI 任务路由与远程上传授权策略（禁止跨越授权边界主备回退）"""

    __tablename__ = "ai_task_routes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_type: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False, index=True
    )  # ocr_question / ocr_annotations / parse_doc / explain_wrong / generate_variants / grade_politics / grade_english
    primary_provider_id: Mapped[int | None] = mapped_column(
        ForeignKey("ai_providers.id", ondelete="SET NULL"), nullable=True
    )
    fallback_provider_id: Mapped[int | None] = mapped_column(
        ForeignKey("ai_providers.id", ondelete="SET NULL"), nullable=True
    )
    model_override: Mapped[str | None] = mapped_column(String(128), nullable=True)
    allow_remote_upload: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
