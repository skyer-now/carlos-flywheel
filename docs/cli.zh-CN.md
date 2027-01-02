# CLI 约定与退出码

## 全局参数

- `carlos-flywheel --help`：查看全局命令表与退出码。
- `carlos-flywheel --version`：输出版本号（`carlos-flywheel <version>`）。
- `carlos-flywheel <命令> --help`：查看该命令的用法与可复制示例；所有 `FORWARD` 子命令均支持。
- `--project <id>`：指定项目；数据目录默认 `~/.carlos-flywheel`，可用 `CARLOS_FLYWHEEL_HOME` 覆盖。
- `--json`：输出机器可读 JSON（默认人类可读的命令：`learn`/`task`/`journal` 与顶层 `project`/`verify`/`status`/`doctor`/`overview`；其余子命令默认即 JSON）。
- `--dry-run`：只读预览，不写状态、任务、经验或报告（各命令按自身语义支持）。

## 输出契约

- `core/` 脚本只向 stdout 输出结构化 JSON，不负责面向用户的措辞；展示形态由顶层 `bin/` + `lib/cli/` 决定。
- 顶层默认输出人类可读摘要的族：`learn`、`task`、`journal`（专用格式化器）；加 `--json` 原样输出机器可读 JSON，字段与旧版一致，可用于脚本消费。
- 其他转发命令当前保持 JSON 输出（属机器层）；顶层命令 `project`/`verify`/`status`/`doctor`/`overview` 默认人类可读、加 `--json` 输出 JSON。
- stdout 仅承载成功结果；人类提示与错误信息走 stderr（例如 `LOCK_HELD` 为纯 JSON + 非零退出码 3，提示行在 stderr）。
- `journal start` 默认人类可读输出首行固定为 `runId: <id>`，该值可直接用于 `journal finish --run <id>`；`journal` 失败状态（`LOCK_HELD`、`RUN_NOT_FOUND`、`LOCK_NOT_EXPIRED`）保持 JSON + 非零退出码。
- 未知顶层参数（如 `status --bogus`）返回退出码 2 并提示 `<命令> --help`；空 `project list` 输出一行创建提示，退出码 0。

## 构建记录（record-build）

```bash
carlos-flywheel journal record-build --version <ver> --build-dir <dir> [--install-dir <dir>]
```

- `--build-dir` 为必填（或使用环境变量 `CARLOS_FLYWHEEL_BUILD_DIR`）；缺少时返回 `{"ok":false,"code":"BUILD_DIR_REQUIRED"}` 与退出码 2，不再从 `--repo` 推导 `.plugin-build/...` 默认路径，也不会隐式回落安装目录。
- 成功后返回构建目录、文件清单与 manifest 哈希；用于发布记录与核验。

## journal 节点窗口

- `journal start --lock node` 接受当前自动循环窗口：`0000`、`0200`、`0800`、`1400`、`2000`、`2200`，并兼容旧窗口 `0930`、`1100`、`1700`；非法窗口返回退出码 2 且不创建锁文件。
- 节点锁文件位于 `runs/.lock.node-<HHmm>`；同一窗口锁互斥，释放/续期校验 holder（runId）。

## 退出码策略

| 退出码 | 含义 |
|---|---|
| `0` | 成功；或明确跳过（例如未配置日志源/会话库）；或 `--dry-run` 完成 |
| `1` | 检查失败、健康检查有错误、运行失败或辅助动作失败（输出含 `ok:false` 与错误说明） |
| `2` | 用法/配置错误、未知命令、当前 workflow 不支持该适配器命令 |
| `3` | 运行锁被占用（`LOCK_HELD`） |
| `4` | 迁移目标已存在且未传 `--force`（`DEST_EXISTS`） |

`overview` 是只读状态看板：健康检查无错误时退出 `0`，存在错误（`doctor` 级别 error）时仍输出看板但退出 `1`；只有警告时退出 `0`。`doctor` 存在错误时退出 `1`，只有警告时退出 `0`。

## 常用命令示例

```bash
carlos-flywheel --version
carlos-flywheel --help
carlos-flywheel task add --help
carlos-flywheel init --repo <repo-path> --id demo --dry-run
carlos-flywheel verify --project demo --json
carlos-flywheel doctor --project demo --json
carlos-flywheel overview --project demo
carlos-flywheel learn add --project demo --type lesson --summary "先复现再修复，补负对照"
carlos-flywheel task add --project demo --title "补充验收测试" --priority P1
carlos-flywheel task next --project demo --claim --by demo-run-1
carlos-flywheel task update --project demo --id <taskId> --status done --outcome "测试通过"
carlos-flywheel journal start --project demo --lock summary --window 11:00
carlos-flywheel sentinel --project demo --dry-run
carlos-flywheel log-review --project demo --dry-run
```

## 任务队列与看板观测

- `task next`：按优先级（P0 > P1 > P2 > 其他）和创建时间，从 `task-graph.jsonl` 中选择状态为 `queued`、未被认领且依赖已全部 `done` 的任务；缺失或未完成依赖不会就绪。无就绪任务返回 `ok:true`、`task:null`、`reason:"no_ready_task"` 与退出码 `0`。
- `task next --claim --by <runId>`：在同一文件锁内选择并原子认领（状态改为 `in_progress`）；缺少 `--by` 返回退出码 `2`。
- `task update --status`：仅接受 `queued`、`in_progress`、`blocked`、`done`、`cancelled`；非法状态返回退出码 `2` 且不改写任务图。
- `overview`：JSON 与人类可读输出同时包含：
  - `locks`：`runs/.lock.<type>` 统计 `active/expired/invalid/total` 与安全条目（file/status/runId/lockType/expiresAt）；
  - `alerts`：`alerts.jsonl` 统计 `total/open/p0/p1` 与最近未关闭告警的安全字段（id/level/code/date/version），不输出告警正文。
  - 锁过期或告警未关闭不会单独改变退出码；健康检查错误仍使 `overview` 返回 `ok:false` 与退出码 `1`。

## 任务上下文与经验关联

- `task update --status done` 必须提供非空 `--outcome`，否则返回 `OUTCOME_REQUIRED`（退出码 2）且任务状态不变。
- `task show <id>`（也支持 `--id`）：只读返回任务详情、`ready`、`deps`（含缺失/未完成状态）、`dependents`、`blockers` 和 `linkedLearnings`（匹配 `taskId` 或 `requirementId`）；未知任务返回 `ok:false`、`code:"NOT_FOUND"` 与退出码 `1`，缺少 id 返回退出码 `2`。
- `task next` 额外返回 `blockersCount` 与 `blockers`（最多 20 条未就绪任务，原因如 `status:*`、`claimed:*`、`waiting_dep:*`、`missing_dep:*`），便于定位队列卡住原因。
- `task add` 校验 priority（仅 P0/P1/P2/P3，非法返回 `INVALID_PRIORITY`）与依赖存在性（`DEP_NOT_FOUND`），失败退出码 2 且不写 `task-graph.jsonl`。
- `learn add --task-id <taskId>`：在经验记录中保存 `taskId` 并校验任务存在于 `task-graph.jsonl`（不存在返回 `TASK_NOT_FOUND`，退出码 2，不写 `learnings.jsonl`）；只在带 `taskId` 时改变去重键后缀（历史无 taskId 记录保持原格式与去重结果）；`learn list --task-id <taskId>` 按任务筛选；经验库 Markdown 显示 `taskId`。
- 旧版读取方会忽略新增的 `taskId` 字段；无需迁移现有 JSONL/state。

## 项目配置与显式数据源

项目配置位于 `<CARLOS_FLYWHEEL_HOME>/projects/<id>.json`。除 `id/name/repo/workspace/workflow/timezone` 外，可选字段：

- `logHome` / `logSources`：显式日志根目录与日志源映射；未配置时 `sentinel`、`log-review` 返回 `skipped:true`、`reason:"log_source_not_configured"`，不会回退读取用户主目录日志。
- `sessionDb`：显式本地会话库路径；未配置时 `scan-pending-plans` 返回 `skipped:true`、`reason:"session_db_not_configured"`。
- `buildDir` / `installDir`：构建目录与安装目录，仅由显式配置提供。
- `timezone`：项目时区（IANA 名称，默认 `Asia/Shanghai`），CLI 会注入到子进程用于日期、运行记录与调度计划。

`scan-pending-plans` 的会话库读取依赖 `node:sqlite`，属于可选适配器能力：核心 CLI 支持 Node.js `>=20`；使用该适配器需要 Node.js `>=22.5`（缺少时返回错误码 `NODE_SQLITE_UNAVAILABLE` 与可行动说明，不影响其他命令）。

## 工作流

- `generic`：不绑定发布平台；所有核心命令可用，适配器专用命令会返回结构化 `WORKFLOW_ADAPTER_MISSING` 说明。
- `public-release`：在 `generic` 基础上启用 `adapters/public-release/` 下的窗口、发布核验等命令。

## 状态、锁与回滚

- `state.json` 是唯一真源；所有核心写入经 `core/state-io.mjs` 的进程间文件锁 + rev/CAS + 调度锁校验。
- `task-graph`、`learnings`、`circuit-breaker` 与 approvals 的读改写使用统一 TTL 锁，过期锁在 guard 校验 holder 后原子接管；`refresh/release` 校验 holder，不误删接管后的新锁。
- `state-rollback check` 会校验备份 schema/结构并输出 `impact.lostFields/changedFields/addedFields`；`restore --apply` 先校验再写当前快照，备份含 `schedules` 时由恢复流程重建 `schedulesLock`。若当前 `schedulesLock` 自身 digest 已损坏，普通恢复会拒绝（`SCHEDULES_LOCK_CORRUPT`）；确认后可使用 `--repair-schedules-lock` 显式修复。
- `migrate-to-flywheel --apply --force` 会先备份目标，再把源工作区合并复制到目标（目标中源不存在的文件保留），失败自动回滚并写报告。

## sandbox 与 worktree 边界

### sandbox --cmd

- 执行方式：在真实工作区的临时副本中运行命令，不修改真实工作区；复制时跳过 `runs`、`node_modules`、`.git`、`learnings-archive.jsonl` 和符号链接，不跟随/读取沙箱外链接目标。
- 参数解析：`--cmd` 按参数数组解析（类似 `execFile`），支持简单参数与单/双引号包裹；首个参数为 `node` 时解析为当前 Node 可执行文件。**不经过 shell**。
- 不支持：shell 管道 `|`、`&&`、`||`、重定向 `>`/`<`、通配符展开、变量替换、`$()` 等复合语法；检测到管道/重定向/`&&` 等标记时返回 `ok:false`、`code:"SHELL_SYNTAX_UNSUPPORTED"` 与退出码 2（不会静默丢语义）。
- 需要复合命令时的替代方式：把多步操作写成项目内脚本（例如 `scripts/check.mjs`），再执行 `carlos-flywheel sandbox --project <id> --cmd "node scripts/check.mjs"`。如果确实需要 shell 管道/组合命令，请在宿主 shell 中明确授权后执行（不在 sandbox 隔离保护范围内）。
- 边界：只执行你信任的命令；sandbox 用于本地副本试跑，不替代真实门禁、权限控制或发布授权；不要把凭据、外部写入或不可回滚动作放进沙箱命令。

### worktree 路径语义

- 默认路径：`<repo>/.worktrees/carlos-worktree-<name>`，始终位于项目仓库内；`<name>` 仅允许字母、数字、点、下划线与连字符，且不能为 `.`/`..`。建议把 `.worktrees/` 加入项目 `.gitignore`，避免未跟踪文件影响 `repo-clean` 检查。
- 显式 `--path <dir>`：按传入路径解析/创建，**允许指向项目仓库外**；外部路径的权限、清理、磁盘占用与 CI 可见性由调用方负责，存在误清理或越界访问风险，优先使用默认路径。
- `remove` 失败（worktree 不存在或无法移除）返回 `ok:false`、`code:"WORKTREE_REMOVE_FAILED"`，退出码非零；成功移除后才执行 `git worktree prune`。

## 时区与日期

所有日期/时间输出遵循项目配置的 `timezone`（默认 `Asia/Shanghai`）。无偏移的本地 ISO 时间（如 `2026-12-31T23:30:00`）按项目时区解释；带偏移或 `Z` 的 ISO 按绝对时间解析。
