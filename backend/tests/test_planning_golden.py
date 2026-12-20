"""确定性 Golden 测试集：跨时区/换日、7 日星期矩阵、AI 异常响应、25 项积压压力、游标分页、逐天补排。"""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from src.api import planning as planning_api
from src.core.database import get_db
from src.core.errors import AppError
from src.models.goal import DailyTask, Goal
from src.models.planning import PlanningPreferences, PlanningReminder
from src.services import planning as planning_service
from src.services import planning_rules, planning_scheduler


@pytest.fixture()
def api(db, monkeypatch):
    app = FastAPI()
    app.include_router(planning_api.router)

    @app.exception_handler(AppError)
    async def _handler(request, exc: AppError):  # noqa: ARG001
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message, "code": exc.code})

    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr(planning_scheduler, "trigger_future_plan_async", lambda **kwargs: False)
    monkeypatch.setattr(planning_service, "_push_tasks_best_effort", lambda: None)
    monkeypatch.setattr(planning_service, "_invoke_llm_json", lambda *args, **kwargs: None)
    with TestClient(app) as client:
        yield client


def test_weekday_role_and_budget_golden_matrix():
    prefs = PlanningPreferences(
        user_id=1,
        daily_minutes=60,
        weekend_enabled=True,
        weekend_daily_minutes=90,
        catchup_weekdays_json="[0, 3, 6]",  # 0 与 rest 冲突 → 应以 rest 为准
        rest_weekdays_json="[0]",
        blocked_dates_json='["2026-12-23"]',  # 周三不可排 → blocked 优先于 catchup
    )
    expected = {
        date(2026, 12, 20): ("rest", 0),       # 周日 (JS=0) rest 覆盖 catchup
        date(2026, 12, 21): ("normal", 60),    # 周一
        date(2026, 12, 22): ("normal", 60),    # 周二
        date(2026, 12, 23): ("blocked", 0),    # 周三 blocked 覆盖 catchup
        date(2026, 12, 24): ("normal", 60),    # 周四
        date(2026, 12, 25): ("normal", 60),    # 周五
        date(2026, 12, 26): ("catchup", 90),   # 周六 (JS=6) 缓冲日
    }
    for d, exp in expected.items():
        assert planning_rules.day_role_and_budget(d, prefs) == exp

    # weekend_enabled=False → 周六虽然是 catchup 但预算为 0
    prefs.weekend_enabled = False
    assert planning_rules.day_role_and_budget(date(2026, 12, 26), prefs) == ("catchup", 0)


@pytest.mark.parametrize(
    ("tz_name", "boundary", "utc_now", "expected_day"),
    [
        ("Asia/Shanghai", 4, datetime(2026, 12, 19, 19, 30, tzinfo=timezone.utc), date(2026, 12, 19)),  # 03:30 东八区
        ("Asia/Shanghai", 4, datetime(2026, 12, 19, 20, 0, tzinfo=timezone.utc), date(2026, 12, 20)),   # 04:00 东八区换日
        ("Asia/Shanghai", 0, datetime(2026, 12, 19, 16, 0, tzinfo=timezone.utc), date(2026, 12, 20)),   # 00:00 东八区换日
        ("UTC", 4, datetime(2026, 12, 20, 3, 59, tzinfo=timezone.utc), date(2026, 12, 19)),
        ("UTC", 4, datetime(2026, 12, 20, 4, 0, tzinfo=timezone.utc), date(2026, 12, 20)),
    ],
)
def test_study_today_cross_timezone_and_boundary_golden(tz_name, boundary, utc_now, expected_day):
    assert planning_rules.study_today(tz_name, boundary, now_utc=utc_now) == expected_day


@pytest.mark.parametrize(
    "bad_llm_output",
    [
        None,  # 超时/断网
        {},  # 空对象
        {"summary": "缺策略", "assignments": []},
        {"summary": "s", "strategy_rationale": "r", "assignments": [{"task_id": "unknown", "to_date": "2026-12-25", "reason": "x"}]},
        {"summary": "s", "strategy_rationale": "r", "assignments": [{"task_id": "t1", "to_date": "2026-12-25", "reason": ""}]},
    ],
)
def test_ai_preview_invalid_outputs_always_fallback_cleanly(api, db, monkeypatch, bad_llm_output):
    today = planning_service.study_today()
    t1 = DailyTask(id="t1", user_id=1, for_date=today - timedelta(days=1), title="错题", kind="quiz", checker="quiz_n", fingerprint="fp-g1", status="expired", estimated_minutes=20)
    db.add(t1)
    db.commit()

    monkeypatch.setattr(planning_service, "_invoke_llm_json", lambda *args, **kwargs: bad_llm_output)
    prefs = api.get("/api/v1/planning/preferences").json()
    resp = api.post(
        "/api/v1/planning/preview",
        json={"mode": "reschedule", "from": (today - timedelta(days=2)).isoformat(), "to": (today + timedelta(days=14)).isoformat(), "expected_version": prefs["version"]},
    )
    assert resp.status_code == 200, resp.text
    ch = resp.json()["changes"][0]
    assert ch["reason_code"] != "ai_reschedule"
    assert ch["reason"] and ch["reason_tags"]


def test_ai_preview_rejects_intrabatch_duplicate_fingerprint(api, db, monkeypatch):
    today = planning_service.study_today()
    t1 = DailyTask(id="t-dup-1", user_id=1, for_date=today - timedelta(days=2), title="同题1", kind="quiz", checker="quiz_n", fingerprint="dup-fp", status="expired", estimated_minutes=20)
    t2 = DailyTask(id="t-dup-2", user_id=1, for_date=today - timedelta(days=1), title="同题2", kind="quiz", checker="quiz_n", fingerprint="dup-fp", status="expired", estimated_minutes=20)
    db.add_all([t1, t2])
    db.commit()

    valid_day = today + timedelta(days=1)
    while planning_rules.js_weekday(valid_day) == 0:
        valid_day += timedelta(days=1)

    # AI 把两条同指纹任务塞进同一天 → 必须拦截并回退确定性排程拆开到不同天
    monkeypatch.setattr(
        planning_service,
        "_invoke_llm_json",
        lambda *args, **kwargs: {
            "summary": "s",
            "strategy_rationale": "r",
            "assignments": [
                {"task_id": t1.id, "to_date": valid_day.isoformat(), "reason": "a"},
                {"task_id": t2.id, "to_date": valid_day.isoformat(), "reason": "b"},
            ],
        },
    )
    prefs = api.get("/api/v1/planning/preferences").json()
    resp = api.post(
        "/api/v1/planning/preview",
        json={"mode": "reschedule", "from": (today - timedelta(days=3)).isoformat(), "to": (today + timedelta(days=14)).isoformat(), "expected_version": prefs["version"]},
    )
    assert resp.status_code == 200
    dates = [c["to_date"] for c in resp.json()["changes"]]
    assert len(set(dates)) == 2


def test_high_backlog_25_tasks_respects_all_rest_and_blocked_constraints(api, db):
    today = planning_service.study_today()
    blocked_day = today + timedelta(days=2)
    prefs = api.get("/api/v1/planning/preferences").json()
    prefs = api.put(
        "/api/v1/planning/preferences",
        json={
            "daily_minutes": 60,
            "weekend_enabled": True,
            "weekend_daily_minutes": 90,
            "catchup_weekdays": [6],
            "rest_weekdays": [0],
            "blocked_dates": [blocked_day.isoformat()],
            "expected_version": prefs["version"],
        },
    ).json()

    for i in range(25):
        db.add(
            DailyTask(
                id=f"bk-{i}",
                user_id=1,
                for_date=today - timedelta(days=(i % 5) + 1),
                title=f"积压任务 {i}",
                kind="quiz" if i % 2 == 0 else "learn",
                checker="quiz_n",
                fingerprint=f"fp-bk-{i}",
                status="expired",
                estimated_minutes=15 if i % 3 == 0 else 25,
            )
        )
    db.commit()

    resp = api.post(
        "/api/v1/planning/preview",
        json={"mode": "reschedule", "from": (today - timedelta(days=10)).isoformat(), "to": (today + timedelta(days=14)).isoformat(), "expected_version": prefs["version"]},
    )
    assert resp.status_code == 200, resp.text
    changes = resp.json()["changes"]
    assert len(changes) == 25
    for c in changes:
        to_d = date.fromisoformat(c["to_date"])
        assert planning_rules.js_weekday(to_d) != 0
        assert to_d != blocked_day
        assert c["load_after"] == c["load_before"] + c["estimated_minutes"]


def test_reminders_real_cursor_pagination_and_invalid_cursor(api, db):
    now = planning_rules.utc_now()
    db.add_all(
        [
            PlanningReminder(
                id="rem-a",
                user_id=1,
                dedupe_key="custom:a",
                kind="overdue_rollover",
                due_at=now - timedelta(hours=2),
                expires_at=now + timedelta(hours=5),
                task_ids_json='["t1"]',
                state="pending",
            ),
            PlanningReminder(
                id="rem-b",
                user_id=1,
                dedupe_key="custom:b",
                kind="overdue_rollover",
                due_at=now - timedelta(hours=1),
                expires_at=now + timedelta(hours=5),
                task_ids_json='["t2"]',
                state="pending",
            ),
        ]
    )
    db.commit()

    p1 = api.get("/api/v1/planning/reminders?limit=1")
    assert p1.status_code == 200, p1.text
    d1 = p1.json()
    assert [x["id"] for x in d1["items"]] == ["rem-a"]
    assert d1["next_cursor"]

    p2 = api.get(f"/api/v1/planning/reminders?limit=1&cursor={d1['next_cursor']}")
    assert p2.status_code == 200, p2.text
    d2 = p2.json()
    assert [x["id"] for x in d2["items"]] == ["rem-b"]
    assert d2["next_cursor"] is None

    bad = api.get("/api/v1/planning/reminders?cursor=not-valid")
    assert bad.status_code == 400 and bad.json()["code"] == "INVALID_CURSOR"


def test_per_day_empty_future_days_respects_existing_and_deferred_out(db):
    today = planning_service.study_today()
    db.add(Goal(text="期末冲刺", valid_until=today + timedelta(days=20), status="active"))
    study_days = []
    d = today + timedelta(days=1)
    while len(study_days) < 3:
        if planning_rules.js_weekday(d) != 0:
            study_days.append(d)
        d += timedelta(days=1)

    # 第 1 个未来学习日已有任务；第 2 个未来学习日曾主动移出任务（deferred_out_traces）
    db.add(DailyTask(id="fut-1", user_id=1, for_date=study_days[0], title="已排", kind="quiz", checker="quiz_n", fingerprint="f1"))
    db.add(
        DailyTask(
            id="fut-2-moved",
            user_id=1,
            for_date=study_days[0],
            original_date=study_days[1],
            title="已移走",
            kind="quiz",
            checker="quiz_n",
            fingerprint="f2",
        )
    )
    db.commit()

    slots = planning_service.empty_future_study_days(db, days_ahead=7)
    slot_dates = {s["date"] for s in slots}
    assert study_days[0].isoformat() not in slot_dates
    assert study_days[1].isoformat() not in slot_dates
    assert study_days[2].isoformat() in slot_dates
