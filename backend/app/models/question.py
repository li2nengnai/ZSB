from datetime import datetime
from sqlalchemy import DateTime, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, ProvenanceMixin, TimestampMixin, utc_now


class Question(Base, TimestampMixin, ProvenanceMixin):
    __tablename__ = "questions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_nodes.id", ondelete="SET NULL"), nullable=True, index=True
    )
    q_type: Mapped[str] = mapped_column(
        String(32), nullable=False, index=True
    )  # single / multiple / judge / fill / essay / calc
    current_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    is_archived: Mapped[bool] = mapped_column(nullable=False, server_default=false())
    stem_md: Mapped[str] = mapped_column(Text, nullable=False)
    options_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    answer_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    analysis_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    scoring_points_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    difficulty: Mapped[int] = mapped_column(Integer, nullable=False, default=3)  # 1..5
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="自编样例")
    license: Mapped[str] = mapped_column(String(64), nullable=False, default="CC-BY-4.0")
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="unverified"
    )
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    tags_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)

    versions: Mapped[list["QuestionVersion"]] = relationship(
        back_populates="question", cascade="all, delete-orphan"
    )


class QuestionVersion(Base):
    """题目不可变版本快照，确保编辑题库后旧作答记录仍按当时版本解释"""

    __tablename__ = "question_versions"
    __table_args__ = (UniqueConstraint("question_id", "version", name="uq_question_version"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    question_id: Mapped[int] = mapped_column(
        ForeignKey("questions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )

    question: Mapped["Question"] = relationship(back_populates="versions")


class AttemptLog(Base):
    """幂等作答日志"""

    __tablename__ = "attempt_logs"
    __table_args__ = (
        UniqueConstraint("user_id", "client_submission_id", name="uq_attempt_idempotency"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    client_submission_id: Mapped[str] = mapped_column(String(128), nullable=False)
    question_id: Mapped[int] = mapped_column(
        ForeignKey("questions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    question_version: Mapped[int] = mapped_column(Integer, nullable=False)
    mode: Mapped[str] = mapped_column(
        String(32), nullable=False, default="practice"
    )  # practice / chapter / random / exam / review / sprint
    exam_session_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    user_answer_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    grading_status: Mapped[str] = mapped_column(
        String(32), nullable=False, index=True
    )  # correct / partial / wrong / pending_review
    score_obtained: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    max_score: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    time_spent_sec: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False, index=True
    )


class WrongBook(Base, TimestampMixin):
    """错题本（自动判错或部分得分时递增 wrong_count）"""

    __tablename__ = "wrong_book"
    __table_args__ = (UniqueConstraint("user_id", "question_id", name="uq_wrong_book_user_q"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    question_id: Mapped[int] = mapped_column(
        ForeignKey("questions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    wrong_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    mastery_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="unmastered", index=True
    )  # unmastered / reviewing / mastered
    error_tag: Mapped[str | None] = mapped_column(String(32), nullable=True)
    user_note_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    last_wrong_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
