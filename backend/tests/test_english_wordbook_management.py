"""英语生词本页面查询与词条编辑接口依赖的存储行为。"""

from __future__ import annotations

from src.plugins.api import PluginAPI
from src.plugins.builtin.english.wordbook import store


def _api(monkeypatch):
    monkeypatch.setattr("src.core.database.current_user_key", lambda: "wordbook-user")
    return PluginAPI("english", permissions=["plugin_data"])


def test_update_word_changes_content_and_preserves_review_progress(db, monkeypatch):
    api = _api(monkeypatch)
    card, _ = store.add_word(api, "benefit", "益处", phonetic="/ˈbenɪfɪt/")
    card["reviews"] = 3
    card["due_at"] = "2099-01-01T00:00:00+00:00"
    api.data.set(store.NAMESPACE, store.record_id_for("benefit"), card)

    updated = store.update_word(api, "benefit", "好处；有益于", example="Reading benefits everyone.")

    assert updated["meaning"] == "好处；有益于"
    assert updated["example"] == "Reading benefits everyone."
    assert updated["reviews"] == 3
    assert updated["due_at"] == "2099-01-01T00:00:00+00:00"


def test_page_words_search_sort_and_cursor_use_the_same_order(db, monkeypatch):
    api = _api(monkeypatch)
    for word, meaning in [("zebra", "斑马"), ("apple", "苹果"), ("benefit", "益处")]:
        store.add_word(api, word, meaning)

    first, cursor = store.page_words(api, limit=2, query="益", sort="alpha")

    assert [card["word"] for card in first] == ["benefit"]
    assert cursor is None
    assert store.count_words(api, query="苹果") == 1


def test_page_words_alpha_sort_paginates_without_duplicates(db, monkeypatch):
    api = _api(monkeypatch)
    for word in ["zebra", "apple", "benefit"]:
        store.add_word(api, word, word)

    first, cursor = store.page_words(api, limit=2, sort="alpha")
    second, next_cursor = store.page_words(api, limit=2, cursor=cursor, sort="alpha")

    assert [card["word"] for card in first + second] == ["apple", "benefit", "zebra"]
    assert next_cursor is None


def test_page_words_sorted_missing_cursor_returns_empty_instead_of_repeating(db, monkeypatch):
    api = _api(monkeypatch)
    for word in ["zebra", "apple", "benefit"]:
        store.add_word(api, word, word)

    page, next_cursor = store.page_words(api, limit=2, cursor="deleted-id", sort="alpha")

    assert page == []
    assert next_cursor is None
