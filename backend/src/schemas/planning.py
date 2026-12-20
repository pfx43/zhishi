"""动态排期请求模型（对齐 frontend/src/lib/planningApi.ts）。"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


PreviewMode = Literal["reschedule", "move_to_today", "push_one_day"]
ReminderAction = Literal["shown", "dismissed", "snoozed"]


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
    model_config = ConfigDict(populate_by_name=True)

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
