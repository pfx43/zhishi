"""动态学习日历与智能顺延 API（前缀 /api/v1/planning）。

全部 10 个端点严格对齐 ``frontend/src/lib/planningApi.ts`` Zod Schema。
"""

from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.orm import Session

from ..core.database import get_db
from ..schemas.planning import (
    AckReminderIn,
    ConfirmPreviewIn,
    PatchPlanTaskIn,
    PlanningPreferencesIn,
    PreviewRequestIn,
)
from ..services import planning as planning_service
from ..services import planning_scheduler

router = APIRouter(prefix="/api/v1/planning", tags=["planning"])


@router.get("/plan")
def read_plan(
    from_date: date = Query(..., alias="from"),
    to_date: date = Query(..., alias="to"),
    db: Session = Depends(get_db),
):
    result = planning_service.get_plan(db, from_date, to_date)
    # 首次进入日历且未来 7 天全空时，后台单飞触发异步排程生成；不阻塞本接口返回
    if result.get("goal") and planning_service.future_window_empty(db, days_ahead=7):
        planning_scheduler.trigger_future_plan_async(days_ahead=7)
    return result


@router.get("/preferences")
def read_preferences(db: Session = Depends(get_db)):
    prefs = planning_service.get_or_create_preferences(db)
    return planning_service.preferences_out(prefs, include_version=True)


@router.put("/preferences")
def save_preferences(body: PlanningPreferencesIn, db: Session = Depends(get_db)):
    updated = planning_service.update_preferences(db, body)
    if planning_service.future_window_empty(db, days_ahead=7):
        planning_scheduler.trigger_future_plan_async(days_ahead=7, force=True)
    return updated


@router.patch("/tasks/{task_id}")
def patch_plan_task(
    task_id: str,
    body: PatchPlanTaskIn,
    db: Session = Depends(get_db),
):
    return planning_service.patch_task(db, task_id, body)


@router.post("/preview")
def create_plan_preview(
    body: PreviewRequestIn,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
):
    return planning_service.create_preview(db, body, idempotency_key=idempotency_key)


@router.get("/preview/{preview_id}")
def read_plan_preview(preview_id: str, db: Session = Depends(get_db)):
    return planning_service.get_preview(db, preview_id)


@router.post("/preview/{preview_id}/confirm")
def confirm_plan_preview(
    preview_id: str,
    body: ConfirmPreviewIn,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
):
    return planning_service.confirm_preview(db, preview_id, body, idempotency_key=idempotency_key)


@router.post("/preview/{preview_id}/reject")
def reject_plan_preview(preview_id: str, db: Session = Depends(get_db)):
    return planning_service.reject_preview(db, preview_id)


@router.get("/reminders")
def list_reminders(
    cursor: Optional[str] = Query(default=None),  # noqa: ARG001 - 预留游标参数
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    return planning_service.get_reminders(db, limit=limit)


@router.post("/reminders/{reminder_id}/ack")
def ack_plan_reminder(
    reminder_id: str,
    body: AckReminderIn,
    db: Session = Depends(get_db),
):
    return planning_service.ack_reminder(db, reminder_id, body)
