from sqlalchemy import Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class MajorMapping(Base, TimestampMixin):
    """河北专升本 专科专业 -> 本科报考专业 -> 联考组 对照表"""

    __tablename__ = "major_mappings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    junior_major_code: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    junior_major_name: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    undergrad_major_name: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    joint_group: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    exam_subjects_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    policy_year: Mapped[int] = mapped_column(Integer, nullable=False, default=2026, index=True)
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="sample_reference"
    )  # verified / unverified / sample_reference
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")


class AdmissionSchool(Base, TimestampMixin):
    """河北专升本公办/民办/独立学院院校库"""

    __tablename__ = "admission_schools"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    school_code: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    name: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    city: Mapped[str] = mapped_column(String(64), nullable=False, default="", index=True)
    school_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default="public", index=True
    )  # public / private / independent
    tuition_min: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tuition_max: Mapped[int | None] = mapped_column(Integer, nullable=True)
    joint_groups_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    majors_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    official_url: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="sample_reference"
    )
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")


class ScoreLineRecord(Base, TimestampMixin):
    """河北专升本历年分数线（严格区分省控线 / 投档线 / 录取最低分、考生类别与官方来源）"""

    __tablename__ = "score_line_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    year: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    joint_group: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    undergrad_major: Mapped[str] = mapped_column(String(128), nullable=False, default="", index=True)
    school_id: Mapped[int | None] = mapped_column(
        ForeignKey("admission_schools.id", ondelete="SET NULL"), nullable=True, index=True
    )
    candidate_category: Mapped[str] = mapped_column(
        String(32), nullable=False, default="ordinary", index=True
    )  # ordinary / special_poor / retired_soldier / skill_competition
    line_type: Mapped[str] = mapped_column(
        String(32), nullable=False, index=True
    )  # provincial_control / filing_min / admission_min
    score: Mapped[float] = mapped_column(Float, nullable=False)
    full_score: Mapped[int] = mapped_column(Integer, nullable=False, default=500)
    plan_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="sample_reference"
    )
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")


class AdmissionTarget(Base, TimestampMixin):
    """考生本机志愿目标与目标分差距追踪（冲 / 稳 / 保）"""

    __tablename__ = "admission_targets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False, default="local", index=True)
    school_id: Mapped[int | None] = mapped_column(
        ForeignKey("admission_schools.id", ondelete="SET NULL"), nullable=True, index=True
    )
    school_name: Mapped[str] = mapped_column(String(128), nullable=False)
    undergrad_major: Mapped[str] = mapped_column(String(128), nullable=False)
    joint_group: Mapped[str] = mapped_column(String(64), nullable=False, default="ligong3")
    candidate_category: Mapped[str] = mapped_column(String(32), nullable=False, default="ordinary")
    target_score: Mapped[float] = mapped_column(Float, nullable=False)
    priority_tier: Mapped[str] = mapped_column(
        String(16), nullable=False, default="stable"
    )  # rush / stable / safe
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
