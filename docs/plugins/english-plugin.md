# English 内置插件（当前实现）

> 当前代码：`backend/src/plugins/builtin/english/`。
> 生词本已合并进本插件：`backend/src/plugins/builtin/english/wordbook/`，不再是独立的
> `english_wordbook` 插件。旧的生词本/英语套件文档已归档到
> [archive/english/](../archive/english/)，只用于追溯。

## 注册与 ID

- `BUILTIN_PLUGINS` 中只有 `english`（另一个是演示插件 `doc_demo`）；
- 插件 ID：`english`；
- 路由前缀：`/api/v1/plugins/english/...`；
- 页面入口：`/plugins/english/page/listening`、`.../review` 等；
- 访问 `/api/v1/plugins/english/*` 和 `/api/v1/plugins-ui/pages` 需要已登录。

## 模块

| 路径 | 内容 |
|---|---|
| `builtin/english/__init__.py` | `PLUGIN`、`register`；组合 routes/tools/pages/wordbook |
| `wordbook/` | 生词本：工具、页面、数据、内置词表翻卡 |
| `listening.py` | 听力页面与听力材料 |
| `routes.py` / `tools.py` | 查词、卷子、工具 |
| `builtin/english/plugin.json` | 版本与权限声明 |

## 工具

工具名由 `plugin_id + 函数名` 组成：

- `english_add`、`english_due`、`english_review`、`english_reopen`、`english_stats`、
  `english_session`、`english_remove`、`english_list`、`english_goal`；
- `english_lookup_word`、`english_list_english_papers`（来自 `english/tools.py`）。

## 生词本页面

- `/plugins/english/page/wordbook` 使用原生 React 生词本页面，提供中英文搜索、状态筛选、排序、发音、添加/编辑/删除和重学。
- 手动添加时复用英语词典补齐音标与释义，用户可编辑后写入与 Tina 工具共享的插件数据。
- 复习抽考、单词讲解和语境练习通过全局右侧 Tina 发起，沿用当前会话并传入 `english/wordbook` 页面上下文。Tina 回复完成后页面刷新列表与统计。
- `tina.chat` 声明作为受信上下文锚点，不在插件画布中渲染第二个对话框。声明式插件的 `tina.chat/send` 动作统一转发到全局 Tina。
- `/api/v1/plugins/english/words` 支持 `q` 中英文搜索、`sort` 排序、`status` 过滤和游标分页；`/words/add`、`/words/update`、`/words/remove`、`/words/reopen` 管理词条；`/settings` 读写每日目标和新词上限。

> 旧文档里的 `english_wordbook_*` 工具名和 `/api/v1/plugins/english_wordbook/...` 前缀已不存在。

## 测试与参考

- 合并测试：`backend/tests/test_english_plugin_merged.py`；
- 听力：`backend/tests/test_english_listening.py`；
- 旧迁移：`backend/tests/test_legacy_english_migration.py`；
- 数据模型/同步：`docs/architecture/zhixu-sync-contract.md`。

## 与旧文档的主要差异

- 目录：`builtin/english_wordbook/` → `builtin/english/wordbook/`；
- 路由：`/api/v1/plugins/english_wordbook/...` → `/api/v1/plugins/english/...`；
- 工具名：`english_wordbook_*` → `english_*`；
- 不再单独声明 `english_wordbook` 内置插件。
