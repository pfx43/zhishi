"""动态排期请求与响应模型（1:1 对齐 frontend/src/lib/planningApi.ts）。"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

try:
    from pydantic import ConfigDict, field_validator
except ImportError:  # Android bundles Pydantic 1.
    from pydantic import validator as field_validator

    ConfigDict = None


PreviewMode = Literal["reschedule", "move_to_today", "push_one_day"]
ReminderAction = Literal["shown", "dismissed", "snoozed"]
LoadState = Literal["light", "balanced", "full", "overloaded"]


# ── 请求 ──────────────────────────────────────────────────────────


class PlanningPreferencesIn(BaseModel):
    daily_minutes: int = Field(ge=0, le=720)
    weekend_enabled: bool = True
    weekend_daily_minutes: int = Field(ge=0, le=720)
    catchup_weekdays: list[int] = Field(default_factory=list)
    rest_weekdays: list[int] = Field(default_factory=list)
    blocked_dates: list[date] = Field(default_factory=list)
    timezone: Optional[str] = Field(default=None, max_length=64)
    expected_version: int = Field(ge=0)

    @field_validator("catchup_weekdays", "rest_weekdays")
    @classmethod
    def _validate_weekdays(cls, values: list[int]) -> list[int]:
        for v in values:
            if v < 0 or v > 6:
                raise ValueError("星期编号必须在 0–6 之间（0=周日，6=周六）")
        return sorted(set(values))


class PatchPlanTaskIn(BaseModel):
    locked: Optional[bool] = None
    task_date: Optional[date] = None
    expected_version: int = Field(ge=0)


class PreviewRequestIn(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(populate_by_name=True)
    else:  # Android bundles Pydantic 1.
        class Config:
            allow_population_by_field_name = True

    mode: PreviewMode
    from_date: date = Field(alias="from")
    to_date: date = Field(alias="to")
    task_ids: Optional[list[str]] = None
    expected_version: int = Field(ge=0)


class ConfirmPreviewIn(BaseModel):
    expected_version: int = Field(ge=0)
    selected_change_ids: Optional[list[str]] = None


class AckReminderIn(BaseModel):
    action: ReminderAction
    snoozed_until: Optional[datetime] = None


# ── 响应 ──────────────────────────────────────────────────────────


class PlanningPreferencesBaseOut(BaseModel):
    daily_minutes: int
    weekend_enabled: bool
    weekend_daily_minutes: int
    catchup_weekdays: list[int] = Field(default_factory=list)
    rest_weekdays: list[int] = Field(default_factory=list)
    blocked_dates: list[str] = Field(default_factory=list)
    timezone: Optional[str] = None


class PlanningPreferencesOut(PlanningPreferencesBaseOut):
    version: int


class PlanGoalOut(BaseModel):
    id: str
    text: str
    valid_until: Optional[str] = None
    status: str


class PlanPaceOut(BaseModel):
    has_warning: bool
    days_remaining: Optional[int] = None
    required_daily_minutes: Optional[int] = None
    summary: Optional[str] = None


class PlanTaskOut(BaseModel):
    id: str
    goal_id: Optional[str] = None
    stage_id: Optional[str] = None
    task_date: str
    original_date: Optional[str] = None
    due_at: Optional[str] = None
    title: str
    kind: str
    status: str
    estimated_minutes: Optional[int] = None
    completed_at: Optional[str] = None
    locked: bool = False
    visual_state: Optional[str] = None
    adjustment_source: Optional[str] = None
    defer_reason: Optional[str] = None
    defer_reason_tags: list[str] = Field(default_factory=list)
    href: Optional[str] = None


class PlanTaskPatchOut(PlanTaskOut):
    version: int


class DeferredTraceOut(BaseModel):
    task_id: str
    title: str
    original_date: str
    moved_to_date: str
    defer_reason: Optional[str] = None
    defer_reason_tags: list[str] = Field(default_factory=list)
    adjustment_source: Optional[str] = None


class PlanDayOut(BaseModel):
    date: str
    data_state: Optional[str] = None
    day_role: Optional[str] = None
    budget_minutes: Optional[int] = None
    planned_minutes: Optional[int] = None
    completed_minutes: Optional[int] = None
    load_state: Optional[LoadState] = None
    tasks: list[PlanTaskOut] = Field(default_factory=list)
    deferred_out_traces: list[DeferredTraceOut] = Field(default_factory=list)


class PlanOut(BaseModel):
    version: int
    today: str
    timezone: str
    day_boundary_hour: int
    generated_at: Optional[str] = None
    goal: Optional[PlanGoalOut] = None
    stages: list[Any] = Field(default_factory=list)
    preferences: Optional[PlanningPreferencesBaseOut] = None
    pace: Optional[PlanPaceOut] = None
    overdue_task_count: int = 0
    days: list[PlanDayOut] = Field(default_factory=list)


class PreviewChangeOut(BaseModel):
    change_id: str
    task_id: str
    title: str
    from_date: str
    to_date: str
    estimated_minutes: Optional[int] = None
    reason_code: Optional[str] = None
    reason_tags: list[str] = Field(default_factory=list)
    reason: str
    load_before: int
    load_after: int
    budget_minutes: int


class PreviewOut(BaseModel):
    id: str
    status: str
    base_version: int
    created_at: Optional[str] = None
    expires_at: Optional[str] = None
    affected_dates: list[str] = Field(default_factory=list)
    summary: str
    strategy_rationale: str
    changes: list[PreviewChangeOut] = Field(default_factory=list)
    unresolved: list[Any] = Field(default_factory=list)


class ConfirmPreviewOut(BaseModel):
    preview_id: str
    status: Literal["applied"] = "applied"
    version: int
    applied_changes: list[dict[str, Any]] = Field(default_factory=list)
    affected_dates: list[str] = Field(default_factory=list)
    applied_at: Optional[str] = None
    idempotent_replay: bool = False


class RejectPreviewOut(BaseModel):
    preview_id: str
    status: Literal["rejected"] = "rejected"
    resolved_at: Optional[str] = None


class ReminderItemOut(BaseModel):
    id: str
    kind: str
    dedupe_key: Optional[str] = None
    due_at: Optional[str] = None
    preview_id: Optional[str] = None
    task_ids: list[str] = Field(default_factory=list)
    title: Optional[str] = None
    message: Optional[str] = None
    expires_at: Optional[str] = None


class RemindersOut(BaseModel):
    items: list[ReminderItemOut] = Field(default_factory=list)
    next_cursor: Optional[str] = None
    server_now: Optional[str] = None


class AckReminderOut(BaseModel):
    id: str
    state: str
