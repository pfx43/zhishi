"""生词本插件的 HTTP 接口（``api.route``）。

最终路径都是 ``/api/v1/plugins/english_wordbook/<path>``（前缀由
``registry.mount_routes`` 加）：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | ``/words?limit=&cursor=&status=&q=&sort=`` | 搜索、筛选、排序与游标分页 |
| POST | ``/words/add``, ``/words/update``, ``/words/remove``, ``/words/reopen`` | 生词本增改删与重学 |
| GET/POST | ``/settings`` | 读取或更新每日目标与每日新词上限 |
| GET | ``/stats`` | 每日学习闭环统计 |

``status`` 取值：``all``（默认，全部）/ ``due``（学过且到期）/ ``new``（还没学过）/
``mastered``（已掌握，毕业态）。``due`` 不包含已掌握的词——想重学请用
``english_reopen`` 工具把它放回复习队列（P1-3 的产品决策）。
``limit`` 必须是正整数：``0`` / 负数 / 非数字返回可读错误（``WORDBOOK_LIMIT_INVALID``），
不再静默变成 1 条（P3-7）。``total`` 是**当前过滤条件**下的总数（``status=all`` 时等于
词本总数），页面用 ``total_path`` 显示「共 N 条，已显示前 M 条」。

**未登录契约（重要）**：真实 HTTP 路径下，``/api/v1/*`` 由 ``main.py`` 的
``_auth_guard`` 中间件在路由之前拦截，未登录返回 **HTTP 401**
``{"detail": "未登录"}``，根本到不了本模块的 handler。handler 里
``{ok: false, error}`` 的兜底只在**进程内直接调用 handler**（测试/调试）时可见。

``GET /words`` / ``GET /stats`` 是「真实入口」，会先做懒播种
（``store.ensure_seeded_safely``）：内置插件不走安装生命周期，示例词只能在这里补。
"""

from __future__ import annotations

from typing import Callable

from src.core.errors import AppError
from . import store


def _error(exc: AppError) -> dict:
    return {"ok": False, "error": exc.message, "code": exc.code}


def build_routes(api) -> list[tuple[str, Callable, tuple[str, ...]]]:
    """构造 ``(path, handler, methods)``，由 ``register()`` 逐个 ``api.route``。"""

    def list_words(
        limit: int = 20,
        cursor: str = "",
        status: str = "all",
        q: str = "",
        sort: str = "id",
    ) -> dict:
        """按查询、状态和排序分页列出词卡。"""
        store.ensure_seeded_safely(api)
        try:
            clean_status = store.normalize_status(status)
            words, next_cursor = store.page_words(
                api,
                limit=limit,
                cursor=cursor,
                status=clean_status,
                query=q,
                sort=sort,
            )
            total = store.count_words(api, status=clean_status, query=q)
        except AppError as exc:
            return _error(exc)
        return {
            "ok": True,
            "status": clean_status,
            "words": [
                {**card, "status": store.card_status(card)} for card in words
            ],
            "count": len(words),
            "total": total,
            "next_cursor": next_cursor,
        }

    def get_stats() -> dict:
        """每日学习闭环统计：``{total, due_today, new_today, mastered_today, goal, ...}``。

        ``due_today`` 是历史命名的兼容字段，实际是「学过且到期待复习」的数量。
        """
        store.ensure_seeded_safely(api)
        try:
            data = store.stats_data(api)
        except AppError as exc:
            return _error(exc)
        return {"ok": True, **data}

    def add_word_route(body: dict) -> dict:
        """从阅读/对话的词条浮窗把单词加入生词本（POST /words/add）。"""
        payload = body if isinstance(body, dict) else {}
        word = str(payload.get("word") or "").strip()
        meaning = str(payload.get("meaning") or "").strip()
        if not word or not meaning:
            return {"ok": False, "error": "word 和 meaning 必填"}
        try:
            card, existed = store.add_word(
                api,
                word,
                meaning,
                phonetic=str(payload.get("phonetic") or ""),
                example=str(payload.get("example") or ""),
            )
        except AppError as exc:
            return _error(exc)
        return {
            "ok": True,
            "existed": existed,
            "word": card.get("word", word),
            "meaning": card.get("meaning", meaning),
            "phonetic": card.get("phonetic", ""),
            "example": card.get("example", ""),
        }

    def update_word_route(body: dict) -> dict:
        payload = body if isinstance(body, dict) else {}
        try:
            card = store.update_word(
                api,
                payload.get("word"),
                payload.get("meaning"),
                phonetic=payload.get("phonetic", ""),
                example=payload.get("example", ""),
            )
        except AppError as exc:
            return _error(exc)
        return {"ok": True, "word": card}

    def remove_word_route(body: dict) -> dict:
        payload = body if isinstance(body, dict) else {}
        try:
            card = store.remove_word(api, payload.get("word"))
        except AppError as exc:
            return _error(exc)
        return {"ok": True, "word": card.get("word", "")}

    def reopen_word_route(body: dict) -> dict:
        payload = body if isinstance(body, dict) else {}
        try:
            card = store.reopen_word(api, payload.get("word"))
        except AppError as exc:
            return _error(exc)
        return {"ok": True, "word": card}

    def get_settings() -> dict:
        try:
            return {"ok": True, **store.get_daily_settings(api)}
        except AppError as exc:
            return _error(exc)

    def update_settings(body: dict) -> dict:
        payload = body if isinstance(body, dict) else {}
        try:
            settings = store.set_daily_settings(
                api, goal=payload.get("goal"), new_limit=payload.get("new_limit")
            )
        except AppError as exc:
            return _error(exc)
        return {"ok": True, **settings}

    return [
        ("/words", list_words, ("GET",)),
        ("/words/add", add_word_route, ("POST",)),
        ("/words/update", update_word_route, ("POST",)),
        ("/words/remove", remove_word_route, ("POST",)),
        ("/words/reopen", reopen_word_route, ("POST",)),
        ("/settings", get_settings, ("GET",)),
        ("/settings", update_settings, ("POST",)),
        ("/stats", get_stats, ("GET",)),
    ]
