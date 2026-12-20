# 竹渐本地客户端「动态排期」后端实现、分工、集成打包与测试交接指南

> [!NOTE]
> **最新状态（2026-12-20，`zhishi` `preview` 分支）**：  
> - **Phase 1 本地后端已全面实现**：全部 10 个 `/api/v1/planning/*` 端点（含 Pydantic `response_model`、`planning_rules.py` 纯规则层、AI 顺延 + 硬约束校验 + 确定性兜底、多日后台逐天补排、自定义时区换日超时、`GET /reminders` 真游标分页）、`CalendarPage` 首次有界自动刷新、`check-api-contract.mjs` 全量 0 偏差、3 项既有缺陷修复与登录/注册人机验证去重票据流程均已落地并通过本地测试矩阵（含真实 `data/zhishi.db` 拷贝热升级、双设备同步冲突、Golden 矩阵、真实 `uvicorn` 子进程端到端 HTTP 冒烟）。  
> - **多端同步与云端白名单差异（`zhixu-backend` 侧待对齐项）**：  
>   1. `zhishi` 侧 `sync.py` 已补全 `daily_tasks` 新增 8 列、`completed` 不可回退、`updated_at` LWW、跨 ID 指纹碰撞保护，以及 `planning_preferences`（高 `version` 优先）与 `planning_reminders`（状态单调推进）写回器；  
>   2. 静态核查发现 `zhixu-backend` 的 `origin/main` 尚无 `/api/v1/kb/import-tasks` 与 `sync_service.py`（目前仅位于 `origin/test/multiuser-zhishi`）；为避免老版云端白名单返回 `422 unknown_table` 拖垮全量 `pull()`，`planning_preferences` 与 `planning_reminders` 默认隔离在 `PLANNING_SYNC_TABLES`，待云端 `CLIENT_LOCAL_TABLES` 加入这两张表后，设置环境变量 `ZHISHI_PLANNING_CLOUD_SYNC=1` 即可全自动开启。  
>   3. **本地测试矩阵命令**：`pytest tests/test_planning_*.py tests/test_bugfixes_planning_prereqs.py tests/test_auth_captcha.py -v`；前端 `npm run test:fast`。

> **文档用途**：面向接手「动态学习日历、智能顺延与主动提醒」后端开发、集成打包及 QA 测试的协作成员，提供 1:1 对齐前端契约的完整实现规范、分工拆解、打包命令与验收清单。  
> **关联上游 Issue**：[`wangchuri/zhishi#5`](https://github.com/wangchuri/zhishi/issues/5)  
> **前端状态**：✅ 已全部设计、实现并通过 L1–L4 自动化验收（`pfx43/zhishi` `preview` / `master` 分支，基线提交 `3bd5007`）。  
> **当前界面提示原因**：客户端前端调用本地后端 `/api/v1/planning/*` 时返回 `404`，触发静默降级，因此在未来日期显示「还没有排好学习计划 / 动态排期服务上线后……」。补齐后端接口与多日排程生成后，前端无需改动页面即可自动激活完整功能。

---

## 一、交接基线与前置动作（先看这一节）

### 1.1 前端已完成交付范围（负责人已收口，无需重写）

以下前端模块与测试基线均已就绪：

| 模块 | 文件路径 | 已完成能力 |
| --- | --- | --- |
| 规划 API 客户端 & 强校验 Schema | `frontend/src/lib/planningApi.ts` | 10 个 `/api/v1/planning/*` 接口调用、Zod 强校验、404/501/HTML 静默降级、409/410 错误分类、`Idempotency-Key` 透传 |
| 能力探针 & 换日时钟 | `frontend/src/lib/planningCapability.ts`<br>`frontend/src/lib/studyDayClock.ts` | 账号级/环境级不可用缓存与重置；按服务端 `timezone` + `day_boundary_hour`（默认 04:00）精确计算任务日 |
| 学习日历主页面 | `frontend/src/features/calendar/CalendarPage.tsx` | 日/周/月视图切换、负荷进度条、节奏诊断（Pace）、原位顺延留痕（`deferred_out_traces`）、单任务锁定、逾期横幅、「让 Tina 帮我调排期」上下文带入 |
| 今日中枢周节奏条 | `frontend/src/features/calendar/WeekRhythmStrip.tsx`<br>`frontend/src/features/dashboard/DashboardPage.tsx` | 首页 7 天负荷/角色/完成态标记与日期切换 |
| 排期偏好设置弹窗 | `frontend/src/features/calendar/PlanningPreferencesDialog.tsx` | 每日学习分钟数、周末开关与周末分钟数、弹性缓冲日、休息日、版本冲突自动重载 |
| 可解释 AI 智能顺延弹窗 | `frontend/src/features/calendar/RescheduleFlow.tsx` | 预览生成（自动/手动）、三层理由展示（总览 + 策略 + 单项标签与负荷变化）、逐项勾选确认、409 冲突/410 过期自动重排、幂等键保护 |
| 每日首次晨间顺延提醒 | `frontend/src/features/calendar/MorningRolloverModal.tsx` | 每日换日后拉取 `/reminders` + `/plan`、未完成任务超时提醒、`shown/dismissed` 去重回执、并入今天/智能顺延/去日历三路入口 |
| 契约参考实现（Mock） | `frontend/scripts/mock-preview-server.mjs` | 完整 10 端点可运行参考行为（第 218–330 行），**后端开发可直接对照调试** |
| 前后端契约门禁 | `frontend/scripts/check-api-contract.mjs` | 第 30–34 行登记了 10 个 `planned` 路由白名单，**后端落地后必须移除** |

### 1.2 代码分支基线注意（重要！）

- 当前最新前端（含动态排期前端、0.4.1 32 套 pytest 对齐、计费展示与流控修复）已推送至 **`pfx43/zhishi`** 的 `preview` / `master` 分支（提交 `3bd5007`）。
- 上游 **`wangchuri/zhishi`** 的 `origin/preview` 目前仍停留在 `70b7fca`（尚未合入 `61abd03..3bd5007`）。
- **交接第一步**：请先将 `pfx43/zhishi:preview`（`3bd5007`）合入 `wangchuri/zhishi:preview`（或让后端同学直接基于 `pfx43/zhishi` 的 `preview` 分支拉取开发分支 `feat/planning-backend`），确保开发环境中包含完整的新版前端、Mock 参考实现与 `npm run check:contract` 门禁。

---

## 二、后端架构定位与两阶段落地策略

### 2.1 为什么必须落在 `zhishi/backend`（而非仅依赖 `zhixu-backend`）

1. **调用路径**：竹渐本地客户端（Windows Electron 桌面端 + Android 平板/手机）的前端页面由本地 `zhishi/backend` 托管并同源访问（桌面端 `127.0.0.1:7777`，开发态 `127.0.0.1:17777`），前端所有 `/api/v1/planning/*` 请求均发往 **`zhishi/backend`**。
2. **离线与多端现状**：
   - `zhishi/backend` 按账号维护独立本地 SQLite 库（`data/users/<account_key>/zhishi.db`），同时通过 `cloud_read.py` / `cloud_import.py` 与云端 `zhixu-backend` 同步目标与任务。
   - **关键提示**：`zhixu-backend` 虽然已有历史规划接口（`app/api/v1/planning.py`），但其契约与当前 `zhishi` 前端存在 **8 处结构性差异**，**切勿直接透传**：

| 维度 | `zhixu-backend` 现有实现 | `zhishi` 前端期望契约（`planningApi.ts`） |
| --- | --- | --- |
| 日期范围查询 | `GET /plan?past_days=&horizon_days=` | `GET /plan?from=YYYY-MM-DD&to=YYYY-MM-DD` |
| 顶层字段 | `pace_diagnosis`、无 `version`/`today`/`timezone`/`day_boundary_hour` | 必含 `version`、`today`、`timezone`、`day_boundary_hour`、`pace` |
| 任务字段 | 整型 `id`、`task_type`、无 `locked`/`defer_reason_tags` | 字符串 `id`、`kind`、`locked`、`defer_reason_tags`、`due_at` |
| 偏好设置 | 仅 `daily_minutes` / `weekend_*`，`min=15`，无乐观锁 | 新增 `catchup_weekdays` / `rest_weekdays` / `blocked_dates` / `timezone` / `version`，支持 `min=0` 及 `expected_version` → `409` |
| 单任务锁定/改期 | 无此接口 | 新增 `PATCH /api/v1/planning/tasks/{task_id}` |
| 预览模式与单位 | `reschedule/build/pull_forward`；负荷按「任务条数」；无 `Idempotency-Key` | `reschedule/move_to_today/push_one_day`；负荷按**分钟数**；要求 `Idempotency-Key`、`strategy_rationale`、`reason_tags`、`change_id` |
| 确认与过期状态码 | `task_ids` / `selected_change_indices`；过期返回 `409` | `selected_change_ids` + `expected_version`；过期必须返回 **`410 PREVIEW_EXPIRED`** |
| 主动提醒队列 | 无此接口 | 新增 `GET /reminders` 与 `POST /reminders/{id}/ack` |

### 2.2 推荐两阶段落地（避免跨仓卡脖子）

- **Phase 1（P0，本次必须闭环，单仓 `zhishi` 可独立上线打包验收）**：
  - 在 `zhishi/backend` 本地 SQLite 完整实现规划数据表、排程引擎、10 个 `/api/v1/planning/*` 端点、提醒队列及 3 项既有缺陷修复。
  - 与本地 `daily_tasks` / `goals` / `user_profiles` 复用闭环，自动核销事实完全保留。
  - 完成全量后端 pytest、前端契约门禁、真后端联调、Electron 打包与 QA 测试。
- **Phase 2（P1，多端同步增强，`zhishi` + `zhixu-backend` 联调）**：
  - 扩展云端 `POST /api/v1/kb/import-tasks` 与 `GET /api/v1/kb/client-tasks`，补充 `original_date`、`estimated_minutes`、`locked`、`adjustment_source`、`defer_reason`、`defer_reason_tags`、`due_at`、`updated_at` 等排程字段，并同步 `planning_preferences` 与 `planning_reminders` 去重状态。
  - 确立合并权威：**以高 `plan_version` / 最新 `updated_at` 为准，且已核销（`completed`）状态不可被旧同步回退为 `pending`/`expired`**，彻底杜绝旧同步覆盖新改期日期。

---

## 三、后端需新增的核心功能与数据模型（`zhishi/backend`）

### 3.1 数据模型扩展（`backend/src/models/` + `core/database.py` 自动迁移）

> `zhishi/backend` 启动时会通过 `init_db()` + `_sync_sqlite_schema()` 自动建新表及为旧表补列（`ALTER TABLE ADD COLUMN`），新增列必须有安全默认值或可空，保证老用户本地库无痛升级。

1. **复用并扩展 `daily_tasks`（`backend/src/models/goal.py`）**：
   - 新增列：
     - `stage_id: str | None = None`
     - `original_date: date | None = None`（首次改期时记录原 `for_date`，后续连续顺延保持不变）
     - `estimated_minutes: int = 20`（按 `kind`/题量/章节估算，缺省 20）
     - `locked: bool = False`（用户锁定在当天，不参与自动顺延）
     - `adjustment_source: str = "none"`（`none` / `ai_reschedule` / `ai_balance` / `move_to_today` / `push_one_day` / `manual` / `tina_chat`）
     - `defer_reason: str | None = None`
     - `defer_reason_tags_json: str = "[]"`
     - `updated_at: datetime`
   - **注意唯一约束**：现表有 `UniqueConstraint("user_id", "for_date", "fingerprint")`。当任务改期到另一天（修改 `for_date`）时，需防与目标日同 `fingerprint` 冲突（可在改期前检测冲突或在目标日调整/合并）。

2. **新增 `planning_preferences` 表（`backend/src/models/planning.py`）**：
   - `user_id`（PK，单账号库固定 `1`）
   - `version: int = 1`（**全局排程乐观锁版本号**，偏好更新、任务锁定/改期、预览确认均递增 +1）
   - `daily_minutes: int = 60`（首次创建可从 `user_profiles.task_max_study_minutes` 或 `study_tier` 推导初值：gentle=30 / normal=60 / strict=90）
   - `weekend_enabled: bool = True`
   - `weekend_daily_minutes: int = 90`
   - `catchup_weekdays_json: str = "[6]"`（**周日=0，周一=1，…，周六=6**）
   - `rest_weekdays_json: str = "[0]"`
   - `blocked_dates_json: str = "[]"`
   - `timezone: str = "Asia/Shanghai"`
   - `day_boundary_hour: int = 4`
   - `updated_at: datetime`

3. **新增 `planning_previews` 表**：
   - `id: str`（PK，如 `prev_<uuid>`）
   - `user_id: int`
   - `mode: str`（`reschedule` / `move_to_today` / `push_one_day`）
   - `status: str`（`pending_confirmation` / `applied` / `rejected` / `expired`）
   - `base_version: int`
   - `scope_from: date`、`scope_to: date`
   - `summary: str`、`strategy_rationale: str`
   - `changes_json: str`、`unresolved_json: str`、`affected_dates_json: str`
   - `applied_receipt_json: str | None`
   - `created_at: datetime`、`expires_at: datetime`（建议默认有效期 4 小时，避免用户短时间犹豫即过期）、`resolved_at: datetime | None`

4. **新增 `planning_idempotency_keys` 表**：
   - 复合唯一键 `(user_id, endpoint, idempotency_key)`
   - `request_hash: str`（SHA-256 规范化请求体）、`response_json: str`、`created_at: datetime`
   - 同键同参直接回放（confirm 回执置 `idempotent_replay: true`）；同键异参返回 `409 IDEMPOTENCY_CONFLICT`。

5. **新增 `planning_reminders` 表**：
   - `id: str`（PK）、`user_id: int`、`dedupe_key: str`（唯一键，如 `overdue_rollover:2026-12-17`）
   - `kind: str`（`overdue_rollover` / `pace_warning`）
   - `due_at: datetime`、`expires_at: datetime | None`
   - `preview_id: str | None`、`task_ids_json: str`、`title: str`、`message: str`
   - `state: str`（`pending` / `shown` / `dismissed` / `snoozed` / `invalidated`）
   - `snoozed_until: datetime | None`、`updated_at: datetime`

---

### 3.2 六大核心业务逻辑（不能只做空壳 CRUD）

1. **多日未来排程投影与自动铺排（解决截图「未来日期没有排好学习计划」）**：
   - 仅仅让 `GET /plan` 返回 200 还不够——如果未来日期没有任务，日历切到 12 月 20 日依然会显示「还没有排好学习计划」。
   - 需要实现规划排程服务 `backend/src/services/planning.py`：
     - **预算与日期角色计算**：按 `preferences` 为 `[from, to]` 每一天计算 `day_role`（优先级：`blocked_dates` → `"blocked"`；`rest_weekdays` → `"rest"`；`catchup_weekdays` → `"catchup"`；其余 → `"normal"`）与 `budget_minutes`（`blocked`/`rest` 为 `0`；周末且 `weekend_enabled=false` 为 `0`；周末启用取 `weekend_daily_minutes`；工作日取 `daily_minutes`）。
     - **未来任务铺排（确定性算法，零额外 LLM 成本起步，可选 Tina 增强）**：当存在活跃 `Goal` 且未来窗口（如未来 7～14 天）尚未生成排期任务时，结合当前学习区资料、未学章节、高频错题/未做题池与前置断点，在不超过每日 `budget_minutes` 且严格避开 `rest`/`blocked` 日的前提下，生成未来学习计划任务（或按需在目标保存/偏好保存/首次进入日历时触发一次轻量排期生成；注意 **`GET /plan` 本身原则上保持幂等无意外破坏性写入**，建议在 `PUT /me/goal`、`POST /tasks/today/ensure`、`PUT /planning/preferences` 或显式初始化流程落盘未来排期，确保 `GET /plan` 只读稳定）。
     - **负荷与节奏诊断（`pace`）**：结合 `goal.valid_until`（若有）、剩余待学任务总分钟数与当前每日/每周预算，计算 `days_remaining`、`required_daily_minutes`、`has_warning` 与温和中文 `summary`。
     - **视觉状态与原位留痕**：
       - `overdue_task_count` = `for_date < today` 且 `status in ("pending", "expired", "overdue")` 且 `locked == False` 的任务数（与前端 `MorningRolloverModal` 和 `CalendarPage` 逾期横幅一致）。
       - `deferred_out_traces`：对 `original_date == d` 且 `for_date != original_date` 的任务，在原定日期 `d` 挂载一条留痕记录。
2. **三模式智能顺延预览与三层透明理由（`POST /preview`）**：
   - **候选筛选**：若传 `task_ids` 则按传入列表（已核销任务不可移动，写入 `unresolved`）；未传则取 `[from, to]` 内未完成且未过期核销的逾期任务（`locked=True` 默认跳过，除非显式指定其 `task_id`）。
   - **三种模式落点规则**：
     - `reschedule`（智能顺延/负荷均衡）：扫描 `[today, max(to, today+14)]`，**严格避开 `rest_weekdays` / `blocked_dates` / 预算为 0 的日期**；优先投放至剩余容量最大的 `catchup_weekdays`（弹性缓冲日）或当前负荷最轻日；单日新增后尽量不超过 `budget_minutes`，若全部满负荷则找超载最少日或写入 `unresolved`。
     - `move_to_today`（并入今天一起做）：将候选任务移至 `today`，如实计算 `load_before` → `load_after` 与 `budget_minutes`。
     - `push_one_day`（依次推后一天）：按原顺序取 `max(today + 1, task_date + 1)` 起首个非休息/非不可排且未超载日期，不打乱原任务次序。
   - **三层理由输出（必含）**：
     - 层 1 `summary`：一句话总览（几项任务移到哪几天、每天控制在多少分钟内）。
     - 层 2 `strategy_rationale`：整体排期策略解释（如优先保留今日节奏、错题优先趁热复测、利用周六缓冲日）。
     - 层 3 单项 `reason_code` + `reason_tags`（如 `["负荷最轻", "弹性缓冲日", "3 天内宜复测"]`）+ `reason`（自然中文说明）+ `load_before` / `load_after` / `budget_minutes`（**单位：分钟**）。
3. **原子确认与并发保护（`POST /preview/{id}/confirm`）**：
   - 校验：归属、状态为 `pending_confirmation`、未过期（过期返回 **`410 PREVIEW_EXPIRED`**）、`expected_version == current_version` 且 `preview.base_version == current_version`（冲突返回 **`409 PLAN_VERSION_CONFLICT`**）、`selected_change_ids` 非空且均属于本预览（空数组返回 **`422 INVALID_PLAN_SELECTION`**）。
   - 事务内校验所有选中任务当前仍非 `completed` → 更新 `for_date`、`original_date`（首次保留）、`status="pending"`、`due_at`（次日 04:00）、`defer_reason`、`defer_reason_tags_json`、`adjustment_source` → `version += 1` → 标记预览 `applied` → 入队同步 outbox。
4. **单任务锁定与手动改期（`PATCH /tasks/{task_id}`）**：
   - 校验 `expected_version`（冲突 `409`），支持更新 `locked` 和/或 `task_date`（若改 `task_date` 且任务已 `completed` 应拒绝 `400`/`409`；修改后同样维护 `original_date` 与 `adjustment_source="manual"`），递增 `version` 并返回更新后任务与最新 `version`。
5. **主动提醒队列与跨端去重（`GET /reminders` & `POST /reminders/{id}/ack`）**：
   - 检查存在未完成且未锁定的逾期任务（`for_date < today`）时，按 `dedupe_key = f"overdue_rollover:{today}"` 幂等生成当日提醒（`due_at` 可设为当日 `07:00+08:00` 或即时生效，`expires_at` 为次日 `04:00+08:00`）。
   - 若关联任务已全部完成或已顺延走，自动失效该提醒不再返回。
   - `ack` 支持 `shown` / `dismissed` / `snoozed`（带 `snoozed_until`）；`dismissed` 后当日不再下发；重复 `ack` 幂等返回 `200`。
6. **6 个前端契约必避雷区（直接对照源码验证）**：
   - ⚠️ **雷区 1（星期编号）**：前端 `PlanningPreferencesDialog.tsx` 使用 **`0=周日, 1=周一, ..., 6=周六`**（JS `getUTCDay` 口径），Python `date.weekday()` 是 `0=周一..6=周日`，**后端必须做 `(d.weekday() + 1) % 7` 转换！**
   - ⚠️ **雷区 2（错误响应体格式）**：前端 `planningApi.ts:137` 读取扁平结构 `{"detail": "...", "code": "..."}`（复用 `zhishi/backend` 现有 `AppError` 处理器），**切勿**返回 `zhixu-backend` 的嵌套 `{"detail": {"code": ..., "message": ...}}`。
   - ⚠️ **雷区 3（过期状态码）**：预览过期必须返回 **HTTP `410`**（`code: "PREVIEW_EXPIRED"`），否则前端不会走「上一份方案已过期，重新排一次」恢复流。
   - ⚠️ **雷区 4（`href` 正则校验）**：Zod 要求 `href` 匹配 `/^\/(?!\/)[^\\\s]*$/`（单斜杠开头、无空白/反斜杠），否则被静默吞为 `null`。
   - ⚠️ **雷区 5（`load_state` 枚举）**：仅允许 `"light" | "balanced" | "full" | "overloaded"`。
   - ⚠️ **雷区 6（`daily_minutes` 下限）**：前端偏好输入框允许 `min=0`（`z.number().nonnegative()`），后端校验应允许 `>= 0`（如 `0..720`），避免合法输入被 `422` 拒绝。

---

## 四、新增规划接口总览（前缀 `/api/v1/planning`）

所有接口均走本地会话鉴权（`_auth_guard`），完整字段以 [`frontend/src/lib/planningApi.ts`](../../frontend/src/lib/planningApi.ts) Zod Schema 与 [`wangchuri/zhishi#5`](https://github.com/wangchuri/zhishi/issues/5) 为唯一契约准绳：

| # | Method & Path | 核心职责 | 关键状态码 / 头部 |
| --- | --- | --- | --- |
| 1 | `GET /api/v1/planning/plan?from=&to=` | 读取闭区间日历排程（≤180 天，含 `version/today/timezone/day_boundary_hour/goal/preferences/pace/overdue_task_count/days`） | `200`（无目标时 `goal: null`、`data_state: "no_goal"`）；跨度非法 `400`/`422` |
| 2 | `GET /api/v1/planning/preferences` | 读取排期偏好与当前 `version` | `200` |
| 3 | `PUT /api/v1/planning/preferences` | 更新排期偏好（每日/周末时长、缓冲日、休息日、不可排日、时区） | `200`（返回新 `version`）；版本冲突 `409 PLAN_VERSION_CONFLICT` |
| 4 | `PATCH /api/v1/planning/tasks/{task_id}` | 锁定/解锁单任务或手动改期 | `200`（返回含新 `version`）；不存在 `404`；版本冲突 `409` |
| 5 | `POST /api/v1/planning/preview` | 生成 `reschedule` / `move_to_today` / `push_one_day` 预览及三层理由 | 请求头 `Idempotency-Key`；`200`；冲突 `409` |
| 6 | `GET /api/v1/planning/preview/{id}` | 读取/恢复未确认预览 | `200`；不存在 `404` |
| 7 | `POST /api/v1/planning/preview/{id}/confirm` | 原子确认并应用选中变更 | 请求头 `Idempotency-Key`；`200`；空选 `422`；冲突 `409`；过期 **`410`** |
| 8 | `POST /api/v1/planning/preview/{id}/reject` | 放弃预览，原计划不变 | `200`；不存在 `404` |
| 9 | `GET /api/v1/planning/reminders?cursor=&limit=` | 查询主动提醒队列及服务端 `server_now` | `200` |
| 10 | `POST /api/v1/planning/reminders/{id}/ack` | 提醒回执（`shown` / `dismissed` / `snoozed`） | `200`；幂等 |

---

## 五、顺带必须修复的 3 项既有后端缺陷

以下 3 项问题已在 `3bd5007` 源码中复核确认仍存在，需随本次后端交付一并关闭并补齐 pytest 回归：

1. **[P0] 全库错题复测跳过过滤**  
   - **位置**：`backend/src/services/quiz.py:267`  
   - **根因**：`if filter_mode in ("wrong", "unknown", "undone", "done") and scope_doc_ids:` 当未传 `document_id` / `group_id` 时 `_scope_doc_ids()` 返回 `None`，整个过滤分支被跳过，导致全库 `filter="wrong"` 下发普通/已对题目。  
   - **修复**：去掉 `and scope_doc_ids` 限制，当 `scope_doc_ids` 为 `None` 时查询全库 `QuestionRef`（按 `ids` 过滤），并支持 `wrong_or_unknown`。
2. **[P1] 云端 `/tasks/today` 换日口径与字段落差**  
   - **位置**：`backend/src/api/tasks.py:69-89`  
   - **根因**：云端查询使用了 `_date.today().isoformat()`（未复用本地 04:00 换日 `_today()`），且返回了 `payload_json: "{}"` 而非 schema 声明的 `payload: {}`，同时缺失 `action` / `due_at` / `expired_at`。  
   - **修复**：统一改用 `_today()` 换日口径，输出字段严格对齐 `task_out()` 与 `TodayTasksOut` schema。
3. **[P1] 针对训练会话复用未按 `report_id` 过滤**  
   - **位置**：`backend/src/api/learning.py:86-91`  
   - **根因**：`force_new=False` 时仅查首条 `TrainingPlan.quiz_session_id.isnot(None)`，未按 `body.report_id` 过滤，导致跨报告复用旧会话。  
   - **修复**：当 `body.report_id` 非空时追加 `TrainingPlan.report_id == body.report_id` 过滤（按 `created_at.desc()` 取最新活跃会话）。

---

## 六、团队分工建议（可直接按模块派单）

建议拆分为 **3 个并行开发包 + 1 个集成打包与 QA 闭环**（可 1 人全包，也可 2～3 人并行）：

| 分工包 | 建议承接角色 | 核心交付物 | 预计工作量 | 依赖关系 |
| --- | --- | --- | --- | --- |
| **包 A：数据基座 + 日历查询 + 偏好/锁定** | 后端主力 A | `models/planning.py`、`models/goal.py` 扩列、`schemas/planning.py`、多日排程投影与未来计划铺排、`GET /plan`、`GET/PUT /preferences`、`PATCH /tasks/{id}`、对应 pytest | 1.5–2 天 | 无前置，优先合入 |
| **包 B：智能顺延预览/确认 + 主动提醒 + 幂等** | 后端主力 B（或同 A 串行） | 3 模式排程算法与三层理由生成、`POST/GET /preview`、`confirm/reject`、`Idempotency-Key` 存储、`409/410` 状态机、`GET /reminders` & `POST /ack`、对应 pytest | 1.5–2 天 | 复用包 A 数据模型（可按契约并行写服务与单测） |
| **包 C：3 项既有缺陷修复 + 云端同步对齐（Phase 2）** | 后端开发 C / 运维后端 | 修复 `quiz.py:267`、`tasks.py:69`、`learning.py:87` + 回归测试；扩展 `cloud_import`/`cloud_read` 与 `zhixu-backend` 多端同步合并策略 | 1 天（缺陷修复 0.5 天，云同步 0.5–1 天） | 与包 A/B 完全解耦，可立刻并行 |
| **包 D：前后端集成 + 客户端打包 + QA 验收** | 后端集成人 + 2 名 QA 测试 | 移除 `check-api-contract.mjs` 白名单、跑通全量契约/单测/E2E、打 Windows 桌面包（与可选 Android APK）、按第八节清单真机验收 | 0.5–1 天 | 包 A + B + C（至少 3 项缺陷修复）完成后 |

> **协作分支规范**：基于包含 `3bd5007` 的 `preview` 分支拉出独立分支（如 `feat/planning-backend`），完成后先完成自测与门禁，再合并回 `preview` 并出测试包交接给 QA。

---

## 七、集成、门禁与打包交付 SOP（开发人员必做）

后端实现完成后，**由后端开发/集成负责人执行以下全部步骤**，再交付给测试人员：

### 7.1 移除契约白名单并注册路由

1. 在 `backend/src/main.py` 中注册 `planning_router`（`app.include_router(planning_router)`）。
2. 打开 `frontend/scripts/check-api-contract.mjs`，**清空/移除第 30–34 行的 `planned` 集合**（10 个 `/api/v1/planning/*` 路由），确保契约门禁针对真实 FastAPI 路由做 1:1 校验。

### 7.2 本地自动化质量门禁（全部必须绿灯）

```powershell
# 1) 后端全量 pytest（含新增 test_planning_*.py 与 3 项缺陷回归用例）
cd backend
..\.venv\Scripts\pytest -q
cd ..

# 2) 前端契约 + 设计红线 + 单测 + 构建（确认 Mismatches: 0 且 Allowlisted 不再包含 planning）
cd frontend
npm run test:fast

# 3) Playwright E2E（Mock 回归 + 真实后端联调）
npm run test:e2e
cd ..
```

### 7.3 打包 Windows 桌面客户端（交接给 QA 的成品包）

> **注意**：`assemble_desktop.ps1` 交付给别人测试时**必须加 `-CopyBackend`**（默认是本机 junction 软链，发给别人会缺失 `zhishi-backend/` 目录导致启动报错）。  
> 如首次安装 Electron 较慢，先设镜像：`$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"`。

```powershell
# 在仓库根目录执行一键构建（后端 PyInstaller + 前端 Vite build + Electron 打包 + 复制后端目录）
powershell -ExecutionPolicy Bypass -File backend/packaging/assemble_desktop.ps1 -CopyBackend
```

- **打包产物目录**：`desktop/app/release/win-unpacked/`
  - 检查目录内同时存在 `Zhishi.exe` 与完整的 `zhishi-backend/zhishi-backend.exe`（及 `_internal/`）。
  - **交付前清理个人测试数据**：确认 `win-unpacked/zhishi-backend/` 下**不含**个人 `data/`、`storage/` 或隐私 `tina.env` / 日志文件。
  - 将 `win-unpacked` 整目录压缩为 `Zhujian-Desktop-0.4.x-planning-test.zip` 发给 QA（若需 Android 平板测试包，在 GitHub Actions 触发 `android-chaquopy-probe.yml`，填入测试服 `zhixu_base_url` 下载 APK）。

### 7.4 打包后发包前冒烟（集成人自验 3 分钟）

1. 双击运行 `win-unpacked/Zhishi.exe`，等待后端自动拉起 `127.0.0.1:7777`。
2. 登录测试账号，打开「今日 → 日历」，切到未来日期，确认**不再显示「动态排期服务上线后……」降级文案**。
3. 打开浏览器或 DevTools 检查 `GET /api/v1/planning/plan` 返回 `200` 且无控制台报错。

---

## 八、QA 测试人员验收清单（交接给测试同学）

请测试人员以真实学习者身份使用交付的桌面安装包（及平板 APK）逐项核对，发现问题请附截图、操作步骤与 `zhishi-backend/zhishi-backend.log` 反馈：

### 8.1 动态学习日历（`/calendar`）与今日周节奏条
- [ ] **无目标空态**：新账号尚未设置学习目标时，打开日历不报错，正常显示无目标提示；设置目标后刷新可见排程与节奏诊断（距目标天数、每天约需分钟数）。
- [ ] **日 / 周 / 月视图切换**：切换视图、点击上/下月和「今天」，日期高亮、负荷进度条、缓冲日/休息日标记准确无闪烁。
- [ ] **未来日期排期**：点击今天之后的日期（如 3 天后、7 天后），能看到排好的学习计划（不再出现「动态排期服务上线后……」降级提示）。
- [ ] **单任务锁定**：对某条未完成任务点击「固定这天」→ 变为「已固定」→ 刷新页面状态保留 → 再次点击可取消固定；已核销任务不显示固定按钮。

### 8.2 排期偏好设置
- [ ] 点击「排期偏好设置」，修改每日分钟数（如 60 → 45）、切换周末学习开关、把周六设为「弹性缓冲日」、周日设为「休息日」，点击保存。
- [ ] 关闭后刷新日历：对应星期正确显示「缓冲」与「休」标记（**重点核对周六/周日没有错位一天！**），当日预算分钟数同步变化。

### 8.3 可解释 AI 智能顺延（先预览再确认）
- [ ] 制造至少 1 条昨日逾期未完成任务（或使用测试构造的逾期任务），日历顶部出现「有 N 项逾期任务可整理」与「智能顺延」按钮。
- [ ] 点击「智能顺延」：自动生成预览，弹窗内清晰展示**整体总览 + 策略说明 + 每项任务原日期→新日期 + 负荷变化（分钟） + 理由标签与中文解释**。
- [ ] **已锁定任务保护**：提前锁定其中 1 项逾期任务，再点「智能顺延」，确认已锁定任务不会被自动移走。
- [ ] **部分勾选应用**：预览含 ≥2 项变更时，取消勾选其中 1 项后点「就按这个安排」→ 仅勾选项移动，未勾选项保留原日期；原定日期下方显示「已顺延的任务」留痕及「查看顺延理由 / 跳到目标日」按钮。
- [ ] **放弃预览**：生成预览后直接关闭弹窗 → 所有任务日期保持不变。

### 8.4 每日首次晨间顺延提醒弹窗
- [ ] 账号存在未完成逾期任务时，当天首次打开工作台自动弹出「还有 N 项可以重新安排」温和提醒弹窗。
- [ ] 测试「并入今天一起做」、「看看智能顺延方案」、「去日历自己调」、「今天先不用提醒」四个入口均正常；点击「今天先不用提醒」后刷新/重启客户端，**当天不再重复弹窗**。

### 8.5 异常与并发鲁棒性
- [ ] **版本冲突恢复（409）**：在打开顺延预览期间，另一窗口修改排期偏好或锁定任务，再点「就按这个安排」→ 自动提示安排刚有变化并重新生成预览，不崩溃、不脏写。
- [ ] **预览过期恢复（410）**：超过 `expires_at` 后点确认 → 提示上一份方案已过期并自动重排。
- [ ] **已核销保护**：任务通过真实刷题/学习自动核销后，无法被旧预览顺延覆盖回未完成。
- [ ] **断网/离线可用**：断网状态下打开客户端，日历读写本地排期数据正常不白屏。

### 8.6 3 项既有缺陷回归
- [ ] **全库错题复测**：在不选单本书/资料组的情况下直接发起全库错题练习，下发题目**全部**为错题，不混入已做对的题。
- [ ] **凌晨 00:00–04:00 任务日口径**：凌晨 0–4 点打开「今日」与「日历」，任务日仍归属前一天，与后端 04:00 换日一致。
- [ ] **多份学情报告针对训练**：从不同学情报告分别点进入针对训练，不会串用上一份报告的旧练习会话。
