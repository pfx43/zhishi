"""目标与今日任务 API。没有勾选完成接口。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..core.database import get_db
from ..schemas.task import GoalOut, GoalUpdate, RestoreTaskOut, TaskHistoryOut, TodayTasksOut
from ..services.task import (
    _today,
    action_for,
    ensure_today_tasks,
    evaluate,
    get_active_goal,
    goal_out,
    history_bundle,
    restore_task,
    task_out,
    today_bundle,
    upsert_active_goal,
)

router = APIRouter(prefix="/api/v1", tags=["tasks"])


@router.get("/me/goal")
def read_goal(db: Session = Depends(get_db)):
    # 读侧走远端：目标以云端为准（未登录/不可用回退本地）
    from ..services import cloud_read

    cloud = cloud_read.get_goal(db)
    if cloud is not None:
        return cloud
    row = get_active_goal(db)
    if not row:
        return None
    return goal_out(row)


@router.put("/me/goal", response_model=GoalOut)
def put_goal(body: GoalUpdate, db: Session = Depends(get_db)):
    try:
        row = upsert_active_goal(db, body.text, body.attributes, body.valid_until)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    # 写侧上云：另一台设备才能看到同一个目标
    try:
        from ..services.cloud_import import push_goal
        from ..services.sync import _access_token

        push_goal(
            db,
            text=body.text,
            attributes=body.attributes,
            valid_until=body.valid_until,
            token=_access_token(db),
        )
    except Exception:  # noqa: BLE001 - 推送失败不影响本地保存
        pass
    try:
        from ..services.planning_scheduler import trigger_future_plan_async

        trigger_future_plan_async(days_ahead=7, force=True)
    except Exception:  # noqa: BLE001 - 未来排程触发失败不影响目标保存
        pass
    return goal_out(row)


def _cloud_task_out(t: dict, fallback_goal_id: str | None = None) -> dict:
    from datetime import date as _date

    raw_date = str(t.get("for_date") or "")[:10]
    try:
        for_date = _date.fromisoformat(raw_date)
    except ValueError:
        for_date = _today()
    kind = t.get("kind") or "learn"
    return {
        "id": t.get("id"),
        "goal_id": t.get("goal_id") or fallback_goal_id,
        "for_date": for_date,
        "title": t.get("title") or "",
        "description": t.get("description"),
        "kind": kind,
        "payload": t.get("payload") if isinstance(t.get("payload"), dict) else {},
        "checker": t.get("checker") or "",
        "status": t.get("status") or "pending",
        "href": t.get("href"),
        "action": t.get("action") or action_for(kind),
        "due_at": t.get("due_at"),
        "completed_at": t.get("completed_at"),
        "expired_at": t.get("expired_at"),
    }


@router.get("/tasks/today", response_model=TodayTasksOut)
def get_today(db: Session = Depends(get_db)):
    # 读侧走远端：任务以云端为准（统一 04:00 换日口径）
    from ..services import cloud_read

    today_str = _today().isoformat()
    cloud_tasks = cloud_read.list_tasks(db, today_str)
    if cloud_tasks is not None:
        goal = cloud_read.get_goal(db)
        goal_id = goal["id"] if isinstance(goal, dict) else None
        items = [_cloud_task_out(t, goal_id) for t in cloud_tasks]
        pending = [t for t in items if t["status"] == "pending"]
        return {
            "goal": goal,
            "tasks": items,
            "pending_count": len(pending),
            "expired_count": len([t for t in items if t["status"] == "expired"]),
            "day_complete": bool(items) and not pending,
            "refill_pending": False,
            "completed_tasks": None,
        }

    return today_bundle(db)


@router.post("/tasks/today/ensure", response_model=TodayTasksOut)
def ensure_today(db: Session = Depends(get_db)):
    # 首页 ensure 也必须先采用云端当天任务（统一 04:00 换日口径），不能每端各自生成一套。
    from ..services import cloud_read

    cloud_tasks = cloud_read.list_tasks(db, _today().isoformat())
    if cloud_tasks:
        return get_today(db)
    evaluate(db)
    ensure_today_tasks(db)
    # 任务由客户端生成 → 生成完推到云端，另一台设备才能看到
    try:
        from ..services.cloud_import import push_tasks
        from ..services.sync import _access_token

        push_tasks(db, _access_token(db))
    except Exception:  # noqa: BLE001 - 推送失败不影响本地生成
        pass
    try:
        from ..services import planning as planning_service
        from ..services.planning_scheduler import trigger_future_plan_async

        if planning_service.future_window_empty(db, days_ahead=7):
            trigger_future_plan_async(days_ahead=7)
    except Exception:  # noqa: BLE001
        pass
    return today_bundle(db)


@router.get("/tasks/history", response_model=TaskHistoryOut)
def get_history(days: int = Query(60, ge=1, le=180), db: Session = Depends(get_db)):
    from datetime import date as _date, timedelta

    from ..services import cloud_read

    cloud_tasks = cloud_read.list_tasks(db)
    if cloud_tasks is None:
        return history_bundle(db, days=days)
    cutoff = _today() - timedelta(days=days - 1)
    items = []
    for t in cloud_tasks:
        raw_date = str(t.get("for_date") or "")[:10]
        try:
            task_date = _date.fromisoformat(raw_date)
        except ValueError:
            continue
        if task_date < cutoff:
            continue
        items.append(_cloud_task_out(t))
    items.sort(key=lambda item: item["for_date"], reverse=True)
    return {"tasks": items, "completed_tasks": None}


@router.post("/tasks/{task_id}/restore", response_model=RestoreTaskOut)
def restore(task_id: str, db: Session = Depends(get_db)):
    try:
        row, newly = restore_task(db, task_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"task": task_out(row), "completed_tasks": newly or None}
