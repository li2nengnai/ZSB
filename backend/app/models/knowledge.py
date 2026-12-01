from sqlalchemy import ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, ProvenanceMixin, TimestampMixin


class KnowledgeNote(Base, TimestampMixin, ProvenanceMixin):
    """知识点勾画整理稿（三级勾画 + 口诀 + 易混定语配对表）"""

    __tablename__ = "knowledge_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_id: Mapped[int | None] = mapped_column(
        ForeignKey("knowledge_nodes.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    raw_text_md: Mapped[str] = mapped_column(Text, nullable=False)
    # [{"kind": "box"|"underline"|"bracket", "start": 0, "end": 10, "text": "...", "label": ""}]
    annotations_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    mnemonic_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # [{"attr": "最鲜明品格", "concept": "人民性", "note": ""}]
    confusable_pairs_json: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    source_ref: Mapped[str] = mapped_column(String(256), nullable=False, default="自编样例")
    license: Mapped[str] = mapped_column(String(64), nullable=False, default="CC-BY-4.0")
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="unverified"
    )


class KnowledgeEdge(Base, TimestampMixin):
    """3D/2.5D 立体知识图谱跨考点关联边"""

    __tablename__ = "knowledge_edges"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    uid: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_node_id: Mapped[int] = mapped_column(
        ForeignKey("knowledge_nodes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    target_node_id: Mapped[int] = mapped_column(
        ForeignKey("knowledge_nodes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    relation_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default="relates"
    )  # contains / contrasts / causes / mnemonic_group / relates
    label: Mapped[str] = mapped_column(String(128), nullable=False, default="")


class UserWorkspaceState(Base, TimestampMixin):
    """断点续学与软件进度持久化"""

    __tablename__ = "user_workspace_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    active_profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("exam_profiles.id", ondelete="SET NULL"), nullable=True
    )
    last_route: Mapped[str] = mapped_column(String(256), nullable=False, default="/")
    practice_cursors_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    graph_camera_state_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    study_mask_state_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Shanghai")
    day_rollover_hour: Mapped[int] = mapped_column(Integer, nullable=False, default=4)
