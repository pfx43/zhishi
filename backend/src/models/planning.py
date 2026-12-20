"""动态排期模型：偏好（含乐观锁）、预览、幂等键、主动提醒队列。"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import Boolean, Date, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..core.database import Base


def _uuid(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex}"


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class PlanningPreferences(Base):
    """用户排期偏好与全局排程乐观锁版本号。

    星期编号严格采用前端契约（JS ``getUTCDay`` 口径）：**0=周日, 1=周一, ..., 6=周六**。
    """

    __tablename__ = "planning_preferences"

    user_id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    version: Mapped[int] = mapped_column(Integer, default=1)
    daily_minutes: Mapped[int] = mapped_column(Integer, default=60)
    weekend_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    weekend_daily_minutes: Mapped[int] = mapped_column(Integer, default=90)
    catchup_weekdays_json: Mapped[str] = mapped_column(Text, default="[6]")
    rest_weekdays_json: Mapped[str] = mapped_column(Text, default="[0]")
    blocked_dates_json: Mapped[str] = mapped_column(Text, default="[]")
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Shanghai")
    day_boundary_hour: Mapped[int] = mapped_column(Integer, default=4)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=_now, onupdate=_now)


class PlanningPreview(Base):
    """先预览再确认的顺延 / 并入今天 / 依次推后方案。"""

    __tablename__ = "planning_previews"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: _uuid("prev"))
    user_id: Mapped[int] = mapped_column(Integer, default=1, index=True)
    mode: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="pending_confirmation")
    base_version: Mapped[int] = mapped_column(Integer, nullable=False)
    scope_from: Mapped[date] = mapped_column(Date, nullable=False)
    scope_to: Mapped[date] = mapped_column(Date, nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="")
    strategy_rationale: Mapped[str] = mapped_column(Text, default="")
    changes_json: Mapped[str] = mapped_column(Text, default="[]")
    unresolved_json: Mapped[str] = mapped_column(Text, default="[]")
    affected_dates_json: Mapped[str] = mapped_column(Text, default="[]")
    applied_receipt_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=_now)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PlanningIdempotencyKey(Base):
    """写接口（preview / confirm）幂等记录。"""

    __tablename__ = "planning_idempotency_keys"
    __table_args__ = (
        UniqueConstraint("user_id", "endpoint", "idempotency_key", name="uq_planning_idem_key"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(Integer, default=1)
    endpoint: Mapped[str] = mapped_column(String(128), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    response_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=_now)


class PlanningReminder(Base):
    """主动提醒队列（目前仅逾期未完成任务 ``overdue_rollover``）。"""

    __tablename__ = "planning_reminders"
    __table_args__ = (
        UniqueConstraint("user_id", "dedupe_key", name="uq_planning_reminder_dedupe"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: _uuid("rem"))
    user_id: Mapped[int] = mapped_column(Integer, default=1, index=True)
    dedupe_key: Mapped[str] = mapped_column(String(128), nullable=False)
    kind: Mapped[str] = mapped_column(String(32), default="overdue_rollover")
    due_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    preview_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    task_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    title: Mapped[str] = mapped_column(String(200), default="")
    message: Mapped[str] = mapped_column(Text, default="")
    state: Mapped[str] = mapped_column(String(32), default="pending")
    snoozed_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=_now, onupdate=_now)
