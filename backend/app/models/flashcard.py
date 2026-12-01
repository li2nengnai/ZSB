from datetime import datetime
from sqlalchemy import DateTime, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, ProvenanceMixin, TimestampMixin, utc_now


class Flashcard(Base, TimestampMixin, ProvenanceMixin):
    __tablename__ = "flashcards"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_nodes.id", ondelete="SET NULL"), nullable=True, index=True
    )
    source_question_id: Mapped[int | None] = mapped_column(
        ForeignKey("questions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    source_note_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_notes.id", ondelete="SET NULL"), nullable=True, index=True
    )
    card_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default="basic"
    )  # basic / cloze / mnemonic / vocab / pair / qa
    front_md: Mapped[str] = mapped_column(Text, nullable=False)
    back_md: Mapped[str] = mapped_column(Text, nullable=False)
    mnemonic_hint: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="自编样例")
    license: Mapped[str] = mapped_column(String(64), nullable=False, default="CC-BY-4.0")
    tags_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)

    fsrs_state: Mapped["FsrsState | None"] = relationship(
        back_populates="card", uselist=False, cascade="all, delete-orphan"
    )


class FsrsState(Base, TimestampMixin):
    """FSRS-5 卡片调度状态"""

    __tablename__ = "fsrs_states"
    __table_args__ = (UniqueConstraint("user_id", "card_id", name="uq_fsrs_state_user_card"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    card_id: Mapped[int] = mapped_column(
        ForeignKey("flashcards.id", ondelete="CASCADE"), nullable=False, index=True
    )
    stability: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    difficulty: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    elapsed_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    scheduled_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    lapses: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    state: Mapped[str] = mapped_column(
        String(32), nullable=False, default="new", index=True
    )  # new / learning / review / relearning
    due_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False, index=True
    )
    last_review_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    card: Mapped["Flashcard"] = relationship(back_populates="fsrs_state")


class FsrsReviewLog(Base):
    """FSRS 复习幂等事件日志（与 FsrsState 同事务提交）"""

    __tablename__ = "fsrs_review_logs"
    __table_args__ = (
        UniqueConstraint("user_id", "client_review_id", name="uq_fsrs_review_idempotency"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    client_review_id: Mapped[str] = mapped_column(String(128), nullable=False)
    card_id: Mapped[int] = mapped_column(
        ForeignKey("flashcards.id", ondelete="CASCADE"), nullable=False, index=True
    )
    rating: Mapped[int] = mapped_column(Integer, nullable=False)  # 1..4
    prev_state_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    next_state_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    reviewed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False, index=True
    )
