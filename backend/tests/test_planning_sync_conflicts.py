"""多端同步冲突测试集：双设备独立 SQLite 模拟（Device A ↔ Device B）。

覆盖：
- daily_tasks 新增 8 个排期列完整往返；
- completed 不可回退（本地完成早于远端顺延 → 仍保留 completed）；
- 远端完成证据覆盖本地较新的未完成顺延；
- 未完成任务按 updated_at 新者胜；
- 跨任务 id 同 (user_id, for_date, fingerprint) 碰撞不抛 IntegrityError；
- planning_preferences 高 version 优先、同版本新 updated_at 优先；
- planning_reminders 状态单调推进（invalidated > dismissed > snoozed > shown > pending）；
- 离线 _enqueue_daily_task outbox payload 含全部 8 个新列。
"""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from src.core.database import Base
from src.models.goal import DailyTask
from src.models.planning import PlanningPreferences, PlanningReminder
from src.models.sync import SyncOutbox
from src.services.sync import _row_payload, sync_service
from src.services.task import _enqueue_daily_task


def _make_session(tmp_path: Path, name: str):
    import src.models  # noqa: F401

    eng = create_engine(f"sqlite:///{(tmp_path / name).as_posix()}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    return eng, sessionmaker(bind=eng, autocommit=False, autoflush=False)()


def _record(row, record_id: str, *, updated_at: str | None = None) -> dict:
    payload = _row_payload(row)
    if updated_at:
        payload["updated_at"] = updated_at
    return {"id": record_id, "updated_at": payload.get("updated_at"), "payload": payload, "deleted": False}


def test_daily_tasks_all_8_scheduling_fields_roundtrip(tmp_path: Path):
    eng_a, db_a = _make_session(tmp_path, "dev_a.db")
    eng_b, db_b = _make_session(tmp_path, "dev_b.db")
    try:
        t1 = DailyTask(
            id="t-rt-1",
            user_id=1,
            for_date=date(2026, 12, 23),
            original_date=date(2026, 12, 19),
            stage_id="stage-2",
            title="高数错题复测",
            kind="quiz",
            checker="quiz_n",
            fingerprint="fp-rt-1",
            status="pending",
            estimated_minutes=35,
            locked=True,
            adjustment_source="ai_reschedule",
            defer_reason="避开周日休息日，放宽裕日复测",
            defer_reason_tags_json=json.dumps(["弹性缓冲日", "负荷最轻"], ensure_ascii=False),
            updated_at=datetime(2026, 12, 20, 10, 0, 0),
        )
        db_a.add(t1)
        db_a.commit()

        assert sync_service.apply_remote_records(db_b, "daily_tasks", [_record(t1, t1.id)]) == 1
        got = db_b.get(DailyTask, "t-rt-1")
        assert got is not None
        assert got.stage_id == "stage-2"
        assert got.original_date == date(2026, 12, 19)
        assert got.for_date == date(2026, 12, 23)
        assert got.estimated_minutes == 35
        assert got.locked is True
        assert got.adjustment_source == "ai_reschedule"
        assert got.defer_reason == "避开周日休息日，放宽裕日复测"
        assert json.loads(got.defer_reason_tags_json) == ["弹性缓冲日", "负荷最轻"]
    finally:
        db_a.close()
        db_b.close()
        eng_a.dispose()
        eng_b.dispose()


def test_completed_never_regresses_and_remote_completed_wins(tmp_path: Path):
    eng_a, db_a = _make_session(tmp_path, "dev_a.db")
    eng_b, db_b = _make_session(tmp_path, "dev_b.db")
    try:
        # Device A 在 10:00 已完成（较早时间戳）
        a_done = DailyTask(
            id="t-c-1",
            user_id=1,
            for_date=date(2026, 12, 20),
            title="已完成刷题",
            kind="quiz",
            checker="quiz_n",
            fingerprint="fp-c-1",
            status="completed",
            completed_at=datetime(2026, 12, 20, 10, 0, 0),
            evidence_json='{"session_id":"s1"}',
            updated_at=datetime(2026, 12, 20, 10, 0, 0),
        )
        db_a.add(a_done)
        db_a.commit()

        # Device B 离线在 12:00（较晚时间戳）将其顺延回 pending
        b_moved = DailyTask(
            id="t-c-1",
            user_id=1,
            for_date=date(2026, 12, 22),
            original_date=date(2026, 12, 20),
            title="已完成刷题",
            kind="quiz",
            checker="quiz_n",
            fingerprint="fp-c-1",
            status="pending",
            adjustment_source="ai_reschedule",
            updated_at=datetime(2026, 12, 20, 12, 0, 0),
        )
        db_b.add(b_moved)
        db_b.commit()

        # A 拉取 B 的顺延 → 绝不能回退 completed
        assert sync_service.apply_remote_records(db_a, "daily_tasks", [_record(b_moved, "t-c-1")]) == 0
        still_done = db_a.get(DailyTask, "t-c-1")
        assert still_done.status == "completed"
        assert still_done.for_date == date(2026, 12, 20)
        assert still_done.evidence_json == '{"session_id":"s1"}'

        # B 拉取 A 的完成证据（即便 A 的 updated_at 更早）→ 必须接收 completed
        assert sync_service.apply_remote_records(db_b, "daily_tasks", [_record(a_done, "t-c-1")]) == 1
        now_done = db_b.get(DailyTask, "t-c-1")
        assert now_done.status == "completed"
        assert now_done.evidence_json == '{"session_id":"s1"}'
    finally:
        db_a.close()
        db_b.close()
        eng_a.dispose()
        eng_b.dispose()


def test_cross_id_fingerprint_collision_on_reschedule_never_crashes(tmp_path: Path):
    eng_a, db_a = _make_session(tmp_path, "dev_a.db")
    try:
        t1 = DailyTask(
            id="t-1",
            user_id=1,
            for_date=date(2026, 12, 20),
            title="任务1",
            kind="quiz",
            checker="quiz_n",
            fingerprint="same-fp",
            status="pending",
            updated_at=datetime(2026, 12, 20, 9, 0, 0),
        )
        t2 = DailyTask(
            id="t-2",
            user_id=1,
            for_date=date(2026, 12, 22),
            title="任务2（同指纹）",
            kind="quiz",
            checker="quiz_n",
            fingerprint="same-fp",
            status="pending",
            updated_at=datetime(2026, 12, 20, 8, 0, 0),
        )
        db_a.add_all([t1, t2])
        db_a.commit()

        # 远端把 t-1 移到 12-22（updated_at 最新）→ 删除旧 t-2 并更新 t-1，不撞唯一约束
        rec = _record(t1, "t-1", updated_at="2026-12-20T11:00:00")
        rec["payload"]["for_date"] = "2026-12-22"
        assert sync_service.apply_remote_records(db_a, "daily_tasks", [rec]) == 1
        assert db_a.get(DailyTask, "t-1").for_date == date(2026, 12, 22)
        assert db_a.get(DailyTask, "t-2") is None
    finally:
        db_a.close()
        eng_a.dispose()


def test_preferences_version_wins_and_reminders_monotonic(tmp_path: Path):
    eng, db = _make_session(tmp_path, "dev.db")
    try:
        local_pref = PlanningPreferences(
            user_id=1,
            version=3,
            daily_minutes=60,
            weekend_enabled=True,
            weekend_daily_minutes=90,
            catchup_weekdays_json="[6]",
            rest_weekdays_json="[0]",
            blocked_dates_json="[]",
            updated_at=datetime(2026, 12, 20, 12, 0, 0),
        )
        db.add(local_pref)
        db.commit()

        # 较低 version（即便 updated_at 较晚）必须拒绝
        older = PlanningPreferences(
            user_id=1,
            version=2,
            daily_minutes=30,
            weekend_enabled=False,
            weekend_daily_minutes=0,
            updated_at=datetime(2026, 12, 20, 15, 0, 0),
        )
        assert sync_service.apply_remote_records(db, "planning_preferences", [_record(older, "1")]) == 0
        assert db.get(PlanningPreferences, 1).daily_minutes == 60

        # 较高 version 必须接受
        newer = PlanningPreferences(
            user_id=1,
            version=4,
            daily_minutes=45,
            weekend_enabled=True,
            weekend_daily_minutes=80,
            catchup_weekdays_json="[3,6]",
            rest_weekdays_json="[0]",
            blocked_dates_json='["2026-12-25"]',
            updated_at=datetime(2026, 12, 20, 11, 0, 0),
        )
        assert sync_service.apply_remote_records(db, "planning_preferences", [_record(newer, "1")]) == 1
        got_p = db.get(PlanningPreferences, 1)
        assert got_p.version == 4 and got_p.daily_minutes == 45 and got_p.catchup_weekdays_json == "[3,6]"

        # 提醒单调推进：dismissed 不得被 stale pending/shown 回退
        local_rem = PlanningReminder(
            id="rem-1",
            user_id=1,
            dedupe_key="overdue_rollover:2026-12-20",
            kind="overdue_rollover",
            task_ids_json='["t1"]',
            state="dismissed",
            updated_at=datetime(2026, 12, 20, 9, 0, 0),
        )
        db.add(local_rem)
        db.commit()
        stale_rem = PlanningReminder(
            id="rem-other",
            user_id=1,
            dedupe_key="overdue_rollover:2026-12-20",
            kind="overdue_rollover",
            task_ids_json='["t1"]',
            state="pending",
            updated_at=datetime(2026, 12, 20, 12, 0, 0),
        )
        assert sync_service.apply_remote_records(db, "planning_reminders", [_record(stale_rem, "rem-other")]) == 0
        assert db.query(PlanningReminder).filter_by(dedupe_key="overdue_rollover:2026-12-20").one().state == "dismissed"

        invalidated = PlanningReminder(
            id="rem-inv",
            user_id=1,
            dedupe_key="overdue_rollover:2026-12-20",
            kind="overdue_rollover",
            task_ids_json="[]",
            state="invalidated",
            updated_at=datetime(2026, 12, 20, 9, 5, 0),
        )
        assert sync_service.apply_remote_records(db, "planning_reminders", [_record(invalidated, "rem-inv")]) == 1
        assert db.query(PlanningReminder).filter_by(dedupe_key="overdue_rollover:2026-12-20").one().state == "invalidated"
    finally:
        db.close()
        eng.dispose()


def test_offline_enqueue_daily_task_contains_all_new_columns(db):
    sync_service.debounce_enabled = False
    row = DailyTask(
        id="t-outbox-1",
        user_id=1,
        for_date=date(2026, 12, 21),
        original_date=date(2026, 12, 19),
        stage_id="st-1",
        title="离线入队任务",
        kind="quiz",
        checker="quiz_n",
        fingerprint="fp-out-1",
        estimated_minutes=25,
        locked=True,
        adjustment_source="manual",
        defer_reason="手动调整",
        defer_reason_tags_json='["手动"]',
        updated_at=datetime(2026, 12, 20, 10, 0, 0),
    )
    db.add(row)
    db.commit()
    _enqueue_daily_task(db, row)

    entry = db.query(SyncOutbox).filter_by(table_name="daily_tasks", record_id="t-outbox-1").first()
    assert entry is not None
    payload = json.loads(entry.payload)
    for key in (
        "stage_id",
        "original_date",
        "estimated_minutes",
        "locked",
        "adjustment_source",
        "defer_reason",
        "defer_reason_tags_json",
        "updated_at",
    ):
        assert key in payload, f"missing {key} in outbox payload"
    assert payload["locked"] is True and payload["estimated_minutes"] == 25


def test_completed_collision_never_deleted_and_planning_flag_activates_tables(tmp_path: Path, monkeypatch):
    from src.services.sync import PLANNING_SYNC_TABLES, SYNC_TABLES, _active_sync_tables

    monkeypatch.delenv("ZHISHI_PLANNING_CLOUD_SYNC", raising=False)
    assert _active_sync_tables() == SYNC_TABLES
    monkeypatch.setenv("ZHISHI_PLANNING_CLOUD_SYNC", "1")
    assert _active_sync_tables() == SYNC_TABLES + PLANNING_SYNC_TABLES

    eng, db = _make_session(tmp_path, "coll_done.db")
    try:
        t1 = DailyTask(
            id="t-col-1", user_id=1, for_date=date(2026, 12, 20), title="A", kind="quiz",
            checker="quiz_n", fingerprint="same-done-fp", status="pending",
            updated_at=datetime(2026, 12, 20, 9, 0, 0),
        )
        t2_done = DailyTask(
            id="t-col-2", user_id=1, for_date=date(2026, 12, 22), title="B 已完成", kind="quiz",
            checker="quiz_n", fingerprint="same-done-fp", status="completed",
            completed_at=datetime(2026, 12, 20, 8, 0, 0), evidence_json='{"ok":true}',
            updated_at=datetime(2026, 12, 20, 8, 0, 0),
        )
        db.add_all([t1, t2_done])
        db.commit()

        rec = _record(t1, "t-col-1", updated_at="2026-12-20T12:00:00")
        rec["payload"]["for_date"] = "2026-12-22"
        rec["payload"]["status"] = "completed"
        assert sync_service.apply_remote_records(db, "daily_tasks", [rec]) == 0
        kept = db.get(DailyTask, "t-col-2")
        assert kept is not None and kept.status == "completed" and kept.evidence_json == '{"ok":true}'
    finally:
        db.close()
        eng.dispose()
