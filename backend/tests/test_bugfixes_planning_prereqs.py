"""三项既有后端缺陷回归测试：
1. 全库错题复测跳过 filter 过滤（quiz.py:267）；
2. 云端 /tasks/today 换日口径与 schema 字段对齐（tasks.py）；
3. 针对训练会话复用未按 report_id 隔离（learning.py）。
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.api import learning as learning_api
from src.api import tasks as tasks_api
from src.core.database import get_db
from src.models import GlobalQuestion, QuestionProvenance, QuestionRef, QuizSession, TrainingPlan
from src.services import cloud_read
from src.services.quiz import quiz_service
from src.services import task as task_service


def test_full_library_wrong_filter_does_not_leak_correct_questions(db):
    q_wrong = GlobalQuestion(id="q_wrong", content_hash="h-w", stem="错题", question_type="single_choice", answer="A")
    q_right = GlobalQuestion(id="q_right", content_hash="h-r", stem="对题", question_type="single_choice", answer="B")
    q_unk = GlobalQuestion(id="q_unk", content_hash="h-u", stem="不会", question_type="single_choice", answer="C")
    db.add_all([q_wrong, q_right, q_unk])
    db.add_all([
        QuestionProvenance(document_id="doc_test", question_id="q_wrong"),
        QuestionProvenance(document_id="doc_test", question_id="q_right"),
        QuestionProvenance(document_id="doc_test", question_id="q_unk"),
    ])
    db.add_all([
        QuestionRef(document_id="doc_test", question_id="q_wrong", attempt_count=1, last_status="wrong"),
        QuestionRef(document_id="doc_test", question_id="q_right", attempt_count=1, last_status="correct"),
        QuestionRef(document_id="doc_test", question_id="q_unk", attempt_count=1, last_status="unknown"),
    ])
    db.commit()

    wrong_ids = quiz_service._candidate_ids(db, document_id=None, group_id=None, filter_mode="wrong")
    assert wrong_ids == ["q_wrong"]

    unk_ids = quiz_service._candidate_ids(db, document_id=None, group_id=None, filter_mode="unknown")
    assert unk_ids == ["q_unk"]

    both_ids = quiz_service._candidate_ids(db, document_id=None, group_id=None, filter_mode="wrong_or_unknown")
    assert set(both_ids) == {"q_wrong", "q_unk"}


def test_cloud_tasks_today_uses_study_day_boundary_and_schema_fields(db, monkeypatch):
    app = FastAPI()
    app.include_router(tasks_api.router)
    app.dependency_overrides[get_db] = lambda: db

    # 模拟东八区凌晨 02:00 → 任务日仍应是 2026-12-19，而不是自然日 2026-12-20
    fixed_local = datetime(2026, 12, 20, 2, 0, tzinfo=timezone(timedelta(hours=8)))
    monkeypatch.setattr(task_service, "_now_task_local", lambda: fixed_local)

    seen_dates: list[str | None] = []

    def _fake_list_tasks(_db, for_date=None):
        seen_dates.append(for_date)
        return [
            {
                "id": "t-cloud-1",
                "for_date": "2026-12-19",
                "title": "云端刷题",
                "kind": "quiz",
                "status": "pending",
                "payload": {"need": 5},
                "checker": "quiz_n",
                "due_at": "2026-12-20T04:00:00",
                "expired_at": None,
            }
        ]

    monkeypatch.setattr(cloud_read, "list_tasks", _fake_list_tasks)
    monkeypatch.setattr(cloud_read, "get_goal", lambda _db: {"id": "g1", "text": "目标", "status": "active"})

    with TestClient(app) as client:
        resp = client.get("/api/v1/tasks/today")
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert seen_dates == ["2026-12-19"]
        assert data["tasks"][0]["payload"] == {"need": 5}
        assert data["tasks"][0]["action"] == "去刷题"
        assert data["tasks"][0]["due_at"].startswith("2026-12-20T04:00:00")


def test_targeted_training_reuse_isolated_by_report_id(db, monkeypatch):
    app = FastAPI()
    app.include_router(learning_api.router)
    app.dependency_overrides[get_db] = lambda: db

    s1 = QuizSession(id="sess-r1", title="报告1训练", status="active")
    db.add(s1)
    db.add(QuestionRef(document_id="doc_test", question_id="q_test_1", attempt_count=1, last_status="wrong"))
    db.add(TrainingPlan(id="tp-1", quiz_session_id="sess-r1", report_id="report-1", weak_tags_json="[]", question_ids_json="[]"))
    db.commit()

    monkeypatch.setattr(learning_api, "_weak_tags", lambda *args, **kwargs: [])
    with TestClient(app) as client:
        same = client.post("/api/v1/training/targeted/start", json={"report_id": "report-1", "force_new": False})
        assert same.status_code == 200, same.text
        assert same.json()["session"]["id"] == "sess-r1"

        other = client.post("/api/v1/training/targeted/start", json={"report_id": "report-2", "force_new": False})
        assert other.status_code == 200, other.text
        assert other.json()["session"]["id"] != "sess-r1"
        assert other.json()["report_id"] == "report-2"
