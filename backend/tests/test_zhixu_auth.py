"""zhixu 认证代理的回归测试。

全部走 ``httpx.MockTransport``，不真连 zhixu（也不联网）：
- ``ZhixuClient`` 单测：form-data / JSON 形态、路径前缀、错误翻译
- ``/api/v1/auth/zhixu/*`` 接口：存凭据 + 建本地会话 + 本地登录不受影响
"""

from __future__ import annotations

import asyncio
import json
import uuid
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from src.api import auth as auth_api
from src.core.config import config
from src.core.database import (
    SessionLocal,
    current_user_key,
    default_engine,
    get_db,
)
from src.core.errors import AppError
from src.core.user_context import account_key_for_email
from src.core.zhixu_client import ZhixuClient, ZhixuError
from src.models import AuthUser, ZhixuAccount
from src.services import auth as auth_service


# ---- 工具 ----


def _client(handler, base_url: str = "http://zhixu.test") -> ZhixuClient:
    """带 MockTransport 的客户端（不联网）。"""
    transport = httpx.MockTransport(handler)
    return ZhixuClient(base_url, 5.0, client=httpx.AsyncClient(transport=transport))


def _run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def _reset_login_failures():
    """登录限流是模块级字典，用例之间要清干净。"""
    auth_service._FAILS.clear()
    yield
    auth_service._FAILS.clear()


@pytest.fixture()
def api(db, isolate_login_background, monkeypatch):
    """最小 FastAPI 应用：只挂 auth 路由，db 依赖指向测试会话。"""
    from src.services import captcha as _captcha

    monkeypatch.setattr(_captcha, "verify_challenge", lambda *a, **k: (True, ""))

    async def _no_cloud_captcha(*_a, **_k):
        return False

    monkeypatch.setattr(auth_api, "_upstream_register_captcha_enabled", _no_cloud_captcha)
    app = FastAPI()
    app.include_router(auth_api.router)

    @app.exception_handler(AppError)
    async def _app_error_handler(request, exc: AppError):  # noqa: ARG001
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    def _override_db():
        yield db

    app.dependency_overrides[get_db] = _override_db

    with TestClient(app) as client:
        yield client


def _use_transport(monkeypatch, handler, base_url: str = "http://zhixu.test") -> None:
    """把 api 层造客户端的地方换成 MockTransport 版本。"""
    monkeypatch.setattr(
        auth_api, "_zhixu_client", lambda: _client(handler, base_url), raising=True
    )


# ---- ZhixuClient ----


def test_login_posts_form_data():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["ctype"] = request.headers.get("content-type", "")
        seen["form"] = parse_qs(request.content.decode())
        return httpx.Response(200, json={"access_token": "tok-1", "token_type": "bearer"})

    data = _run(_client(handler).login("a@b.com", "pw123456"))

    assert data["access_token"] == "tok-1"
    assert seen["url"] == "http://zhixu.test/api/v1/auth/token"
    assert "application/x-www-form-urlencoded" in seen["ctype"]
    assert seen["form"]["username"] == ["a@b.com"]
    assert seen["form"]["password"] == ["pw123456"]
    assert seen["form"]["grant_type"] == ["password"]


def test_register_and_send_code_use_json():
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(
            {
                "url": str(request.url),
                "ctype": request.headers.get("content-type", ""),
                "body": request.content.decode(),
            }
        )
        return httpx.Response(200, json={"ok": True})

    client = _client(handler)
    _run(client.send_verification("a@b.com"))
    _run(client.register("a@b.com", "pw123456", "123456"))

    assert seen[0]["url"] == "http://zhixu.test/api/v1/auth/send-verification"
    assert "application/json" in seen[0]["ctype"]
    assert json.loads(seen[0]["body"]) == {"email": "a@b.com"}

    assert seen[1]["url"] == "http://zhixu.test/api/v1/auth/register"
    assert "application/json" in seen[1]["ctype"]
    payload = json.loads(seen[1]["body"])
    assert payload["email"] == "a@b.com"
    assert payload["password"] == "pw123456"
    assert payload["verification_code"] == "123456"
    # zhixu 注册第一步就校验成年确认，缺了就 422 ADULT_CONFIRM_REQUIRED
    assert payload["confirmed_adult"] is True


def test_register_respects_confirmed_adult_false():
    """调用方明确传 False 时不能替用户默认同意。"""
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content.decode()))
        return httpx.Response(200, json={"ok": True})

    _run(_client(handler).register("a@b.com", "pw123456", "123456", confirmed_adult=False))
    assert "confirmed_adult" not in seen[0]


def test_me_sends_bearer_token():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"email": "a@b.com", "id": 7})

    data = _run(_client(handler).me("jwt-abc"))

    assert data["email"] == "a@b.com"
    assert seen["url"] == "http://zhixu.test/api/v1/auth/users/me"
    assert seen["auth"] == "Bearer jwt-abc"


def test_request_adds_api_prefix_once():
    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        return httpx.Response(200, json={})

    client = _client(handler)
    _run(client.request("POST", "/sync/push"))
    _run(client.request("GET", "sync/status"))
    _run(client.request("GET", "/api/v1/sync/status"))

    assert urls == [
        "http://zhixu.test/api/v1/sync/push",
        "http://zhixu.test/api/v1/sync/status",
        "http://zhixu.test/api/v1/sync/status",
    ]


def test_base_url_trailing_slash_and_default():
    assert ZhixuClient("http://host:8000/").base_url == "http://host:8000"
    assert ZhixuClient("").base_url == "http://127.0.0.1:8765"
    assert ZhixuClient("http://host", "not-a-number").timeout == 15.0


def test_error_body_detail_is_extracted():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"detail": "用户名或密码错误"})

    with pytest.raises(ZhixuError) as excinfo:
        _run(_client(handler).login("a@b.com", "bad"))
    assert excinfo.value.status_code == 401
    assert excinfo.value.detail == "用户名或密码错误"


def test_validation_error_list_is_flattened():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            422, json={"detail": [{"loc": ["body", "email"], "msg": "邮箱格式不对"}]}
        )

    with pytest.raises(ZhixuError) as excinfo:
        _run(_client(handler).send_verification("nope"))
    assert excinfo.value.status_code == 422
    assert "邮箱格式不对" in excinfo.value.detail


def test_network_error_maps_to_502():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(ZhixuError) as excinfo:
        _run(_client(handler).login("a@b.com", "pw"))
    assert excinfo.value.status_code == 502
    assert "无法连接 zhixu" in excinfo.value.detail


def test_timeout_maps_to_504():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("too slow", request=request)

    with pytest.raises(ZhixuError) as excinfo:
        _run(_client(handler).login("a@b.com", "pw"))
    assert excinfo.value.status_code == 504
    assert "超时" in excinfo.value.detail


# ---- /api/v1/auth/zhixu/* 接口 ----


def test_zhixu_public_paths_cover_all_endpoints():
    paths = auth_api.zhixu_public_paths()
    for path in (
        "/api/v1/auth/zhixu/status",
        "/api/v1/auth/zhixu/login",
        "/api/v1/auth/zhixu/register",
        "/api/v1/auth/zhixu/send-code",
    ):
        assert path in paths


def test_zhixu_login_saves_account_and_creates_session(api, db, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://zhixu.test/api/v1/auth/token"
        return httpx.Response(200, json={"access_token": "tok-1", "token_type": "bearer"})

    _use_transport(monkeypatch, handler)

    resp = api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": "u@example.com", "password": "pw123456"},
    )

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["ok"] is True
    assert body["zhixu"] is True
    assert body["email"] == "u@example.com"
    assert body["base_url"] == "http://zhixu.test"

    # 1) 凭据落库
    account = db.query(ZhixuAccount).one()
    assert account.email == "u@example.com"
    assert account.access_token == "tok-1"
    assert account.base_url == "http://zhixu.test"
    assert account.user_id == 1

    # 2) 本地会话可用（前端 AuthContext 走的还是这个 Cookie）
    session_token = resp.cookies.get(auth_service.SESSION_COOKIE)
    assert session_token
    user = auth_service.resolve_session(db, session_token)
    assert user is not None
    assert user.username == "u@example.com"
    assert db.query(AuthUser).count() == 1


def test_zhixu_login_upserts_single_row(api, db, monkeypatch):
    tokens = iter(["tok-1", "tok-2"])

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/auth/users/me":
            return httpx.Response(200, json={"id": 7})
        if request.url.path == "/api/v1/auth/gateway-key":
            token = request.headers["authorization"].removeprefix("Bearer ")
            return httpx.Response(
                200,
                json={"api_key": f"sk-zhixu-{token}", "llm_base_url": "http://zhixu.test/v1"},
            )
        assert request.url.path == "/api/v1/auth/token"
        return httpx.Response(200, json={"access_token": next(tokens)})

    _use_transport(monkeypatch, handler)

    for _ in range(2):
        resp = api.post(
            "/api/v1/auth/zhixu/login",
            json={"username": "u@example.com", "password": "pw123456"},
        )
        assert resp.status_code == 200, resp.text

    rows = db.query(ZhixuAccount).all()
    assert len(rows) == 1
    assert rows[0].access_token == "tok-2"
    assert rows[0].api_key == "sk-zhixu-tok-2"
    # 本地账号也只建一个
    assert db.query(AuthUser).count() == 1


def test_zhixu_login_keeps_existing_local_account(api, db, monkeypatch):
    """已有本地账号时，云端登录不改本地账号（单机模式不被破坏）。"""
    local = auth_service.create_user(db, "owner", "local-pw")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"access_token": "tok-1"})

    _use_transport(monkeypatch, handler)

    resp = api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": "u@example.com", "password": "pw123456"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["username"] == "owner"

    user = auth_service.resolve_session(db, resp.cookies.get(auth_service.SESSION_COOKIE))
    assert user is not None and user.id == local.id
    assert db.query(AuthUser).count() == 1


def test_zhixu_login_bad_password_returns_400(api, db, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"detail": "Incorrect username or password"})

    _use_transport(monkeypatch, handler)

    resp = api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": "u@example.com", "password": "wrong"},
    )

    assert resp.status_code == 400
    assert resp.json()["detail"] == "邮箱或密码错误"
    assert db.query(ZhixuAccount).count() == 0
    assert not resp.cookies.get(auth_service.SESSION_COOKIE)


def test_zhixu_login_without_token_returns_502(api, db, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"token_type": "bearer"})

    _use_transport(monkeypatch, handler)

    resp = api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": "u@example.com", "password": "pw123456"},
    )
    assert resp.status_code == 502
    assert "access_token" in resp.json()["detail"]
    assert db.query(ZhixuAccount).count() == 0


def test_zhixu_login_network_error_returns_502(api, db, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    _use_transport(monkeypatch, handler)

    resp = api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": "u@example.com", "password": "pw123456"},
    )
    assert resp.status_code == 502
    assert "无法连接 zhixu" in resp.json()["detail"]


def test_zhixu_register_and_send_code(api, monkeypatch):
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, json={"id": 7, "email": "new@example.com"})

    _use_transport(monkeypatch, handler)

    code = api.post("/api/v1/auth/zhixu/send-code", json={"email": "new@example.com"})
    assert code.status_code == 200, code.text
    assert code.json()["ok"] is True

    reg = api.post(
        "/api/v1/auth/zhixu/register",
        json={
            "email": "new@example.com",
            "password": "pw123456",
            "verification_code": "123456",
        },
    )
    assert reg.status_code == 200, reg.text
    assert reg.json()["email"] == "new@example.com"
    assert reg.json()["user"]["id"] == 7

    assert seen == [
        "http://zhixu.test/api/v1/auth/send-verification",
        "http://zhixu.test/api/v1/auth/register",
    ]


def test_zhixu_phone_register_maps_to_placeholder_email(api, monkeypatch):
    """手机号注册：云端约定 <号码>@phone.local，发码仍直传手机号。"""
    bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(
            {"url": str(request.url), "json": json.loads(request.content.decode())}
        )
        return httpx.Response(
            200, json={"id": 9, "email": "13800138000@phone.local"}
        )

    _use_transport(monkeypatch, handler)

    code = api.post("/api/v1/auth/zhixu/send-code", json={"email": "13800138000"})
    assert code.status_code == 200, code.text
    assert code.json()["email"] == "13800138000"

    reg = api.post(
        "/api/v1/auth/zhixu/register",
        json={
            "email": "13800138000",
            "password": "pw123456",
            "verification_code": "123456",
        },
    )
    assert reg.status_code == 200, reg.text
    assert reg.json()["email"] == "13800138000"
    assert reg.json()["login_ticket"]

    assert bodies[0]["json"] == {"email": "13800138000"}
    assert bodies[1]["json"]["email"] == "13800138000@phone.local"


def test_zhixu_register_surfaces_zhixu_detail(api, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"detail": "验证码错误或已过期"})

    _use_transport(monkeypatch, handler)

    resp = api.post(
        "/api/v1/auth/zhixu/register",
        json={
            "email": "new@example.com",
            "password": "pw123456",
            "verification_code": "000000",
        },
    )
    assert resp.status_code == 400
    assert resp.json()["detail"] == "验证码错误或已过期"


def test_zhixu_status_reports_account(api, db, monkeypatch):
    before = api.get("/api/v1/auth/zhixu/status")
    assert before.status_code == 200, before.text
    payload = before.json()
    assert payload["configured"] is True
    assert payload["logged_in"] is False
    assert payload["email"] is None
    assert payload["base_url"]  # 默认 http://127.0.0.1:8765

    def handler(request: httpx.Request) -> httpx.Response:
        # 登录后的 bootstrap 会先 pull：返回空结果，别让 401 触发「被踢」标记
        # （pull 现在也会在 401 时标记账号失效）
        if "/sync/pull" in str(request.url):
            return httpx.Response(
                200, json={"server_time": "2026-01-01T00:00:00Z", "tables": {}}
            )
        return httpx.Response(200, json={"access_token": "tok-1"})

    _use_transport(monkeypatch, handler)
    # 同步服务自己也建客户端，登录后的 bootstrap 会 pull → 一并 mock 掉
    from src.services import sync as sync_mod

    monkeypatch.setattr(
        sync_mod, "_make_client", lambda: _client(handler, base_url="http://zhixu.test"),
        raising=False,
    )
    assert (
        api.post(
            "/api/v1/auth/zhixu/login",
            json={"username": "u@example.com", "password": "pw123456"},
        ).status_code
        == 200
    )

    after = api.get("/api/v1/auth/zhixu/status").json()
    assert after["logged_in"] is True
    assert after["email"] == "u@example.com"
    assert after["account_base_url"] == "http://zhixu.test"
    # 当前配置地址 ≠ 登录时用的地址 → 提示需要重新登录
    assert after["stale"] is True


def test_local_login_still_works(api, db):
    """回归：本地 setup/login/logout 完全没变（单机模式）。"""
    setup = api.post(
        "/api/v1/auth/setup", json={"username": "owner", "password": "local-pw"}
    )
    assert setup.status_code == 200, setup.text
    assert setup.cookies.get(auth_service.SESSION_COOKIE)

    login = api.post(
        "/api/v1/auth/login", json={"username": "owner", "password": "local-pw"}
    )
    assert login.status_code == 200, login.text
    assert login.json()["username"] == "owner"

    bad = api.post(
        "/api/v1/auth/login", json={"username": "owner", "password": "nope"}
    )
    assert bad.status_code == 401

    logout = api.post("/api/v1/auth/logout")
    assert logout.status_code == 200
    assert db.query(ZhixuAccount).count() == 0


# ---- 账号切换保护 / 登出后可重登（生产同款 LazySession） ----


@pytest.fixture()
def lazy_api(isolate_login_background, monkeypatch):
    """最小 FastAPI 应用，但 get_db 用生产同款延迟绑定会话（登录切库后写账号库）。"""
    from src.services import captcha as _captcha

    monkeypatch.setattr(_captcha, "verify_challenge", lambda *a, **k: (True, ""))

    async def _no_cloud_captcha(*_a, **_k):
        return False

    monkeypatch.setattr(auth_api, "_upstream_register_captcha_enabled", _no_cloud_captcha)
    app = FastAPI()
    app.include_router(auth_api.router)

    @app.exception_handler(AppError)
    async def _app_error_handler(request, exc: AppError):  # noqa: ARG001
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    with TestClient(app) as client:
        yield client


def _unique_email() -> str:
    return f"u-{uuid.uuid4().hex[:10]}@example.com"


def _account_db_counts(key: str) -> tuple[int, int]:
    """返回账号库里的 (会话数, 云端凭据数)。"""
    import sqlite3

    con = sqlite3.connect(config.user_dir(key) / "zhishi.db")
    try:
        sessions = con.execute("SELECT COUNT(*) FROM auth_sessions").fetchone()[0]
        accounts = con.execute("SELECT COUNT(*) FROM zhixu_accounts").fetchone()[0]
        return int(sessions), int(accounts)
    finally:
        con.close()


def _ok_handler(request: httpx.Request) -> httpx.Response:
    if request.url.path == "/api/v1/auth/users/me":
        return httpx.Response(200, json={"id": 7})
    if request.url.path == "/api/v1/auth/gateway-key":
        return httpx.Response(200, json={"api_key": "sk-test", "llm_base_url": "http://zhixu.test/v1"})
    return httpx.Response(200, json={"access_token": "tok-1"})


def test_logout_is_public_and_works_without_cookie(db):  # noqa: ARG001 - 建表
    from src.main import _PUBLIC_API, app as main_app

    assert "/api/v1/auth/logout" in _PUBLIC_API
    client = TestClient(main_app)
    resp = client.post("/api/v1/auth/logout")
    assert resp.status_code == 200, resp.text
    assert resp.json()["ok"] is True


def test_zhixu_login_ignores_stale_session_when_cookie_missing(lazy_api, db, monkeypatch):
    """库里有旧账号未过期会话、但请求没带 Cookie：不能被 409 永久锁死。"""
    stale = auth_service.create_user(db, "啊噗a", "pw123456")
    auth_service.create_session(db, stale)
    email = _unique_email()
    _use_transport(monkeypatch, _ok_handler)

    resp = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )

    assert resp.status_code == 200, resp.text
    assert current_user_key() == account_key_for_email(email)
    token = resp.cookies.get(auth_service.SESSION_COOKIE)
    assert token
    with SessionLocal() as current:
        assert auth_service.resolve_session(current, token) is not None


def test_logout_then_relogin_works_and_clears_device_sessions(lazy_api, db, monkeypatch):
    """退出登录后清当前库 + 匿名设备库会话，随后同账号可立即重新登录。"""
    stale = auth_service.create_user(db, "啊噗a", "pw123456")
    stale_token = auth_service.create_session(db, stale)
    email = _unique_email()
    _use_transport(monkeypatch, _ok_handler)

    first = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )
    assert first.status_code == 200, first.text
    key = account_key_for_email(email)
    assert current_user_key() == key

    out = lazy_api.post("/api/v1/auth/logout")
    assert out.status_code == 200, out.text
    assert current_user_key() is None

    with Session(bind=default_engine()) as device_db:
        assert auth_service.resolve_session(device_db, stale_token) is None
    assert _account_db_counts(key) == (0, 0)

    again = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )
    assert again.status_code == 200, again.text
    assert current_user_key() == key


def test_logout_without_cookie_clears_stale_account_state(lazy_api, db, monkeypatch):  # noqa: ARG001
    """浏览器丢了 Cookie 时仍能调 logout 清掉账号库残留并切回匿名库。"""
    email = _unique_email()
    _use_transport(monkeypatch, _ok_handler)
    login = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )
    assert login.status_code == 200, login.text
    key = account_key_for_email(email)
    assert current_user_key() == key

    lazy_api.cookies.clear()
    out = lazy_api.post("/api/v1/auth/logout")
    assert out.status_code == 200, out.text
    assert current_user_key() is None
    assert _account_db_counts(key) == (0, 0)

    relogin = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )
    assert relogin.status_code == 200, relogin.text


def test_zhixu_login_still_blocks_switching_with_active_session(lazy_api, db, monkeypatch):  # noqa: ARG001
    """有效登录态还在时，直接登录另一个账号仍返回 409（保护不退化）。"""
    email_a = _unique_email()
    email_b = _unique_email()
    _use_transport(monkeypatch, _ok_handler)
    first = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email_a, "password": "pw123456"},
    )
    assert first.status_code == 200, first.text
    key_a = account_key_for_email(email_a)
    assert current_user_key() == key_a

    called: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        called.append(str(request.url))
        return _ok_handler(request)

    _use_transport(monkeypatch, handler)
    second = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email_b, "password": "pw123456"},
    )

    assert second.status_code == 409
    assert "退出登录" in second.json()["detail"]
    assert current_user_key() == key_a
    assert called == []


def test_zhixu_login_blocks_switching_over_active_local_session(lazy_api, db, monkeypatch):
    """匿名库里有有效设备级本地会话时，切云端账号仍要先退出登录；退出后可重登。"""
    auth_service.create_user(db, "啊噗a", "pw123456")
    local_login = lazy_api.post(
        "/api/v1/auth/login",
        json={"username": "啊噗a", "password": "pw123456"},
    )
    assert local_login.status_code == 200, local_login.text

    email = _unique_email()
    called: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        called.append(str(request.url))
        return _ok_handler(request)

    _use_transport(monkeypatch, handler)
    blocked = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )
    assert blocked.status_code == 409
    assert current_user_key() is None
    assert called == []

    out = lazy_api.post("/api/v1/auth/logout")
    assert out.status_code == 200, out.text
    allowed = lazy_api.post(
        "/api/v1/auth/zhixu/login",
        json={"username": email, "password": "pw123456"},
    )
    assert allowed.status_code == 200, allowed.text
    assert current_user_key() == account_key_for_email(email)


def test_logout_origin_without_host_is_rejected():
    from starlette.requests import Request

    def _req(headers: list[tuple[bytes, bytes]]) -> Request:
        return Request({"type": "http", "method": "POST", "path": "/", "headers": headers})

    assert auth_api._logout_origin_ok(_req([(b"origin", b"http://evil.test")])) is False
    assert (
        auth_api._logout_origin_ok(
            _req([(b"origin", b"http://localhost:5173"), (b"host", b"localhost:5173")])
        )
        is True
    )


def test_logout_rejects_cross_site_request(lazy_api, db):  # noqa: ARG001 - 建表
    resp = lazy_api.post(
        "/api/v1/auth/logout",
        headers={"origin": "http://evil.test", "sec-fetch-site": "cross-site"},
    )
    assert resp.status_code == 403
