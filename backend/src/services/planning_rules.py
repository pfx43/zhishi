"""动态排期纯规则层：时区/换日/JS 星期映射、负荷计算与确定性排程兜底。

保持无数据库副作用、无网络依赖，便于 Golden 测试矩阵直接穷举校验。
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

DEFAULT_TZ = "Asia/Shanghai"
DEFAULT_BOUNDARY_HOUR = 4
HREF_RE = re.compile(r"^/(?!/)[^\\\s]*$")
KIND_DIFFICULTY = {
    "quiz": "中等偏高（主动检索作答）",
    "generate": "中等（材料出题梳理）",
    "learn": "较高（章节精读与 Tina 口头验收）",
    "upload": "轻（上传解析资料）",
}


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def tz_info(tz_name: Optional[str]):
    name = (tz_name or DEFAULT_TZ).strip() or DEFAULT_TZ
    try:
        return ZoneInfo(name)
    except Exception:  # noqa: BLE001 - 非法或 Windows 缺 tzdata 时回退东八区
        return timezone(timedelta(hours=8))


def iso_utc(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    aware = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    return aware.isoformat().replace("+00:00", "Z")


def iso_local_wall(dt: Optional[datetime], tz_name: str) -> Optional[str]:
    """``daily_tasks.due_at`` 在旧表中存墙钟 naive 时间；对外补时区偏移。"""
    if dt is None:
        return None
    zone = tz_info(tz_name)
    aware = dt.replace(tzinfo=zone) if dt.tzinfo is None else dt.astimezone(zone)
    return aware.isoformat()


def js_weekday(day: date) -> int:
    """Python ``weekday()``（0=周一..6=周日）→ JS ``getUTCDay()``（0=周日..6=周六）。"""
    return (day.weekday() + 1) % 7


def day_name_zh(day: date) -> str:
    return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][js_weekday(day)]


def short_date_zh(day: date) -> str:
    return f"{day.month}月{day.day}日"


def boundary_hour_of(prefs: Any) -> int:
    raw = prefs.day_boundary_hour
    return DEFAULT_BOUNDARY_HOUR if raw is None else int(raw)


def study_today(
    tz_name: str = DEFAULT_TZ,
    boundary_hour: int = DEFAULT_BOUNDARY_HOUR,
    *,
    now_utc: Optional[datetime] = None,
) -> date:
    base = (now_utc.replace(tzinfo=timezone.utc) if (now_utc and now_utc.tzinfo is None) else now_utc) or datetime.now(timezone.utc)
    local = base.astimezone(tz_info(tz_name))
    if local.hour < boundary_hour:
        return (local - timedelta(days=1)).date()
    return local.date()


def due_at_for_day(for_date: date, boundary_hour: int) -> datetime:
    return datetime.combine(for_date + timedelta(days=1), time(hour=boundary_hour))


def loads_list(raw: Optional[str]) -> list[Any]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except Exception:  # noqa: BLE001
        return []


def loads_dict(raw: Optional[str]) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def pref_lists(prefs: Any) -> tuple[set[int], set[int], set[str]]:
    catchup = {int(v) for v in loads_list(prefs.catchup_weekdays_json) if isinstance(v, int) and 0 <= v <= 6}
    rest = {int(v) for v in loads_list(prefs.rest_weekdays_json) if isinstance(v, int) and 0 <= v <= 6}
    blocked = {str(v)[:10] for v in loads_list(prefs.blocked_dates_json) if v}
    # 同一星期既设休息又设缓冲时，以休息日为准
    catchup -= rest
    return catchup, rest, blocked


def day_role_and_budget(day: date, prefs: Any) -> tuple[str, int]:
    """返回 ``(day_role, budget_minutes)``；严格使用 JS 星期编号。"""
    catchup, rest, blocked = pref_lists(prefs)
    jw = js_weekday(day)
    if day.isoformat() in blocked:
        return "blocked", 0
    if jw in rest:
        return "rest", 0
    role = "catchup" if jw in catchup else "normal"
    if jw in (0, 6):
        if not prefs.weekend_enabled:
            return role, 0
        return role, max(0, int(prefs.weekend_daily_minutes))
    return role, max(0, int(prefs.daily_minutes))


def load_state_for(planned: int, budget: int) -> str:
    if planned > budget:
        return "overloaded"
    if budget > 0 and planned >= budget * 0.9:
        return "full"
    if planned > 0:
        return "balanced"
    return "light"


def record_change(
    row: Any,
    target: date,
    est: int,
    budget: int,
    reason_code: str,
    reason_tags: list[str],
    reason: str,
    sim_planned: dict[date, int],
    sim_fps: dict[date, set[str]],
    *,
    charge_same_day: bool = True,
) -> dict[str, Any]:
    before = sim_planned.get(target, 0)
    delta = est if (charge_same_day or row.for_date != target) else 0
    after = before + delta
    sim_planned[target] = after
    sim_fps.setdefault(target, set()).add(row.fingerprint)
    return {
        "task_id": row.id,
        "title": row.title,
        "from_date": row.for_date.isoformat(),
        "to_date": target.isoformat(),
        "estimated_minutes": est,
        "reason_code": reason_code,
        "reason_tags": reason_tags[:3],
        "reason": reason[:300],
        "load_before": before,
        "load_after": after,
        "budget_minutes": budget,
    }


def difficulty_hint(row: Any, today: date, est: int) -> str:
    payload = loads_dict(row.payload_json)
    overdue_days = max(0, (today - row.for_date).days)
    bits = [KIND_DIFFICULTY.get(row.kind, "中等"), f"预计 {est} 分钟"]
    if overdue_days > 0:
        bits.append(f"已逾期 {overdue_days} 天")
    if payload.get("filter"):
        bits.append(f"题源:{payload['filter']}")
    if payload.get("need"):
        bits.append(f"量:{payload['need']}")
    return "；".join(bits)


def deterministic_plan(
    eligible: list[Any],
    mode: str,
    today: date,
    scan_end: date,
    prefs: Any,
    day_planned: dict[date, int],
    day_fps: dict[date, set[str]],
    estimate_fn,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str, str]:
    """确定性排程（兼作 AI 超时 / 离线 / 违规时的安全兜底）。"""
    changes: list[dict[str, Any]] = []
    unresolved: list[dict[str, Any]] = []
    sim_planned = dict(day_planned)
    sim_fps: dict[date, set[str]] = {d: set(s) for d, s in day_fps.items()}

    def _reschedule_sort(row: Any) -> tuple[int, int, str]:
        overdue = max(0, (today - row.for_date).days)
        kind_pri = 0 if row.kind == "quiz" else 1 if row.kind == "learn" else 2
        return (-overdue, kind_pri, row.created_at.isoformat() if row.created_at else "")

    ordered = sorted(eligible, key=_reschedule_sort) if mode == "reschedule" else sorted(
        eligible, key=lambda r: (r.for_date, r.created_at or datetime.min)
    )

    candidate_days: list[tuple[date, str, int]] = []
    cur = today
    while cur <= scan_end:
        role, budget = day_role_and_budget(cur, prefs)
        candidate_days.append((cur, role, budget))
        cur += timedelta(days=1)

    for row in ordered:
        est = int(estimate_fn(row))
        fp = row.fingerprint
        overdue_days = max(0, (today - row.for_date).days)

        if mode == "move_to_today":
            if fp in sim_fps.setdefault(today, set()) and row.for_date != today:
                unresolved.append(
                    {"task_id": row.id, "title": row.title, "reason": "今天已有完全相同的任务", "code": "DUPLICATE_ON_DATE"}
                )
                continue
            _, budget = day_role_and_budget(today, prefs)
            before = sim_planned.get(today, 0)
            after = before + (0 if row.for_date == today else est)
            tags = ["并入今天", "立即补齐" if overdue_days <= 1 else f"逾期{overdue_days}天"]
            if budget > 0 and after > budget:
                tags.append("略超今日预算")
            reason = (
                f"按你的选择并入今天一起做；今天负荷从 {before} 分钟升至 {after} 分钟"
                + (f"（预算 {budget} 分钟）。" if budget > 0 else "。")
            )
            changes.append(
                record_change(row, today, est, budget, "move_to_today", tags, reason, sim_planned, sim_fps, charge_same_day=False)
            )
            continue

        if mode == "push_one_day":
            start = max(today + timedelta(days=1), row.for_date + timedelta(days=1))
            picked: Optional[tuple[date, str, int]] = None
            for pass_strict in (True, False):
                d = start
                while d <= scan_end:
                    role, budget = day_role_and_budget(d, prefs)
                    if role in ("rest", "blocked") or budget <= 0 or fp in sim_fps.get(d, set()):
                        d += timedelta(days=1)
                        continue
                    if not pass_strict or (sim_planned.get(d, 0) + est <= budget):
                        picked = (d, role, budget)
                        break
                    d += timedelta(days=1)
                if picked is not None:
                    break
            if picked is None:
                unresolved.append(
                    {"task_id": row.id, "title": row.title, "reason": "近期没有可用且不冲突的学习日", "code": "NO_AVAILABLE_DAY"}
                )
                continue
            target, role, budget = picked
            before = sim_planned.get(target, 0)
            tags = ["依次顺延", "保持原顺序"] + (["弹性缓冲日"] if role == "catchup" else [])
            reason = f"保留原任务次序顺延至{short_date_zh(target)}（{day_name_zh(target)}），当天负荷由 {before}→{before + est} 分钟（预算 {budget} 分钟）。"
            changes.append(
                record_change(row, target, est, budget, "push_one_day", tags, reason, sim_planned, sim_fps)
            )
            continue

        valid_slots = [
            (d, role, budget)
            for (d, role, budget) in candidate_days
            if role not in ("rest", "blocked") and budget > 0 and fp not in sim_fps.get(d, set())
        ]
        if not valid_slots:
            unresolved.append(
                {"task_id": row.id, "title": row.title, "reason": "近期全是休息日、不可排日或存在同日重复任务", "code": "NO_AVAILABLE_DAY"}
            )
            continue

        def _slot_score(slot: tuple[date, str, int]) -> tuple[int, int, int, int]:
            d, role, budget = slot
            used = sim_planned.get(d, 0)
            fits = 0 if used + est <= budget else 1
            overflow = max(0, used + est - budget)
            remaining = budget - used
            catchup_bonus = 0 if role == "catchup" else 1
            urgency_bias = 0 if (row.kind == "quiz" and (d - today).days <= 3 and fits == 0) else 1
            return (fits, overflow, catchup_bonus, -remaining + (d - today).days * 2 + urgency_bias)

        target, role, budget = min(valid_slots, key=_slot_score)
        before = sim_planned.get(target, 0)
        tags = (["弹性缓冲日"] if role == "catchup" else []) + [
            "负荷最轻" if before + est <= budget else "超载最少"
        ]
        if row.kind == "quiz":
            tags.append("3天内宜复测" if (target - today).days <= 3 else "分散复测")
        elif row.kind == "learn":
            tags.append("留出整块时间")
        elif overdue_days >= 2:
            tags.append(f"逾期{overdue_days}天优先")
        reason = (
            f"避开休息/不可排日，放在{short_date_zh(target)}（{day_name_zh(target)}"
            + (" · 缓冲日" if role == "catchup" else "")
            + f"），当天负荷 {before}→{before + est} 分钟（预算 {budget} 分钟）。"
        )
        code = "load_balance" if role != "catchup" else "catchup_buffer"
        changes.append(record_change(row, target, est, budget, code, tags, reason, sim_planned, sim_fps))

    if not changes:
        return changes, unresolved, "当前没有需要调整的任务。", "已核对现有负荷与日期约束，原计划保持不变。"
    if mode == "move_to_today":
        total_min = sum(c["estimated_minutes"] for c in changes)
        return (
            changes,
            unresolved,
            f"将 {len(changes)} 项任务并入今天（共约 {total_min} 分钟）。",
            "按你的要求把逾期任务集中到今天，已如实展示合并后的分钟负荷变化。",
        )
    if mode == "push_one_day":
        dates = sorted({c["to_date"] for c in changes})
        return (
            changes,
            unresolved,
            f"将 {len(changes)} 项任务依次顺延至 {dates[0]}～{dates[-1]}。",
            "按原任务次序向后推移，自动跳过休息日、不可排日与重复任务。",
        )
    max_load = max(c["load_after"] for c in changes)
    dates = sorted({c["to_date"] for c in changes})
    return (
        changes,
        unresolved,
        f"将 {len(changes)} 项任务分散安排到 {len(dates)} 天（{dates[0]}～{dates[-1]}），调整后单日最高 {max_load} 分钟。",
        "结合任务难度、逾期天数与每日分钟预算均衡分配，优先利用弹性缓冲日与负荷最轻日，并严格避开休息日与不可排日。",
    )
