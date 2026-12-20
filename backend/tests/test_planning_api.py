"""动态排期后端 API 全链路测试（10 端点、星期换算、AI 校验兜底、并发/过期/幂等、提醒去重、多日铺排）。"""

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
from src.models.planning import PlanningPreview
from src.services import planning as planning_service
from src.services import planning_scheduler


@pytest.fixture()
def api(db, monkeypatch):
    app = FastAPI()
    app.include_router(planning_api.router)

    @app.exception_handler(AppError)
    async def _handler(request, exc: AppError):  # noqa: ARG001
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message, "code": exc.code})

    app.dependency_overrides[get_db] = lambda: db
    # 测试中禁用真实后台线程与外网推送，避免跨用例竞态
    monkeypatch.setattr(planning_scheduler, "trigger_future_plan_async", lambda **kwargs: False)
    monkeypatch.setattr(planning_service, "_push_tasks_best_effort", lambda: None)
    monkeypatch.setattr(planning_service, "_invoke_llm_json", lambda *args, **kwargs: None)
    with TestClient(app) as client:
        yield client


def _seed_goal(db, *, days_ahead: int = 30) -> Goal:
    today = planning_service.study_today()
    goal = Goal(text="通过高等数学期末考试", valid_until=today + timedelta(days=days_ahead), status="active")
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return goal


def _seed_task(
    db,
    *,
    for_date: date,
    title: str,
    fp: str,
    kind: str = "quiz",
    status: str = "pending",
    estimated_minutes: int = 20,
    locked: bool = False,
    goal_id: str | None = None,
) -> DailyTask:
    row = DailyTask(
        user_id=1,
        goal_id=goal_id,
        for_date=for_date,
        title=title,
        description="测试任务",
        kind=kind,
        payload_json=json.dumps({"need": 10}),
        checker="quiz_n" if kind == "quiz" else "tina_verify",
        fingerprint=fp,
        status=status,
        estimated_minutes=estimated_minutes,
        locked=locked,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def test_plan_no_goal_and_invalid_range(api):
    today = planning_service.study_today()
    resp = api.get(f"/api/v1/planning/plan?from={today}&to={today + timedelta(days=6)}")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["goal"] is None
    assert data["day_boundary_hour"] == 4
    assert len(data["days"]) == 7
    assert data["days"][0]["data_state"] == "no_goal"

    bad = api.get(f"/api/v1/planning/plan?from={today + timedelta(days=5)}&to={today}")
    assert bad.status_code == 400
    assert bad.json()["code"] == "INVALID_DATE_RANGE"

    too_wide = api.get(f"/api/v1/planning/plan?from={today}&to={today + timedelta(days=181)}")
    assert too_wide.status_code == 400


def test_preferences_js_weekday_alignment_and_zero_minutes(api):
    prefs = api.get("/api/v1/planning/preferences").json()
    version = prefs["version"]

    # JS 口径：0=周日 休息日（预算 0），6=周六 弹性缓冲日
    updated = api.put(
        "/api/v1/planning/preferences",
        json={
            "daily_minutes": 0,  # 前端 min=0，必须放行
            "weekend_enabled": True,
            "weekend_daily_minutes": 75,
            "catchup_weekdays": [6],
            "rest_weekdays": [0],
            "blocked_dates": ["2026-12-22"],
            "timezone": "Asia/Shanghai",
            "expected_version": version,
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["version"] == version + 1

    # 2026-12-20 是周日（JS=0），2026-12-26 是周六（JS=6），2026-12-22 不可排
    plan = api.get("/api/v1/planning/plan?from=2026-12-20&to=2026-12-26").json()
    by_date = {d["date"]: d for d in plan["days"]}
    assert by_date["2026-12-20"]["day_role"] == "rest"
    assert by_date["2026-12-20"]["budget_minutes"] == 0
    assert by_date["2026-12-22"]["day_role"] == "blocked"
    assert by_date["2026-12-22"]["budget_minutes"] == 0
    assert by_date["2026-12-26"]["day_role"] == "catchup"
    assert by_date["2026-12-26"]["budget_minutes"] == 75
    assert by_date["2026-12-21"]["budget_minutes"] == 0

    # 版本冲突 409
    stale = api.put(
        "/api/v1/planning/preferences",
        json={
            "daily_minutes": 60,
            "weekend_enabled": True,
            "weekend_daily_minutes": 60,
            "catchup_weekdays": [],
            "rest_weekdays": [],
            "blocked_dates": [],
            "expected_version": version,
        },
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "PLAN_VERSION_CONFLICT"


def test_patch_task_lock_manual_rest_override_and_duplicate_conflict(api, db):
    today = planning_service.study_today()
    goal = _seed_goal(db)
    prefs = api.get("/api/v1/planning/preferences").json()
    t1 = _seed_task(db, for_date=today, title="任务A", fp="fp-a", goal_id=goal.id)
    # 先找一个未来的休息日（周日，避免与 today 重合）
    sunday = today + timedelta(days=1)
    while planning_service.js_weekday(sunday) != 0:
        sunday += timedelta(days=1)
    _seed_task(db, for_date=sunday, title="任务A重复", fp="fp-a", goal_id=goal.id)

    # 锁定
    locked = api.patch(f"/api/v1/planning/tasks/{t1.id}", json={"locked": True, "expected_version": prefs["version"]})
    assert locked.status_code == 200
    assert locked.json()["locked"] is True
    v = locked.json()["version"]

    # 手动改期到存在同指纹任务的日期 → 明确 409
    dup = api.patch(
        f"/api/v1/planning/tasks/{t1.id}",
        json={"task_date": sunday.isoformat(), "expected_version": v},
    )
    assert dup.status_code == 409
    assert dup.json()["code"] == "TASK_DUPLICATE_ON_DATE"

    # 手动改期到无冲突的休息日 → 允许覆盖休息日，且保留 original_date
    next_sunday = sunday + timedelta(days=7)
    moved = api.patch(
        f"/api/v1/planning/tasks/{t1.id}",
        json={"task_date": next_sunday.isoformat(), "expected_version": v},
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["task_date"] == next_sunday.isoformat()
    assert moved.json()["original_date"] == today.isoformat()
    assert moved.json()["adjustment_source"] == "manual"


def test_preview_confirm_partial_trace_idempotency_and_expired_410(api, db):
    today = planning_service.study_today()
    goal = _seed_goal(db)
    t1 = _seed_task(db, for_date=today - timedelta(days=2), title="高数错题复测", fp="fp-1", goal_id=goal.id)
    t2 = _seed_task(db, for_date=today - timedelta(days=1), title="章节学习", fp="fp-2", kind="learn", goal_id=goal.id)
    t_locked = _seed_task(db, for_date=today - timedelta(days=1), title="固定任务", fp="fp-lock", locked=True, goal_id=goal.id)

    prefs = api.get("/api/v1/planning/preferences").json()
    req_body = {
        "mode": "reschedule",
        "from": (today - timedelta(days=5)).isoformat(),
        "to": (today + timedelta(days=7)).isoformat(),
        "expected_version": prefs["version"],
    }
    p_resp = api.post("/api/v1/planning/preview", json=req_body, headers={"Idempotency-Key": "k-prev-1"})
    assert p_resp.status_code == 200, p_resp.text
    preview = p_resp.json()
    assert len(preview["changes"]) == 2
    assert all(c["task_id"] != t_locked.id for c in preview["changes"])
    assert preview["summary"] and preview["strategy_rationale"]
    assert all(c["reason"] and c["reason_tags"] for c in preview["changes"])

    # 同幂等键同参回放
    replay = api.post("/api/v1/planning/preview", json=req_body, headers={"Idempotency-Key": "k-prev-1"})
    assert replay.status_code == 200 and replay.json()["id"] == preview["id"]

    # 同幂等键异参 → 409
    bad_idem = api.post(
        "/api/v1/planning/preview",
        json={**req_body, "mode": "move_to_today"},
        headers={"Idempotency-Key": "k-prev-1"},
    )
    assert bad_idem.status_code == 409 and bad_idem.json()["code"] == "IDEMPOTENCY_CONFLICT"

    # 空选 → 422
    empty = api.post(
        f"/api/v1/planning/preview/{preview['id']}/confirm",
        json={"expected_version": preview["base_version"], "selected_change_ids": []},
    )
    assert empty.status_code == 422 and empty.json()["code"] == "INVALID_PLAN_SELECTION"

    # 部分确认（仅 t1）
    c1 = next(c for c in preview["changes"] if c["task_id"] == t1.id)
    confirm = api.post(
        f"/api/v1/planning/preview/{preview['id']}/confirm",
        json={"expected_version": preview["base_version"], "selected_change_ids": [c1["change_id"]]},
        headers={"Idempotency-Key": "k-conf-1"},
    )
    assert confirm.status_code == 200, confirm.text
    assert confirm.json()["status"] == "applied"
    assert confirm.json()["version"] == preview["base_version"] + 1

    # confirm 幂等回放
    confirm_replay = api.post(
        f"/api/v1/planning/preview/{preview['id']}/confirm",
        json={"expected_version": preview["base_version"], "selected_change_ids": [c1["change_id"]]},
        headers={"Idempotency-Key": "k-conf-1"},
    )
    assert confirm_replay.status_code == 200 and confirm_replay.json()["idempotent_replay"] is True

    # 验证原位留痕
    plan = api.get(f"/api/v1/planning/plan?from={today - timedelta(days=3)}&to={today + timedelta(days=14)}").json()
    orig_day = next(d for d in plan["days"] if d["date"] == (today - timedelta(days=2)).isoformat())
    assert any(tr["task_id"] == t1.id and tr["moved_to_date"] == c1["to_date"] for tr in orig_day["deferred_out_traces"])
    # 未勾选的 t2 仍在原日期
    t2_day = next(d for d in plan["days"] if d["date"] == (today - timedelta(days=1)).isoformat())
    assert any(t["id"] == t2.id for t in t2_day["tasks"])

    # 过期预览必须返回 410 PREVIEW_EXPIRED
    p2 = api.post(
        "/api/v1/planning/preview",
        json={**req_body, "expected_version": confirm.json()["version"]},
    ).json()
    row = db.get(PlanningPreview, p2["id"])
    row.expires_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=5)
    db.commit()
    expired_resp = api.post(
        f"/api/v1/planning/preview/{p2['id']}/confirm",
        json={"expected_version": confirm.json()["version"]},
    )
    assert expired_resp.status_code == 410
    assert expired_resp.json()["code"] == "PREVIEW_EXPIRED"

    # reject 流程
    p3 = api.post(
        "/api/v1/planning/preview",
        json={**req_body, "expected_version": confirm.json()["version"]},
    ).json()
    rej = api.post(f"/api/v1/planning/preview/{p3['id']}/reject")
    assert rej.status_code == 200 and rej.json()["status"] == "rejected"


def test_ai_preview_valid_and_hard_constraint_fallback(api, db, monkeypatch):
    today = planning_service.study_today()
    goal = _seed_goal(db)
    t1 = _seed_task(db, for_date=today - timedelta(days=1), title="错题专练", fp="fp-ai-1", goal_id=goal.id)
    prefs = api.get("/api/v1/planning/preferences").json()
    # 找到未来第一个非休息日
    valid_day = today + timedelta(days=1)
    while planning_service.js_weekday(valid_day) == 0:
        valid_day += timedelta(days=1)
    # 休息日（周日）
    rest_day = today + timedelta(days=1)
    while planning_service.js_weekday(rest_day) != 0:
        rest_day += timedelta(days=1)

    # 1) AI 给出合法日期 → 采用 AI 理由，并由服务端重算 load_before/load_after
    monkeypatch.setattr(
        planning_service,
        "_invoke_llm_json",
        lambda *args, **kwargs: {
            "summary": "AI 已把错题放到近期轻松日",
            "strategy_rationale": "错题优先 3 天内复测，避开休息日。",
            "assignments": [
                {
                    "task_id": t1.id,
                    "to_date": valid_day.isoformat(),
                    "reason_tags": ["AI 排期", "趁热复测"],
                    "reason": "该日剩余时间充足，适合先清错题。",
                }
            ],
        },
    )
    ok_ai = api.post(
        "/api/v1/planning/preview",
        json={"mode": "reschedule", "from": (today - timedelta(days=2)).isoformat(), "to": (today + timedelta(days=14)).isoformat(), "expected_version": prefs["version"]},
    ).json()
    assert ok_ai["summary"] == "AI 已把错题放到近期轻松日"
    assert ok_ai["changes"][0]["to_date"] == valid_day.isoformat()
    assert ok_ai["changes"][0]["reason_code"] == "ai_reschedule"
    assert ok_ai["changes"][0]["load_after"] == ok_ai["changes"][0]["load_before"] + 20

    # 2) AI 违规排入休息日 → 整份自动回退确定性排程（绝不写入休息日）
    monkeypatch.setattr(
        planning_service,
        "_invoke_llm_json",
        lambda *args, **kwargs: {
            "summary": "错误放休息日",
            "strategy_rationale": "违规方案",
            "assignments": [
                {
                    "task_id": t1.id,
                    "to_date": rest_day.isoformat(),
                    "reason_tags": ["违规"],
                    "reason": "不应被采用",
                }
            ],
        },
    )
    fallback = api.post(
        "/api/v1/planning/preview",
        json={"mode": "reschedule", "from": (today - timedelta(days=2)).isoformat(), "to": (today + timedelta(days=14)).isoformat(), "expected_version": prefs["version"]},
    ).json()
    assert fallback["changes"][0]["to_date"] != rest_day.isoformat()
    assert fallback["changes"][0]["reason_code"] != "ai_reschedule"


def test_reminders_only_overdue_dedupe_and_ack(api, db):
    today = planning_service.study_today()
    goal = _seed_goal(db)
    # 只有今日任务 → 不弹提醒
    _seed_task(db, for_date=today, title="今日任务", fp="fp-today", goal_id=goal.id)
    empty = api.get("/api/v1/planning/reminders").json()
    assert empty["items"] == [] and empty["server_now"]

    # 加入逾期任务 → 生成提醒，且只包含逾期任务
    ov = _seed_task(db, for_date=today - timedelta(days=1), title="昨日未完成", fp="fp-ov", status="expired", goal_id=goal.id)
    r1 = api.get("/api/v1/planning/reminders").json()
    assert len(r1["items"]) == 1
    assert r1["items"][0]["task_ids"] == [ov.id]

    rem_id = r1["items"][0]["id"]
    assert api.post(f"/api/v1/planning/reminders/{rem_id}/ack", json={"action": "shown"}).status_code == 200
    assert api.post(f"/api/v1/planning/reminders/{rem_id}/ack", json={"action": "dismissed"}).status_code == 200
    # 再次 shown 不应覆盖 dismissed（幂等）
    assert api.post(f"/api/v1/planning/reminders/{rem_id}/ack", json={"action": "shown"}).status_code == 200
    assert api.get("/api/v1/planning/reminders").json()["items"] == []


def test_multiday_scheduler_fallback_skips_rest_days(db):
    from src.models import QuestionProvenance, QuestionRef

    db.add(QuestionProvenance(document_id="doc_test", question_id="q_test_1"))
    db.add(QuestionRef(document_id="doc_test", question_id="q_test_1", attempt_count=0, last_status="undone"))
    db.commit()
    _seed_goal(db)
    created = planning_scheduler.fill_future_days_fallback(db, days_ahead=7)
    assert created > 0
    prefs = planning_service.get_or_create_preferences(db)
    today = planning_service.study_today()
    rows = db.query(DailyTask).filter(DailyTask.for_date > today).all()
    assert rows
    for r in rows:
        role, budget = planning_service.day_role_and_budget(r.for_date, prefs)
        assert role not in ("rest", "blocked") and budget > 0


def test_boundary_hour_zero_preserved_and_preview_rejects_bad_range(api, db):
    prefs = planning_service.get_or_create_preferences(db)
    prefs.day_boundary_hour = 0
    db.commit()

    today = planning_service.study_today("Asia/Shanghai", 0)
    plan = api.get(f"/api/v1/planning/plan?from={today}&to={today + timedelta(days=2)}").json()
    assert plan["day_boundary_hour"] == 0

    bad = api.post(
        "/api/v1/planning/preview",
        json={
            "mode": "reschedule",
            "from": (today + timedelta(days=3)).isoformat(),
            "to": today.isoformat(),
            "expected_version": plan["version"],
        },
    )
    assert bad.status_code == 400
    assert bad.json()["code"] == "INVALID_DATE_RANGE"
