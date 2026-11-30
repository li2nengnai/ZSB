from datetime import date
from sqlalchemy import Boolean, Date, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin


class ExamProfile(Base, TimestampMixin):
    """考试年度、联考组、考纲版本配置（与科目解耦）"""

    __tablename__ = "exam_profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    exam_year: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    joint_group: Mapped[str] = mapped_column(String(64), nullable=False)  # ligong3 / ligong4
    syllabus_version: Mapped[str] = mapped_column(String(64), nullable=False)
    exam_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    policy_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="historical"
    )  # historical / active / custom
    subject_configs_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="")


class Subject(Base, TimestampMixin):
    __tablename__ = "subjects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)  # common / professional
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    nodes: Mapped[list["KnowledgeNode"]] = relationship(
        back_populates="subject", cascade="all, delete-orphan"
    )


class KnowledgeNode(Base, TimestampMixin):
    __tablename__ = "knowledge_nodes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_nodes.id", ondelete="CASCADE"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    level: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    weight: Mapped[int] = mapped_column(Integer, nullable=False, default=3)  # 1..5
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="unverified"
    )
    summary_md: Mapped[str] = mapped_column(Text, nullable=False, default="")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    subject: Mapped["Subject"] = relationship(back_populates="nodes")
