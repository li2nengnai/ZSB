from datetime import datetime
from sqlalchemy import Boolean, DateTime, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, utc_now


class SyncPairingSession(Base):
    """M3-C 局域网一次性短效 6 位配对会话（仅存 SHA-256 哈希，不落明文码）"""

    __tablename__ = "sync_pairing_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    code_masked: Mapped[str] = mapped_column(String(16), nullable=False, default="******")
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="active", index=True
    )  # active / claimed / expired / revoked
    failed_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    claimed_device_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SyncDevice(Base, TimestampMixin):
    """M3-C 已配对局域网设备（如 iPhone / iPad），令牌仅存 SHA-256 哈希"""

    __tablename__ = "sync_devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    device_name: Mapped[str] = mapped_column(String(128), nullable=False)
    platform: Mapped[str] = mapped_column(
        String(16), nullable=False, default="ios"
    )  # ios / ipados / desktop / web
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    is_revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, index=True)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_ip: Mapped[str] = mapped_column(String(64), nullable=False, default="")


class SyncEventLog(Base):
    """M3-C 局域网增量同步幂等审计日志"""

    __tablename__ = "sync_event_logs"
    __table_args__ = (
        UniqueConstraint("device_id", "client_sync_id", name="uq_sync_event_idempotency"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    client_sync_id: Mapped[str] = mapped_column(String(128), nullable=False)
    direction: Mapped[str] = mapped_column(String(16), nullable=False)  # pull / push
    pulled_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pushed_applied: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pushed_skipped: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    server_watermark: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False, index=True
    )
