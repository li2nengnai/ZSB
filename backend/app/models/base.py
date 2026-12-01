from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, Text, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )

class ProvenanceMixin:
    source_origin: Mapped[str] = mapped_column(Text, server_default="builtin_seed", nullable=True)
    needs_review: Mapped[bool] = mapped_column(Boolean, server_default=text("0"), nullable=True)
