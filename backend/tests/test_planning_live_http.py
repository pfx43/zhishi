"""真实 FastAPI/Uvicorn 子进程端到端 HTTP 冒烟测试（无 Mock 路由，完整中间件与鉴权链路）。"""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import httpx
import pytest


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_real_uvicorn_planning_endpoints_end_to_end(tmp_path: Path):
    port = _free_port()
    cfg = tmp_path / "live_config.yml"
    cfg.write_text(
        "\n".join(
            [
                f"database_url: sqlite:///{(tmp_path / 'live.db').as_posix()}",
                f"storage_dir: {(tmp_path / 'storage').as_posix()}",
                f"image_base_dir: {(tmp_path / 'images').as_posix()}",
                "max_concurrency: 1",
                "",
            ]
        ),
        encoding="utf-8",
    )
    env = {
        **os.environ,
        "ZHISHI_CONFIG": str(cfg),
        "ZHISHI_DESKTOP": "1",
        "ZHISHI_PORT": str(port),
    }
    backend_dir = Path(__file__).resolve().parents[1]
    log_file = tmp_path / "uvicorn.log"
    log_handle = log_file.open("wb")
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "src.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=str(backend_dir),
        env=env,
        stdout=log_handle,
        stderr=subprocess.STDOUT,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        ready = False
        for _ in range(60):
            if proc.poll() is not None:
                log_handle.flush()
                out = log_file.read_text(encoding="utf-8", errors="replace")
                pytest.fail(f"uvicorn exited early:\n{out}")
            try:
                r = httpx.get(f"{base}/health", timeout=1.0, trust_env=False)
                if r.status_code == 200:
                    ready = True
                    break
            except httpx.HTTPError:
                pass
            time.sleep(0.25)
        assert ready, "uvicorn did not become healthy in time"

        with httpx.Client(base_url=base, timeout=15.0, trust_env=False) as client:
            today = date.today()
            # 1) 未登录必须 401
            unauth = client.get(f"/api/v1/planning/plan?from={today}&to={today + timedelta(days=3)}")
            assert unauth.status_code == 401

            # 2) 初始化并登录本地会话
            setup = client.post("/api/v1/auth/setup", json={"username": "qa_user", "password": "qa_password123"})
            assert setup.status_code == 200, setup.text

            # 3) 读取偏好并保存（允许 daily_minutes=45，JS 0=周日休息，6=周六缓冲）
            prefs = client.get("/api/v1/planning/preferences")
            assert prefs.status_code == 200, prefs.text
            ver = prefs.json()["version"]
            saved = client.put(
                "/api/v1/planning/preferences",
                json={
                    "daily_minutes": 45,
                    "weekend_enabled": True,
                    "weekend_daily_minutes": 80,
                    "catchup_weekdays": [6],
                    "rest_weekdays": [0],
                    "blocked_dates": [],
                    "timezone": "Asia/Shanghai",
                    "expected_version": ver,
                },
            )
            assert saved.status_code == 200 and saved.json()["version"] == ver + 1

            # 4) 读取排期 + 提醒
            plan = client.get(f"/api/v1/planning/plan?from={today - timedelta(days=2)}&to={today + timedelta(days=7)}")
            assert plan.status_code == 200, plan.text
            assert len(plan.json()["days"]) == 10
            rems = client.get("/api/v1/planning/reminders")
            assert rems.status_code == 200 and rems.json()["items"] == []

            # 5) 预览 → 读取 → 拒绝流程
            prev = client.post(
                "/api/v1/planning/preview",
                json={
                    "mode": "reschedule",
                    "from": (today - timedelta(days=2)).isoformat(),
                    "to": (today + timedelta(days=7)).isoformat(),
                    "expected_version": saved.json()["version"],
                },
                headers={"Idempotency-Key": "live-http-prev-1"},
            )
            assert prev.status_code == 200, prev.text
            pid = prev.json()["id"]
            assert client.get(f"/api/v1/planning/preview/{pid}").status_code == 200
            rej = client.post(f"/api/v1/planning/preview/{pid}/reject")
            assert rej.status_code == 200 and rej.json()["status"] == "rejected"

            # 6) 无效游标必须 400
            bad_cursor = client.get("/api/v1/planning/reminders?cursor=oops")
            assert bad_cursor.status_code == 400
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        log_handle.close()
