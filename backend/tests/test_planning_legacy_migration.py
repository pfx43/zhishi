"""真实老库热升级迁移测试：拷贝 data/zhishi.db 到临时目录（绝不碰原文件）验证无痛升级。"""

from __future__ import annotations

import shutil
import sqlite3
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

from src.api import planning as planning_api
from src.core.database import _init_engine, get_db
from src.services import planning as planning_service
from src.services import planning_scheduler

_REPO_LEGACY_DB = Path(__file__).resolve().parents[2] / "data" / "zhishi.db"
_EXPECTED_NEW_TASK_COLS = {
    "stage_id",
    "original_date",
    "estimated_minutes",
    "locked",
    "adjustment_source",
    "defer_reason",
    "defer_reason_tags_json",
    "updated_at",
}
_EXPECTED_NEW_TABLES = {
    "planning_preferences",
    "planning_previews",
    "planning_idempotency_keys",
    "planning_reminders",
}


def _upgrade_and_verify(db_path: Path, monkeypatch) -> None:
    eng = create_engine(f"sqlite:///{db_path.as_posix()}", connect_args={"check_same_thread": False})
    try:
        before_tables = set(inspect(eng).get_table_names())
        before_count = 0
        if "daily_tasks" in before_tables:
            with eng.connect() as conn:
                before_count = int(conn.exec_driver_sql("SELECT COUNT(*) FROM daily_tasks").scalar() or 0)

        _init_engine(eng)

        insp = inspect(eng)
        after_tables = set(insp.get_table_names())
        assert _EXPECTED_NEW_TABLES.issubset(after_tables)
        cols = {c["name"] for c in insp.get_columns("daily_tasks")}
        assert _EXPECTED_NEW_TASK_COLS.issubset(cols)

        with eng.connect() as conn:
            after_count = int(conn.exec_driver_sql("SELECT COUNT(*) FROM daily_tasks").scalar() or 0)
        assert after_count == before_count

        Session = sessionmaker(bind=eng, autocommit=False, autoflush=False)
        session = Session()
        try:
            monkeypatch.setattr(planning_scheduler, "trigger_future_plan_async", lambda **kwargs: False)
            app = FastAPI()
            app.include_router(planning_api.router)
            app.dependency_overrides[get_db] = lambda: session
            today = date.today()
            with TestClient(app) as client:
                prefs = client.get("/api/v1/planning/preferences")
                assert prefs.status_code == 200, prefs.text
                plan = client.get(f"/api/v1/planning/plan?from={today - timedelta(days=7)}&to={today + timedelta(days=7)}")
                assert plan.status_code == 200, plan.text
                rems = client.get("/api/v1/planning/reminders")
                assert rems.status_code == 200, rems.text
        finally:
            session.close()
    finally:
        eng.dispose()


def test_synthetic_legacy_daily_tasks_upgrades_cleanly(tmp_path: Path, monkeypatch):
    db_path = tmp_path / "legacy_synthetic.db"
    conn = sqlite3.connect(db_path)
    conn.execute(
        """
        CREATE TABLE daily_tasks (
            id VARCHAR(36) PRIMARY KEY,
            user_id INTEGER NOT NULL DEFAULT 1,
            goal_id VARCHAR(36),
            for_date DATE NOT NULL,
            title VARCHAR(200) NOT NULL,
            description TEXT,
            kind VARCHAR(20) NOT NULL,
            payload_json TEXT NOT NULL DEFAULT '{}',
            checker VARCHAR(32) NOT NULL,
            fingerprint VARCHAR(64) NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            href VARCHAR(500),
            due_at DATETIME,
            completed_at DATETIME,
            expired_at DATETIME,
            evidence_json TEXT,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, for_date, fingerprint)
        )
        """
    )
    conn.execute(
        "INSERT INTO daily_tasks (id, user_id, for_date, title, kind, checker, fingerprint, status) "
        "VALUES ('old-1', 1, '2026-12-10', '旧库任务', 'quiz', 'quiz_n', 'fp-old-1', 'pending')"
    )
    conn.commit()
    conn.close()

    _upgrade_and_verify(db_path, monkeypatch)

    # 确认旧任务保留且新列具备安全默认值
    conn = sqlite3.connect(db_path)
    row = conn.execute(
        "SELECT title, estimated_minutes, locked, adjustment_source, defer_reason_tags_json "
        "FROM daily_tasks WHERE id = 'old-1'"
    ).fetchone()
    conn.close()
    assert row == ("旧库任务", 20, 0, "none", "[]")


def test_real_repo_data_zhishi_db_copy_upgrades_cleanly(tmp_path: Path, monkeypatch):
    if not _REPO_LEGACY_DB.is_file():
        pytest.skip("data/zhishi.db 不存在，跳过真实老库拷贝升级测试")
    copy_path = tmp_path / "zhishi_copy.db"
    shutil.copy2(_REPO_LEGACY_DB, copy_path)
    _upgrade_and_verify(copy_path, monkeypatch)
