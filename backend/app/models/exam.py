from datetime import datetime
from sqlalchemy import DateTime, Float, ForeignKey, Integer, JSON, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin


class ExamPaper(Base, TimestampMixin):
    """M2 500分制/单科全真模拟试卷（组卷即锁定题目版本号与分科时长）"""

    __tablename__ = "exam_papers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    exam_profile_id: Mapped[int] = mapped_column(
        ForeignKey("exam_profiles.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    mode: Mapped[str] = mapped_column(
        String(32), nullable=False, default="full_4_subjects"
    )  # single_subject / full_4_subjects
    total_score: Mapped[float] = mapped_column(Float, nullable=False, default=500.0)
    # List of section definitions:
    # [{section_code, subject_id, subject_name, duration_min, total_score,
    #   items: [{order, question_id, question_version, score}]}]
    sections_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)

    sessions: Mapped[list["ExamSession"]] = relationship(
        back_populates="paper", cascade="all, delete-orphan"
    )


class ExamSession(Base, TimestampMixin):
    """M2 模拟考场会话（分科独立计时、草稿实时持久化、超时自动锁卷与幂等交卷）"""

    __tablename__ = "exam_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    paper_id: Mapped[int] = mapped_column(
        ForeignKey("exam_papers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="in_progress", index=True
    )  # in_progress / submitted / expired
    # Dict keyed by section_code ("politics"/"english"/"math1"/"it_intro"):
    # {status: "not_started"|"in_progress"|"submitted"|"auto_locked",
    #  started_at, deadline_at, submitted_at, client_submit_id,
    #  draft_answers: {str(question_id): user_answer_dict},
    #  auto_graded_score, pending_manual_score, attempt_ids: [int]}
    section_states_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    auto_graded_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    pending_manual_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    paper: Mapped["ExamPaper"] = relationship(back_populates="sessions")
