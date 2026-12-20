"""多日未来排程生成器：复用现有 task_agent + 候选池，断网/LLM 失败回退确定性规则铺排。

- 仅填充 ``(today, today + days_ahead]`` 中预算 > 0、非休息/不可排、且目前无任务的日期；
- 后台单飞线程异步触发，绝不阻塞 ``GET /api/v1/planning/plan`` 或目标保存接口；
- 严格遵循每日分钟预算与 ``(user_id, for_date, fingerprint)`` 唯一约束，不改动已完成或已有任务。
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from datetime import date, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from ..core.database import SessionLocal, current_user_key
from ..models.goal import DailyTask
from .planning import (
    _DEFAULT_BOUNDARY_HOUR,
    _DEFAULT_TZ,
    _push_tasks_best_effort,
    day_role_and_budget,
    future_window_empty,
    get_or_create_preferences,
    study_today,
    task_estimated_minutes,
)
from .task import (
    USER_ID,
    _add_task,
    apply_candidate_quantity,
    collect_task_candidates,
    estimate_task_minutes_from_payload,
    get_active_goal,
    task_agent_context,
)

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_running = False
_last_attempt_at: dict[str, float] = {}
_COOLDOWN_SECONDS = 30.0


def _empty_future_slots(db: Session, days_ahead: int = 7) -> list[dict[str, Any]]:
    prefs = get_or_create_preferences(db)
    today = study_today(prefs.timezone or _DEFAULT_TZ, int(prefs.day_boundary_hour or _DEFAULT_BOUNDARY_HOUR))
    end = today + timedelta(days=days_ahead)
    existing_rows = (
        db.query(DailyTask)
        .filter(
            DailyTask.user_id == USER_ID,
            DailyTask.for_date > today,
            DailyTask.for_date <= end,
        )
        .all()
    )
    planned_by_day: dict[date, int] = {}
    for r in existing_rows:
        planned_by_day[r.for_date] = planned_by_day.get(r.for_date, 0) + task_estimated_minutes(r)

    slots: list[dict[str, Any]] = []
    for offset in range(1, days_ahead + 1):
        d = today + timedelta(days=offset)
        role, budget = day_role_and_budget(d, prefs)
        if role in ("rest", "blocked") or budget <= 0:
            continue
        if planned_by_day.get(d, 0) > 0:
            continue
        slots.append({"date": d.isoformat(), "day_role": role, "budget_minutes": budget})
    return slots


def fill_future_days_fallback(db: Session, *, days_ahead: int = 7) -> int:
    """确定性规则铺排（零 LLM 成本，断网/LLM 失败时保证未来日历仍有可执行计划）。"""
    goal = get_active_goal(db)
    if goal is None:
        return 0
    slots = _empty_future_slots(db, days_ahead=days_ahead)
    if not slots:
        return 0
    candidates = collect_task_candidates(db)
    if not candidates:
        return 0

    created = 0
    cursor = 0
    for slot in slots:
        target = date.fromisoformat(slot["date"])
        budget = int(slot["budget_minutes"])
        used = 0
        placed_today = 0
        attempts = 0
        while attempts < len(candidates) and used < budget and placed_today < 3:
            cand = candidates[(cursor + attempts) % len(candidates)]
            attempts += 1
            payload = apply_candidate_quantity(cand, None)
            est = estimate_task_minutes_from_payload(cand["kind"], payload)
            if placed_today > 0 and used + est > budget:
                continue
            row = _add_task(
                db,
                goal_id=cand.get("goal_id") or goal.id,
                kind=cand["kind"],
                checker=cand["checker"],
                title=str(cand.get("fallback_title") or "学习任务")[:200],
                description=str(cand.get("fallback_reason") or "按当前目标与预算自动排入。"),
                payload=payload,
                target_date=target,
                skip_limit_check=True,
                estimated_minutes=est,
            )
            if row is not None:
                used += est
                placed_today += 1
                created += 1
        cursor = (cursor + max(1, placed_today)) % len(candidates)
    return created


def _run_multiday_llm_agent(slots: list[dict[str, Any]], candidates: list[dict[str, Any]], ctx: dict[str, Any]) -> int:
    """复用现有 task_agent / create_agent 能力，让 LLM 为未来空日程安排学习任务。"""
    from tina import Tools

    from ..core.llm import create_agent, visible_assistant_delta

    slot_budgets = {s["date"]: int(s["budget_minutes"]) for s in slots}
    slot_used = {s["date"]: 0 for s in slots}
    cand_map = {c["id"]: c for c in candidates}
    assigned_pairs: set[tuple[str, str]] = set()
    created_count = 0

    def assign_future_task(for_date: str, candidate_id: str, title: str, reason: str, quantity: Optional[int] = None) -> str:
        """为指定的未来日期布置一条任务。
        Args:
            for_date: 目标日期（YYYY-MM-DD），必须来自允许的日期列表
            candidate_id: 候选人 id，必须来自候选人列表
            title: 简短具体的任务名称
            reason: 为什么安排在这一天、为何这个量
            quantity: 题量/页数/章数，可空
        """
        nonlocal created_count
        iso = (for_date or "").strip()[:10]
        if iso not in slot_budgets:
            return f"不允许排入日期 {iso}，只能使用：{'、'.join(slot_budgets.keys())}"
        cid = (candidate_id or "").strip()
        cand = cand_map.get(cid)
        if not cand:
            return f"未知 candidate_id：{cid}，只能使用：{'、'.join(cand_map.keys())}"
        if (iso, cid) in assigned_pairs:
            return f"{iso} 已经排过 {cid} 了。"
        qty = None
        if quantity is not None:
            try:
                qty = int(quantity)
            except (TypeError, ValueError):
                qty = None
        payload = apply_candidate_quantity(cand, qty)
        est = estimate_task_minutes_from_payload(cand["kind"], payload)
        if slot_used[iso] > 0 and slot_used[iso] + est > slot_budgets[iso]:
            return f"{iso} 剩余容量不足（预算 {slot_budgets[iso]}m，已排 {slot_used[iso]}m，本项约 {est}m）。"
        db = SessionLocal()
        try:
            row = _add_task(
                db,
                goal_id=cand.get("goal_id"),
                kind=cand["kind"],
                checker=cand["checker"],
                title=(title or cand["fallback_title"])[:200],
                description=(reason or cand["fallback_reason"]),
                payload=payload,
                target_date=date.fromisoformat(iso),
                skip_limit_check=True,
                estimated_minutes=est,
            )
        finally:
            db.close()
        if row is None:
            return f"{iso} 已存在相同任务。"
        assigned_pairs.add((iso, cid))
        slot_used[iso] += est
        created_count += 1
        return f"已安排 {iso}：{title}（约 {est} 分钟，当天已排 {slot_used[iso]}/{slot_budgets[iso]} 分钟）。"

    tools = Tools(name="future_plan")
    tools.register_tool(tool=assign_future_task)

    system_prompt = (
        "你是竹渐的多日学习排期 Agent。请结合学习目标、资料学情与每日分钟预算，为接下来的空闲学习日安排具体任务。\n"
        "原则：\n"
        "- 只使用 assign_future_task(for_date, candidate_id, title, reason, quantity)；\n"
        "- 禁止编造日期或 candidate_id；\n"
        "- 每日尽量贴合预算、不要超出，也不要每天都塞同一种枯燥任务；\n"
        "- 优先在前期补齐关键缺口（未出题/未读懂/错题），弹性缓冲日（catchup）可安排复习巩固。\n"
        f"当前目标：{ctx.get('goal_text') or '无'}\n"
        f"目标截止：{ctx.get('valid_until') or '未设'}\n"
        f"可排日期及预算：{json.dumps(slots, ensure_ascii=False)}\n"
        f"候选任务池：{json.dumps([{k: c.get(k) for k in ('id', 'kind', 'unit', 'default_quantity', 'max_quantity', 'gap', 'fallback_title')} for c in candidates], ensure_ascii=False)}"
    )

    async def _run() -> None:
        agent = create_agent(system_prompt=system_prompt, tools=tools, max_tool_loop=18)
        async for chunk in agent.apredict("请为以上空闲日期生成合理的多日学习计划，排完就停。"):
            visible_assistant_delta(chunk)

    asyncio.run(_run())
    return created_count


def generate_future_plan_sync(db: Session, *, days_ahead: int = 7, use_llm: bool = True) -> int:
    """同步生成未来排程（优先 LLM，失败/零产出自动回退确定性规则铺排）。"""
    goal = get_active_goal(db)
    if goal is None:
        return 0
    slots = _empty_future_slots(db, days_ahead=days_ahead)
    if not slots:
        return 0
    candidates = collect_task_candidates(db)
    if not candidates:
        return 0

    created = 0
    if use_llm:
        try:
            ctx = task_agent_context(db, is_refill=False)
            created = _run_multiday_llm_agent(slots, candidates, ctx)
        except Exception as exc:  # noqa: BLE001
            logger.info("多日任务 Agent 不可用或失败，回退规则铺排：%s", exc)
            created = 0

    if created == 0:
        created = fill_future_days_fallback(db, days_ahead=days_ahead)
    return created


def trigger_future_plan_async(*, days_ahead: int = 7, force: bool = False) -> bool:
    """后台单飞触发未来排程生成；不阻塞调用方请求。"""
    global _running
    account_key = current_user_key()
    cache_key = account_key or "__anon__"
    now = time.monotonic()

    with _lock:
        if _running:
            return False
        if not force and (now - _last_attempt_at.get(cache_key, 0.0)) < _COOLDOWN_SECONDS:
            return False
        _running = True
        _last_attempt_at[cache_key] = now

    def _worker() -> None:
        global _running
        try:
            # 账号已切换或登出则直接放弃，绝不在后台把进程级账号切回
            if current_user_key() != account_key:
                return
            db = SessionLocal()
            try:
                if current_user_key() != account_key:
                    return
                if force or future_window_empty(db, days_ahead=days_ahead):
                    created = generate_future_plan_sync(db, days_ahead=days_ahead, use_llm=True)
                    if created > 0 and current_user_key() == account_key:
                        _push_tasks_best_effort()
            finally:
                db.close()
        except Exception:  # noqa: BLE001
            logger.warning("后台多日排程生成失败", exc_info=True)
        finally:
            with _lock:
                _running = False

    threading.Thread(target=_worker, daemon=True, name="future-plan-generator").start()
    return True
