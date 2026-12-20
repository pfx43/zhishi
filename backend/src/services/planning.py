"""动态学习日历与智能顺延服务（本地 SQLite 闭环 + 多端同步衔接）。

纯规则（时区、JS 星期、容量预算、确定性排程兜底）见 ``planning_rules.py``；
后台多日生成见 ``planning_scheduler.py``。
本模块负责持久化编排、乐观锁/幂等状态机、AI 方案硬约束校验与主动提醒游标分页。
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import os
import re
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Optional

from sqlalchemy.orm import Session

from ..core.errors import AppError
from ..models.goal import DailyTask, Goal, UserProfile
from ..models.planning import (
    PlanningIdempotencyKey,
    PlanningPreferences,
    PlanningPreview,
    PlanningReminder,
)
from ..schemas.planning import (
    AckReminderIn,
    ConfirmPreviewIn,
    PatchPlanTaskIn,
    PlanningPreferencesIn,
    PreviewRequestIn,
)
from .planning_rules import (
    DEFAULT_BOUNDARY_HOUR as _DEFAULT_BOUNDARY_HOUR,
    DEFAULT_TZ as _DEFAULT_TZ,
    HREF_RE as _HREF_RE,
    boundary_hour_of as _boundary_hour,
    day_name_zh as _day_name_zh,
    day_role_and_budget,
    deterministic_plan,
    difficulty_hint,
    due_at_for_day as _due_at_for_day,
    iso_local_wall as _iso_local_wall,
    iso_utc as _iso_utc,
    js_weekday,
    load_state_for,
    loads_dict as _loads_dict,
    loads_list as _loads_list,
    pref_lists as _pref_lists,
    study_today,
    tz_info as _tz_info,
    utc_now as _utc_now,
)
from .task import (
    USER_ID,
    _enqueue_daily_task,
    estimate_task_minutes_from_payload,
    expire_overdue_tasks,
    get_active_goal,
    href_for,
)

logger = logging.getLogger(__name__)

MAX_RANGE_DAYS = 180
PREVIEW_TTL_HOURS = 4
LLM_PREVIEW_TIMEOUT_SECONDS = 10.0
_TIER_DEFAULT_MINUTES = {"gentle": 30, "normal": 60, "strict": 90}


def _planning_cloud_sync_enabled() -> bool:
    """扩展表（planning_preferences / planning_reminders）默认 opt-in，避免老云端白名单返回 422。"""
    return os.environ.get("ZHISHI_PLANNING_CLOUD_SYNC", "").strip().lower() in {"1", "true", "yes"}


def _enqueue_planning_row(db: Session, table_name: str, record_id: str, row: Any) -> None:
    if not _planning_cloud_sync_enabled():
        return
    try:
        from .sync import _row_payload, sync_service

        sync_service.enqueue(db, table_name, record_id, "upsert", _row_payload(row))
    except Exception:  # noqa: BLE001 - 同步入队失败不影响本地闭环
        logger.debug("enqueue %s 失败 id=%s", table_name, record_id, exc_info=True)


def _assert_no_duplicate_on_date(db: Session, task: DailyTask, target_date: date, message: str) -> None:
    collision = (
        db.query(DailyTask.id)
        .filter(
            DailyTask.user_id == USER_ID,
            DailyTask.for_date == target_date,
            DailyTask.fingerprint == task.fingerprint,
            DailyTask.id != task.id,
        )
        .first()
    )
    if collision is not None:
        raise AppError(message, status_code=409, code="TASK_DUPLICATE_ON_DATE")


def _safe_href(raw: Optional[str], kind: str, payload: dict[str, Any], task_id: str) -> Optional[str]:
    candidate = raw or href_for(kind, payload, task_id=task_id)
    if isinstance(candidate, str) and _HREF_RE.match(candidate):
        return candidate
    fallback = href_for(kind, payload, task_id=task_id)
    return fallback if _HREF_RE.match(fallback) else None


def _request_hash(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _expire_with_prefs(db: Session, prefs: PlanningPreferences) -> tuple[str, int, date]:
    tz_name = prefs.timezone or _DEFAULT_TZ
    boundary = _boundary_hour(prefs)
    today = study_today(tz_name, boundary)
    expire_overdue_tasks(db, today=today, tz=_tz_info(tz_name))
    return tz_name, boundary, today


def _push_tasks_best_effort() -> None:
    """后台非阻塞把排期变更的基本字段推给云端（失败静默，绝不影响本地闭环）。"""
    from ..core.database import SessionLocal, current_user_key

    account_key = current_user_key()

    def _run() -> None:
        if current_user_key() != account_key:
            return
        db = SessionLocal()
        try:
            from .cloud_import import push_tasks
            from .sync import _access_token

            token = _access_token(db)
            if not token:
                return
            push_tasks(db, token)
        except Exception:  # noqa: BLE001
            logger.debug("排期变更后异步推云端失败（忽略）", exc_info=True)
        finally:
            db.close()

    try:
        threading.Thread(target=_run, daemon=True, name="planning-cloud-push").start()
    except Exception:  # noqa: BLE001
        pass


# ── 偏好与容量 ────────────────────────────────────────────────────


def get_or_create_preferences(db: Session) -> PlanningPreferences:
    row = db.query(PlanningPreferences).filter(PlanningPreferences.user_id == USER_ID).first()
    if row is not None:
        return row
    profile = db.query(UserProfile).filter(UserProfile.user_id == USER_ID).first()
    daily_minutes = 60
    if profile is not None:
        limit_min = getattr(profile, "task_max_study_minutes", None)
        if isinstance(limit_min, int) and limit_min > 0:
            daily_minutes = max(15, min(720, limit_min))
        else:
            tier = (getattr(profile, "study_tier", None) or "normal").strip().lower()
            daily_minutes = _TIER_DEFAULT_MINUTES.get(tier, 60)
    row = PlanningPreferences(
        user_id=USER_ID,
        version=1,
        daily_minutes=daily_minutes,
        weekend_enabled=True,
        weekend_daily_minutes=max(daily_minutes, 90) if daily_minutes > 0 else 0,
        catchup_weekdays_json="[6]",
        rest_weekdays_json="[0]",
        blocked_dates_json="[]",
        timezone=_DEFAULT_TZ,
        day_boundary_hour=_DEFAULT_BOUNDARY_HOUR,
        updated_at=_utc_now(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def preferences_out(prefs: PlanningPreferences, *, include_version: bool = True) -> dict[str, Any]:
    catchup, rest, blocked = _pref_lists(prefs)
    data: dict[str, Any] = {
        "daily_minutes": int(prefs.daily_minutes),
        "weekend_enabled": bool(prefs.weekend_enabled),
        "weekend_daily_minutes": int(prefs.weekend_daily_minutes),
        "catchup_weekdays": sorted(catchup),
        "rest_weekdays": sorted(rest),
        "blocked_dates": sorted(blocked),
        "timezone": prefs.timezone or _DEFAULT_TZ,
    }
    if include_version:
        data["version"] = int(prefs.version)
    return data


def update_preferences(db: Session, body: PlanningPreferencesIn) -> dict[str, Any]:
    prefs = get_or_create_preferences(db)
    if int(body.expected_version) != int(prefs.version):
        raise AppError("学习安排刚有变化，请刷新后再保存偏好", status_code=409, code="PLAN_VERSION_CONFLICT")
    rest = set(body.rest_weekdays)
    catchup = set(body.catchup_weekdays) - rest
    blocked = sorted({d.isoformat() for d in body.blocked_dates})
    prefs.daily_minutes = int(body.daily_minutes)
    prefs.weekend_enabled = bool(body.weekend_enabled)
    prefs.weekend_daily_minutes = int(body.weekend_daily_minutes)
    prefs.catchup_weekdays_json = json.dumps(sorted(catchup))
    prefs.rest_weekdays_json = json.dumps(sorted(rest))
    prefs.blocked_dates_json = json.dumps(blocked)
    if body.timezone and body.timezone.strip():
        prefs.timezone = body.timezone.strip()
    prefs.version = int(prefs.version) + 1
    prefs.updated_at = _utc_now()
    db.commit()
    db.refresh(prefs)
    _enqueue_planning_row(db, "planning_preferences", str(prefs.user_id), prefs)
    return preferences_out(prefs, include_version=True)


def task_estimated_minutes(row: DailyTask) -> int:
    stored = row.estimated_minutes
    if isinstance(stored, int) and stored > 0:
        return stored
    return estimate_task_minutes_from_payload(row.kind, _loads_dict(row.payload_json))


def _task_tags(row: DailyTask) -> list[str]:
    return [str(x) for x in _loads_list(row.defer_reason_tags_json) if str(x).strip()]


def _task_visual_state(row: DailyTask, today: date) -> str:
    if row.status == "completed":
        return "completed"
    if row.for_date < today:
        return "overdue"
    return row.status or "pending"


def _is_overdue_unlocked(row: DailyTask, today: date) -> bool:
    return (
        row.for_date < today
        and row.status in ("pending", "expired", "overdue")
        and not bool(row.locked)
    )


def planning_task_out(row: DailyTask, today: date, tz_name: str) -> dict[str, Any]:
    payload = _loads_dict(row.payload_json)
    return {
        "id": row.id,
        "goal_id": row.goal_id,
        "stage_id": row.stage_id,
        "task_date": row.for_date.isoformat(),
        "original_date": row.original_date.isoformat() if row.original_date else None,
        "due_at": _iso_local_wall(row.due_at, tz_name),
        "title": row.title,
        "kind": row.kind,
        "status": row.status,
        "estimated_minutes": task_estimated_minutes(row),
        "completed_at": _iso_utc(row.completed_at),
        "locked": bool(row.locked),
        "visual_state": _task_visual_state(row, today),
        "adjustment_source": row.adjustment_source or "none",
        "defer_reason": row.defer_reason,
        "defer_reason_tags": _task_tags(row),
        "href": _safe_href(row.href, row.kind, payload, row.id),
    }


# ── 日历查询与空窗扫描 ────────────────────────────────────────────


def _compute_pace(
    today: date,
    goal: Optional[Goal],
    pending_minutes: int,
    prefs: PlanningPreferences,
) -> dict[str, Any]:
    if not goal or not goal.valid_until or goal.valid_until < today:
        return {"has_warning": False}
    days_remaining = (goal.valid_until - today).days + 1
    span = min(days_remaining, 180)
    budgets = [day_role_and_budget(today + timedelta(days=offset), prefs)[1] for offset in range(span)]
    available_minutes = sum(budgets)
    study_days = sum(1 for b in budgets if b > 0)
    required_daily = int(round(pending_minutes / max(1, study_days))) if pending_minutes > 0 else 0
    has_warning = pending_minutes > available_minutes and pending_minutes > 0
    if has_warning:
        summary = f"距目标还有 {days_remaining} 天，当前待办约需 {pending_minutes} 分钟（日均约 {required_daily} 分钟），高于当前可用预算。"
    elif pending_minutes > 0:
        summary = f"距目标还有 {days_remaining} 天，节奏在预算内（有效学习日日均约 {required_daily} 分钟）。"
    else:
        summary = f"距目标还有 {days_remaining} 天，当前排期轻松。"
    return {
        "has_warning": has_warning,
        "days_remaining": days_remaining,
        "required_daily_minutes": required_daily,
        "summary": summary,
    }


def _validate_date_range(from_date: date, to_date: date) -> None:
    if from_date > to_date:
        raise AppError("开始日期不能晚于结束日期", status_code=400, code="INVALID_DATE_RANGE")
    if (to_date - from_date).days >= MAX_RANGE_DAYS:
        raise AppError(f"查询跨度不能超过 {MAX_RANGE_DAYS} 天", status_code=400, code="INVALID_DATE_RANGE")


def get_plan(db: Session, from_date: date, to_date: date) -> dict[str, Any]:
    _validate_date_range(from_date, to_date)
    prefs = get_or_create_preferences(db)
    tz_name, boundary, today = _expire_with_prefs(db, prefs)
    goal = get_active_goal(db)

    all_rows = (
        db.query(DailyTask)
        .filter(DailyTask.user_id == USER_ID)
        .order_by(DailyTask.for_date.asc(), DailyTask.created_at.asc())
        .all()
    )
    by_date: dict[date, list[DailyTask]] = {}
    traces_by_date: dict[date, list[dict[str, Any]]] = {}
    overdue_count = 0
    pending_minutes_in_window = 0
    pace_end = goal.valid_until if (goal and goal.valid_until and goal.valid_until >= today) else (today + timedelta(days=14))

    for row in all_rows:
        by_date.setdefault(row.for_date, []).append(row)
        if _is_overdue_unlocked(row, today):
            overdue_count += 1
        if row.status != "completed" and row.for_date <= pace_end:
            pending_minutes_in_window += task_estimated_minutes(row)
        if row.original_date is not None and row.original_date != row.for_date:
            traces_by_date.setdefault(row.original_date, []).append(
                {
                    "task_id": row.id,
                    "title": row.title,
                    "original_date": row.original_date.isoformat(),
                    "moved_to_date": row.for_date.isoformat(),
                    "defer_reason": row.defer_reason,
                    "defer_reason_tags": _task_tags(row),
                    "adjustment_source": row.adjustment_source or "ai_reschedule",
                }
            )

    days: list[dict[str, Any]] = []
    cur = from_date
    while cur <= to_date:
        role, budget = day_role_and_budget(cur, prefs)
        rows = by_date.get(cur, [])
        planned = sum(task_estimated_minutes(r) for r in rows)
        completed = sum(task_estimated_minutes(r) for r in rows if r.status == "completed")
        days.append(
            {
                "date": cur.isoformat(),
                "data_state": "no_goal" if goal is None else "ok",
                "day_role": role,
                "budget_minutes": budget,
                "planned_minutes": planned,
                "completed_minutes": completed,
                "load_state": load_state_for(planned, budget),
                "tasks": [planning_task_out(r, today, tz_name) for r in rows],
                "deferred_out_traces": traces_by_date.get(cur, []),
            }
        )
        cur += timedelta(days=1)

    goal_data = (
        {
            "id": goal.id,
            "text": goal.text,
            "valid_until": goal.valid_until.isoformat() if goal.valid_until else None,
            "status": goal.status,
        }
        if goal is not None
        else None
    )
    return {
        "version": int(prefs.version),
        "today": today.isoformat(),
        "timezone": tz_name,
        "day_boundary_hour": boundary,
        "generated_at": _iso_utc(_utc_now()),
        "goal": goal_data,
        "stages": [],
        "preferences": preferences_out(prefs, include_version=False),
        "pace": _compute_pace(today, goal, pending_minutes_in_window, prefs),
        "overdue_task_count": overdue_count,
        "days": days,
    }


def empty_future_study_days(db: Session, days_ahead: int = 7) -> list[dict[str, Any]]:
    """逐天扫描 ``(today, today + days_ahead]`` 中既无任务、也无主动移出留痕的可用学习日。"""
    if get_active_goal(db) is None:
        return []
    prefs = get_or_create_preferences(db)
    today = study_today(prefs.timezone or _DEFAULT_TZ, _boundary_hour(prefs))
    end = today + timedelta(days=days_ahead)

    rows = db.query(DailyTask).filter(DailyTask.user_id == USER_ID).all()
    occupied_dates: set[date] = set()
    for r in rows:
        if today < r.for_date <= end:
            occupied_dates.add(r.for_date)
        if r.original_date is not None and r.original_date != r.for_date and today < r.original_date <= end:
            occupied_dates.add(r.original_date)

    slots: list[dict[str, Any]] = []
    for offset in range(1, days_ahead + 1):
        d = today + timedelta(days=offset)
        role, budget = day_role_and_budget(d, prefs)
        if role in ("rest", "blocked") or budget <= 0 or d in occupied_dates:
            continue
        slots.append({"date": d.isoformat(), "day_role": role, "budget_minutes": budget})
    return slots


def future_window_empty(db: Session, days_ahead: int = 7) -> bool:
    """兼容旧调用：存在至少一个待补齐的空白未来学习日时返回 True。"""
    return bool(empty_future_study_days(db, days_ahead=days_ahead))


# ── 单任务锁定与手动改期 ──────────────────────────────────────────


def patch_task(db: Session, task_id: str, body: PatchPlanTaskIn) -> dict[str, Any]:
    prefs = get_or_create_preferences(db)
    if int(body.expected_version) != int(prefs.version):
        raise AppError("学习安排刚有变化，请刷新后再试", status_code=409, code="PLAN_VERSION_CONFLICT")
    row = db.query(DailyTask).filter(DailyTask.user_id == USER_ID, DailyTask.id == task_id).first()
    if row is None:
        raise AppError("找不到这项任务", status_code=404, code="TASK_NOT_FOUND")
    tz_name = prefs.timezone or _DEFAULT_TZ
    boundary = _boundary_hour(prefs)
    today = study_today(tz_name, boundary)
    changed = False

    if body.task_date is not None and body.task_date != row.for_date:
        if row.status == "completed":
            raise AppError("已完成的任务不能改期", status_code=409, code="TASK_ALREADY_COMPLETED")
        _assert_no_duplicate_on_date(
            db,
            row,
            body.task_date,
            f"{body.task_date.isoformat()} 已有完全相同的学习任务，无法重复放置",
        )
        if row.original_date is None:
            row.original_date = row.for_date
        row.for_date = body.task_date
        row.status = "pending"
        row.expired_at = None
        row.due_at = _due_at_for_day(body.task_date, boundary)
        row.adjustment_source = "manual"
        changed = True

    if body.locked is not None and bool(row.locked) != bool(body.locked):
        row.locked = bool(body.locked)
        changed = True

    if changed:
        now = _utc_now()
        row.updated_at = now
        prefs.version = int(prefs.version) + 1
        prefs.updated_at = now
        _invalidate_resolved_reminders(db, today)
        db.commit()
        db.refresh(row)
        db.refresh(prefs)
        _enqueue_daily_task(db, row)
        _enqueue_planning_row(db, "planning_preferences", str(prefs.user_id), prefs)
        _push_tasks_best_effort()

    out = planning_task_out(row, today, tz_name)
    out["version"] = int(prefs.version)
    return out


# ── 幂等键 ────────────────────────────────────────────────────────


def _check_idempotency(
    db: Session, endpoint: str, key: Optional[str], payload_hash: str
) -> Optional[dict[str, Any]]:
    if not key:
        return None
    row = (
        db.query(PlanningIdempotencyKey)
        .filter(
            PlanningIdempotencyKey.user_id == USER_ID,
            PlanningIdempotencyKey.endpoint == endpoint,
            PlanningIdempotencyKey.idempotency_key == key,
        )
        .first()
    )
    if row is None:
        return None
    if row.request_hash != payload_hash:
        raise AppError("同一幂等键不能用于不同的请求参数", status_code=409, code="IDEMPOTENCY_CONFLICT")
    data = _loads_dict(row.response_json)
    if endpoint.endswith("/confirm"):
        data["idempotent_replay"] = True
    return data


def _save_idempotency(
    db: Session, endpoint: str, key: Optional[str], payload_hash: str, response: dict[str, Any]
) -> None:
    if not key:
        return
    db.add(
        PlanningIdempotencyKey(
            user_id=USER_ID,
            endpoint=endpoint,
            idempotency_key=key,
            request_hash=payload_hash,
            response_json=json.dumps(response, ensure_ascii=False),
        )
    )


# ── AI 顺延规划与硬约束校验 ──────────────────────────────────────


def _extract_json_object(text: str) -> Optional[dict[str, Any]]:
    raw = (text or "").strip()
    if not raw:
        return None
    fenced = re.search(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", raw)
    if fenced:
        raw = fenced.group(1)
    else:
        start = raw.find("{")
        end = raw.rfind("}")
        if start < 0 or end <= start:
            return None
        raw = raw[start : end + 1]
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        return None


def _invoke_llm_json(
    system_prompt: str, user_prompt: str, *, timeout_seconds: float = LLM_PREVIEW_TIMEOUT_SECONDS
) -> Optional[dict[str, Any]]:
    """调用云端网关 LLM 生成结构化 JSON；未登录 / 断网 / 超时一律返回 None 触发兜底。"""
    from ..core.llm import create_agent, visible_assistant_delta

    async def _call() -> str:
        agent = create_agent(system_prompt=system_prompt, max_tokens=1600)
        chunks: list[str] = []
        async for chunk in agent.apredict(user_prompt):
            content, _ = visible_assistant_delta(chunk)
            if content:
                chunks.append(content)
        return "".join(chunks)

    pool = ThreadPoolExecutor(max_workers=1)
    try:
        raw_text = pool.submit(lambda: asyncio.run(_call())).result(timeout=timeout_seconds)
    except (FuturesTimeoutError, Exception) as exc:  # noqa: BLE001
        logger.info("AI 顺延预览不可用或超时，回退确定性排程：%s", exc)
        pool.shutdown(wait=False, cancel_futures=True)
        return None
    pool.shutdown(wait=False)
    return _extract_json_object(raw_text)


def _try_llm_reschedule_plan(
    eligible: list[DailyTask],
    today: date,
    scan_end: date,
    prefs: PlanningPreferences,
    day_planned: dict[date, int],
    day_fps: dict[date, set[str]],
) -> Optional[tuple[list[dict[str, Any]], str, str]]:
    if not eligible:
        return None
    slot_map: dict[str, tuple[date, str, int]] = {}
    slots_payload: list[dict[str, Any]] = []
    cur = today
    while cur <= scan_end:
        role, budget = day_role_and_budget(cur, prefs)
        if role not in ("rest", "blocked") and budget > 0:
            iso = cur.isoformat()
            used = day_planned.get(cur, 0)
            slot_map[iso] = (cur, role, budget)
            slots_payload.append(
                {
                    "date": iso,
                    "weekday": _day_name_zh(cur),
                    "role": role,
                    "budget_minutes": budget,
                    "planned_minutes": used,
                    "remaining_minutes": max(0, budget - used),
                    "blocked_task_ids": [r.id for r in eligible if r.fingerprint in day_fps.get(cur, set())],
                }
            )
        cur += timedelta(days=1)
    if not slots_payload:
        return None

    tasks_payload = [
        {
            "task_id": r.id,
            "title": r.title,
            "kind": r.kind,
            "from_date": r.for_date.isoformat(),
            "estimated_minutes": task_estimated_minutes(r),
            "difficulty": difficulty_hint(r, today, task_estimated_minutes(r)),
        }
        for r in eligible
    ]
    system_prompt = (
        "你是竹渐学习日程规划助手。你只能输出合法 JSON，不要输出任何额外说明。\n"
        "严格硬约束：\n"
        "1. 每个任务必须恰好分配一次到候选日期列表中的某个 date；\n"
        "2. 不能分配到任务自己的 blocked_task_ids 对应日期；\n"
        "3. 优先把高难度/学习验收任务放在剩余容量充足或 catchup 缓冲日；错题刷题尽量 3 天内复测；\n"
        "4. 为每条调整写出清晰温和的中文理由（明确说明任务难度/时长/容量取舍）。\n"
        '输出格式：{"summary":"一句话总览","strategy_rationale":"整体策略说明",'
        '"assignments":[{"task_id":"...","to_date":"YYYY-MM-DD","reason_tags":["标签1","标签2"],"reason":"单项理由"}]}'
    )
    parsed = _invoke_llm_json(
        system_prompt,
        json.dumps({"today": today.isoformat(), "tasks": tasks_payload, "candidate_days": slots_payload}, ensure_ascii=False),
    )
    if not parsed:
        return None

    raw_assignments = parsed.get("assignments")
    summary = str(parsed.get("summary") or "").strip()
    strategy = str(parsed.get("strategy_rationale") or "").strip()
    if not isinstance(raw_assignments, list) or not summary or not strategy:
        return None

    by_id = {r.id: r for r in eligible}
    seen_ids: set[str] = set()
    sim_planned = dict(day_planned)
    sim_fps: dict[date, set[str]] = {d: set(s) for d, s in day_fps.items()}
    validated_changes: list[dict[str, Any]] = []

    for item in raw_assignments:
        if not isinstance(item, dict):
            return None
        tid = str(item.get("task_id") or "").strip()
        to_iso = str(item.get("to_date") or "").strip()[:10]
        reason = str(item.get("reason") or "").strip()
        if tid not in by_id or tid in seen_ids or to_iso not in slot_map or not reason:
            return None
        row = by_id[tid]
        target_date, role, budget = slot_map[to_iso]
        if row.fingerprint in sim_fps.get(target_date, set()):
            return None
        est = task_estimated_minutes(row)
        before = sim_planned.get(target_date, 0)
        after = before + est
        sim_planned[target_date] = after
        sim_fps.setdefault(target_date, set()).add(row.fingerprint)
        raw_tags = item.get("reason_tags") if isinstance(item.get("reason_tags"), list) else []
        tags = [str(t).strip()[:16] for t in raw_tags if str(t).strip()][:3] or [
            "AI 规划",
            "弹性缓冲日" if role == "catchup" else "容量均衡",
        ]
        validated_changes.append(
            {
                "task_id": row.id,
                "title": row.title,
                "from_date": row.for_date.isoformat(),
                "to_date": to_iso,
                "estimated_minutes": est,
                "reason_code": "ai_reschedule",
                "reason_tags": tags,
                "reason": reason[:300],
                "load_before": before,
                "load_after": after,
                "budget_minutes": budget,
            }
        )
        seen_ids.add(tid)

    if len(seen_ids) != len(by_id):
        return None
    return validated_changes, summary[:300], strategy[:500]


def _preview_out(row: PlanningPreview) -> dict[str, Any]:
    return {
        "id": row.id,
        "status": row.status,
        "base_version": int(row.base_version),
        "created_at": _iso_utc(row.created_at),
        "expires_at": _iso_utc(row.expires_at),
        "affected_dates": [str(x) for x in _loads_list(row.affected_dates_json)],
        "summary": row.summary or "",
        "strategy_rationale": row.strategy_rationale or "",
        "changes": _loads_list(row.changes_json),
        "unresolved": _loads_list(row.unresolved_json),
    }


def create_preview(
    db: Session,
    body: PreviewRequestIn,
    *,
    idempotency_key: Optional[str] = None,
) -> dict[str, Any]:
    _validate_date_range(body.from_date, body.to_date)

    endpoint = "POST /api/v1/planning/preview"
    req_hash = _request_hash(
        {
            "mode": body.mode,
            "from": body.from_date.isoformat(),
            "to": body.to_date.isoformat(),
            "task_ids": sorted(body.task_ids) if body.task_ids is not None else None,
            "expected_version": int(body.expected_version),
        }
    )
    replayed = _check_idempotency(db, endpoint, idempotency_key, req_hash)
    if replayed is not None:
        return replayed

    prefs = get_or_create_preferences(db)
    _, _, today = _expire_with_prefs(db, prefs)
    if int(body.expected_version) != int(prefs.version):
        raise AppError("学习安排刚有变化，请刷新后再试", status_code=409, code="PLAN_VERSION_CONFLICT")

    scan_end = max(body.to_date, today + timedelta(days=14))
    all_rows = db.query(DailyTask).filter(DailyTask.user_id == USER_ID).all()
    eligible: list[DailyTask] = []
    unresolved_pre: list[dict[str, Any]] = []

    if body.task_ids is not None:
        by_id = {r.id: r for r in all_rows}
        seen: set[str] = set()
        for tid in body.task_ids:
            if tid in seen:
                continue
            seen.add(tid)
            row = by_id.get(tid)
            if row is None:
                unresolved_pre.append({"task_id": tid, "reason": "任务不存在", "code": "NOT_FOUND"})
            elif row.status == "completed":
                unresolved_pre.append({"task_id": tid, "title": row.title, "reason": "已完成，无需顺延", "code": "COMPLETED"})
            else:
                eligible.append(row)
    else:
        eligible = [
            r
            for r in all_rows
            if body.from_date <= r.for_date <= body.to_date and _is_overdue_unlocked(r, today)
        ]

    moving_ids = {r.id for r in eligible}
    day_planned: dict[date, int] = {}
    day_fps: dict[date, set[str]] = {}
    for r in all_rows:
        if r.id in moving_ids:
            continue
        day_planned[r.for_date] = day_planned.get(r.for_date, 0) + task_estimated_minutes(r)
        day_fps.setdefault(r.for_date, set()).add(r.fingerprint)

    changes, unresolved_algo, summary, strategy = deterministic_plan(
        eligible, body.mode, today, scan_end, prefs, day_planned, day_fps, task_estimated_minutes
    )
    unresolved = unresolved_pre + unresolved_algo

    if body.mode == "reschedule" and eligible:
        ai_result = _try_llm_reschedule_plan(eligible, today, scan_end, prefs, day_planned, day_fps)
        if ai_result is not None:
            changes, summary, strategy = ai_result
            unresolved = unresolved_pre

    preview_id = f"prev_{uuid.uuid4().hex}"
    for i, ch in enumerate(changes):
        ch["change_id"] = f"{preview_id}-{i}"

    affected = sorted({d for ch in changes for d in (ch["from_date"], ch["to_date"])})
    now = _utc_now()
    row = PlanningPreview(
        id=preview_id,
        user_id=USER_ID,
        mode=body.mode,
        status="pending_confirmation",
        base_version=int(prefs.version),
        scope_from=body.from_date,
        scope_to=scan_end,
        summary=summary,
        strategy_rationale=strategy,
        changes_json=json.dumps(changes, ensure_ascii=False),
        unresolved_json=json.dumps(unresolved, ensure_ascii=False),
        affected_dates_json=json.dumps(affected, ensure_ascii=False),
        created_at=now,
        expires_at=now + timedelta(hours=PREVIEW_TTL_HOURS),
    )
    db.add(row)
    response = _preview_out(row)
    _save_idempotency(db, endpoint, idempotency_key, req_hash, response)
    db.commit()
    db.refresh(row)
    return response


def get_preview(db: Session, preview_id: str) -> dict[str, Any]:
    row = (
        db.query(PlanningPreview)
        .filter(PlanningPreview.user_id == USER_ID, PlanningPreview.id == preview_id)
        .first()
    )
    if row is None:
        raise AppError("找不到这份预览方案", status_code=404, code="PREVIEW_NOT_FOUND")
    if row.status == "pending_confirmation" and row.expires_at and row.expires_at <= _utc_now():
        row.status = "expired"
        db.commit()
        db.refresh(row)
    return _preview_out(row)


def confirm_preview(
    db: Session,
    preview_id: str,
    body: ConfirmPreviewIn,
    *,
    idempotency_key: Optional[str] = None,
) -> dict[str, Any]:
    endpoint = f"POST /api/v1/planning/preview/{preview_id}/confirm"
    req_hash = _request_hash(
        {
            "expected_version": int(body.expected_version),
            "selected_change_ids": sorted(body.selected_change_ids) if body.selected_change_ids is not None else None,
        }
    )
    replayed = _check_idempotency(db, endpoint, idempotency_key, req_hash)
    if replayed is not None:
        return replayed

    row = (
        db.query(PlanningPreview)
        .filter(PlanningPreview.user_id == USER_ID, PlanningPreview.id == preview_id)
        .first()
    )
    if row is None:
        raise AppError("找不到这份预览方案", status_code=404, code="PREVIEW_NOT_FOUND")
    if row.status == "applied":
        receipt = _loads_dict(row.applied_receipt_json)
        if receipt:
            receipt["idempotent_replay"] = True
            return receipt
        raise AppError("这份方案已经应用过了", status_code=409, code="PREVIEW_ALREADY_APPLIED")
    now = _utc_now()
    if row.status == "expired" or (row.expires_at is not None and row.expires_at <= now):
        row.status = "expired"
        db.commit()
        raise AppError("上一份预览方案已过期，请重新生成", status_code=410, code="PREVIEW_EXPIRED")
    if row.status != "pending_confirmation":
        raise AppError(f"当前方案状态为 {row.status}，无法确认", status_code=409, code="PREVIEW_NOT_CONFIRMABLE")

    prefs = get_or_create_preferences(db)
    if int(body.expected_version) != int(prefs.version) or int(row.base_version) != int(prefs.version):
        raise AppError("学习安排刚有变化，请重新生成方案", status_code=409, code="PLAN_VERSION_CONFLICT")

    change_map = {str(c.get("change_id")): c for c in _loads_list(row.changes_json) if isinstance(c, dict)}
    if body.selected_change_ids is not None:
        if len(body.selected_change_ids) == 0:
            raise AppError("请至少勾选一项要应用的调整", status_code=422, code="INVALID_PLAN_SELECTION")
        if any(cid not in change_map for cid in body.selected_change_ids):
            raise AppError("所选变更项不存在于本份预览中", status_code=422, code="INVALID_PLAN_SELECTION")
        selected = [change_map[cid] for cid in dict.fromkeys(body.selected_change_ids)]
    else:
        selected = list(change_map.values())

    boundary = _boundary_hour(prefs)
    today = study_today(prefs.timezone or _DEFAULT_TZ, boundary)
    applied_tasks: list[DailyTask] = []
    applied_changes: list[dict[str, Any]] = []
    affected: set[str] = set()
    adjustment_source = (
        "move_to_today"
        if row.mode == "move_to_today"
        else "push_one_day"
        if row.mode == "push_one_day"
        else "ai_reschedule"
    )

    try:
        for ch in selected:
            tid = str(ch.get("task_id") or "")
            to_date = date.fromisoformat(str(ch.get("to_date"))[:10])
            task = db.query(DailyTask).filter(DailyTask.user_id == USER_ID, DailyTask.id == tid).first()
            if task is None:
                raise AppError("部分任务已不存在，请重新生成方案", status_code=409, code="PLAN_VERSION_CONFLICT")
            if task.status == "completed":
                raise AppError("部分任务已完成，不能被旧方案覆盖", status_code=409, code="TASK_ALREADY_COMPLETED")
            _assert_no_duplicate_on_date(db, task, to_date, f"{to_date.isoformat()} 已存在相同任务，请重新生成方案")
            affected.add(task.for_date.isoformat())
            affected.add(to_date.isoformat())
            if task.original_date is None and task.for_date != to_date:
                task.original_date = task.for_date
            task.for_date = to_date
            task.status = "pending"
            task.expired_at = None
            task.due_at = _due_at_for_day(to_date, boundary)
            task.adjustment_source = adjustment_source
            task.defer_reason = str(ch.get("reason") or "")[:500] or None
            tags = ch.get("reason_tags") if isinstance(ch.get("reason_tags"), list) else []
            task.defer_reason_tags_json = json.dumps([str(t) for t in tags if str(t).strip()], ensure_ascii=False)
            task.updated_at = now
            db.flush()
            applied_tasks.append(task)
            applied_changes.append(ch)

        prefs.version = int(prefs.version) + 1
        prefs.updated_at = now
        row.status = "applied"
        row.resolved_at = now
        receipt: dict[str, Any] = {
            "preview_id": row.id,
            "status": "applied",
            "version": int(prefs.version),
            "applied_changes": applied_changes,
            "affected_dates": sorted(affected),
            "applied_at": _iso_utc(now),
            "idempotent_replay": False,
        }
        row.applied_receipt_json = json.dumps(receipt, ensure_ascii=False)
        _invalidate_resolved_reminders(db, today)
        _save_idempotency(db, endpoint, idempotency_key, req_hash, receipt)
        db.commit()
    except AppError:
        db.rollback()
        raise

    for task in applied_tasks:
        _enqueue_daily_task(db, task)
    _enqueue_planning_row(db, "planning_preferences", str(prefs.user_id), prefs)
    _push_tasks_best_effort()
    return receipt


def reject_preview(db: Session, preview_id: str) -> dict[str, Any]:
    row = (
        db.query(PlanningPreview)
        .filter(PlanningPreview.user_id == USER_ID, PlanningPreview.id == preview_id)
        .first()
    )
    if row is None:
        raise AppError("找不到这份预览方案", status_code=404, code="PREVIEW_NOT_FOUND")
    now = _utc_now()
    if row.status == "pending_confirmation":
        row.status = "rejected"
        row.resolved_at = now
        db.commit()
        db.refresh(row)
    return {
        "preview_id": row.id,
        "status": "rejected",
        "resolved_at": _iso_utc(row.resolved_at or now),
    }


# ── 主动提醒队列（仅逾期未完成任务 + 真游标分页）─────────────────


def _overdue_unlocked_rows(db: Session, today: date) -> list[DailyTask]:
    return [
        r
        for r in db.query(DailyTask)
        .filter(DailyTask.user_id == USER_ID, DailyTask.for_date < today)
        .order_by(DailyTask.for_date.asc(), DailyTask.created_at.asc())
        .all()
        if _is_overdue_unlocked(r, today)
    ]


def _invalidate_resolved_reminders(db: Session, today: date) -> None:
    overdue_ids = [r.id for r in _overdue_unlocked_rows(db, today)]
    rem = (
        db.query(PlanningReminder)
        .filter(PlanningReminder.user_id == USER_ID, PlanningReminder.dedupe_key == f"overdue_rollover:{today.isoformat()}")
        .first()
    )
    if rem is None:
        return
    if not overdue_ids:
        rem.state = "invalidated"
        rem.task_ids_json = "[]"
    else:
        rem.task_ids_json = json.dumps(overdue_ids)
    rem.updated_at = _utc_now()
    _enqueue_planning_row(db, "planning_reminders", rem.id, rem)


def _encode_cursor(offset: int) -> str:
    return base64.urlsafe_b64encode(f"o:{offset}".encode("ascii")).decode("ascii")


def _decode_cursor(cursor: Optional[str]) -> int:
    if not cursor:
        return 0
    try:
        raw = base64.urlsafe_b64decode(cursor.encode("ascii")).decode("ascii")
        if not raw.startswith("o:"):
            raise ValueError("bad prefix")
        value = int(raw[2:])
        if value < 0:
            raise ValueError("negative")
        return value
    except Exception as exc:
        raise AppError("无效的提醒分页游标", status_code=400, code="INVALID_CURSOR") from exc


def get_reminders(db: Session, *, cursor: Optional[str] = None, limit: int = 20) -> dict[str, Any]:
    offset = _decode_cursor(cursor)
    prefs = get_or_create_preferences(db)
    tz_name, boundary, today = _expire_with_prefs(db, prefs)
    now_utc = _utc_now()

    overdue_rows = _overdue_unlocked_rows(db, today)
    dedupe_key = f"overdue_rollover:{today.isoformat()}"
    rem = (
        db.query(PlanningReminder)
        .filter(PlanningReminder.user_id == USER_ID, PlanningReminder.dedupe_key == dedupe_key)
        .first()
    )

    if not overdue_rows:
        if rem is not None and rem.state != "invalidated":
            rem.state = "invalidated"
            rem.task_ids_json = "[]"
            rem.updated_at = now_utc
            db.commit()
            _enqueue_planning_row(db, "planning_reminders", rem.id, rem)
    else:
        task_ids = [r.id for r in overdue_rows]
        zone = _tz_info(tz_name)
        due_local = datetime.combine(today, time(hour=boundary)).replace(tzinfo=zone).astimezone(timezone.utc).replace(tzinfo=None)
        expires_local = datetime.combine(today + timedelta(days=1), time(hour=boundary)).replace(tzinfo=zone).astimezone(timezone.utc).replace(tzinfo=None)
        title = f"还有 {len(task_ids)} 项逾期任务可重新安排"
        message = f"检测到 {len(task_ids)} 项未完成的逾期任务，已为你准备 AI 智能顺延建议。"
        if rem is None:
            rem = PlanningReminder(
                id=f"rem_{uuid.uuid4().hex}",
                user_id=USER_ID,
                dedupe_key=dedupe_key,
                kind="overdue_rollover",
                due_at=due_local,
                expires_at=expires_local,
                task_ids_json=json.dumps(task_ids),
                title=title,
                message=message,
                state="pending",
                updated_at=now_utc,
            )
            db.add(rem)
            db.commit()
            db.refresh(rem)
            _enqueue_planning_row(db, "planning_reminders", rem.id, rem)
        else:
            changed = False
            if _loads_list(rem.task_ids_json) != task_ids:
                rem.task_ids_json = json.dumps(task_ids)
                rem.title = title
                rem.message = message
                changed = True
            if rem.state == "invalidated":
                rem.state = "pending"
                changed = True
            if changed:
                rem.updated_at = now_utc
                db.commit()
                db.refresh(rem)
                _enqueue_planning_row(db, "planning_reminders", rem.id, rem)

    all_active = [
        r
        for r in db.query(PlanningReminder)
        .filter(PlanningReminder.user_id == USER_ID)
        .order_by(PlanningReminder.due_at.asc(), PlanningReminder.id.asc())
        .all()
        if (
            (r.state in ("pending", "shown") or (r.state == "snoozed" and r.snoozed_until is not None and r.snoozed_until <= now_utc))
            and (r.expires_at is None or r.expires_at > now_utc)
            and _loads_list(r.task_ids_json)
        )
    ]
    page = all_active[offset : offset + max(1, limit)]
    next_cursor = _encode_cursor(offset + len(page)) if offset + len(page) < len(all_active) else None

    return {
        "items": [
            {
                "id": r.id,
                "kind": r.kind,
                "dedupe_key": r.dedupe_key,
                "due_at": _iso_utc(r.due_at),
                "preview_id": r.preview_id,
                "task_ids": [str(x) for x in _loads_list(r.task_ids_json)],
                "title": r.title,
                "message": r.message,
                "expires_at": _iso_utc(r.expires_at),
            }
            for r in page
        ],
        "next_cursor": next_cursor,
        "server_now": _iso_utc(now_utc),
    }


def ack_reminder(db: Session, reminder_id: str, body: AckReminderIn) -> dict[str, Any]:
    rem = (
        db.query(PlanningReminder)
        .filter(PlanningReminder.user_id == USER_ID, PlanningReminder.id == reminder_id)
        .first()
    )
    if rem is None:
        raise AppError("找不到这条提醒", status_code=404, code="REMINDER_NOT_FOUND")
    if rem.state == "invalidated":
        return {"id": rem.id, "state": rem.state}
    if rem.state == "dismissed" and body.action in ("shown", "snoozed"):
        return {"id": rem.id, "state": rem.state}
    rem.state = body.action
    if body.action == "snoozed" and body.snoozed_until is not None:
        sn = body.snoozed_until
        rem.snoozed_until = sn.astimezone(timezone.utc).replace(tzinfo=None) if sn.tzinfo else sn
    else:
        rem.snoozed_until = None
    rem.updated_at = _utc_now()
    db.commit()
    db.refresh(rem)
    _enqueue_planning_row(db, "planning_reminders", rem.id, rem)
    return {"id": rem.id, "state": rem.state}
