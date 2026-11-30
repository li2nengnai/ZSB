from datetime import datetime
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class DailyStudyPlan(Base, TimestampMixin):
    """M3 每日学习计划（按考试年度 + 本地学习日唯一存储目标与打卡备注）"""

    __tablename__ = "daily_study_plans"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "exam_profile_id",
            "plan_date",
            name="uq_daily_study_plan_day",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    exam_profile_id: Mapped[int] = mapped_column(
        ForeignKey("exam_profiles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    plan_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    target_questions: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    target_flashcards: Mapped[int] = mapped_column(Integer, nullable=False, default=25)
    target_focus_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=90)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class FocusSession(Base, TimestampMixin):
    """M3 番茄钟与专注时长记录（client_session_id 事务级幂等去重）"""

    __tablename__ = "focus_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    client_session_id: Mapped[str] = mapped_column(
        String(128), unique=True, nullable=False, index=True
    )
    subject_id: Mapped[int | None] = mapped_column(
        ForeignKey("subjects.id", ondelete="SET NULL"), nullable=True, index=True
    )
    mode: Mapped[str] = mapped_column(String(24), nullable=False, default="pomodoro")
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    study_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
