# Changelog

本项目遵循语义化版本的发布记录；README 只描述当前使用方式，版本变化记录在此。

## 0.6.2（2027-01-03）
### Fixed

- task update --status done 必须提供非空 --outcome，缺失或纯空白返回 OUTCOME_REQUIRED（退出码 2），任务状态与 task-graph.jsonl 保持不变。
- 修正 task update / task show 人类可读输出误用新增任务文案（added/已添加）的问题；四语 help/docs 同步说明。

## 0.6.1（2027-01-02）
### Fixed

- `task add` 校验 `priority` 仅允许 `P0/P1/P2/P3`（非法返回 `INVALID_PRIORITY`），并校验 `--deps` 任务存在于任务图（缺失返回 `DEP_NOT_FOUND`）；失败退出码 2 且不写 `task-graph.jsonl`。
- `learn add --task-id` 校验任务存在于 `task-graph.jsonl`（缺失返回 `TASK_NOT_FOUND`）；失败退出码 2 且不写 `learnings.jsonl`；未传 `--task-id` 行为不变。
- 补齐正/负对照测试、CLI 帮助与四语 CLI 文档说明；`--json` 字段与既有正向行为兼容。

## 0.6.0（2027-01-02）
### Added

- **不兼容变更（默认语言）**：默认输出语言由中文改为英语（en）；需要中文请使用 `--lang zh` 或 `CARLOS_FLYWHEEL_LANG=zh` 或项目配置 `"language":"zh"`；历史项目无 language 时默认英语。
- 默认语言调整为英语（en），新增 `--lang en|zh|ja|ru`、`CARLOS_FLYWHEEL_LANG` 与项目配置 `language`；非法语言返回退出码 2。
- CLI 帮助、顶层命令人类输出、init/错误提示、learn/task/journal 渲染与 overview 支持四语言；`--json` 字段与错误码保持语言无关。
- 新增四语 README（README.md / README.zh-CN.md / README.ja.md / README.ru.md）、四语 CLI 文档（docs/cli.*）、i18n 说明（docs/i18n.md）与四语 RUNBOOK 模板；init 按语言选择模板。
- 新增 test/i18n.test.mjs 覆盖默认英语、四语言切换、别名、环境变量与项目配置优先级、非法语言负例、JSON 稳定性及文档/模板完整性。

## 0.5.3（2027-01-02）
### Added

- `init --dry-run` 非 JSON 文本输出列出将创建的 `RUNBOOK.md`、`state.json`、`state.v1.bak.json`、`runs/` 等子目录，并给出下一步 `verify --project <id>` 提示（不写盘）。

### Fixed

- 本地文件锁（task/learnings/circuit/approvals）默认等待时间从 5 秒调整为 20 秒，避免 Windows CI/并发测试负载下短暂锁竞争导致误超时（有效期/陈旧锁回收与 holder 校验语义不变）。
- `journal start --lock node` 支持当前六窗口（`0000`/`0200`/`0800`/`1400`/`2000`/`2200`）并兼容旧窗口（`0930`/`1100`/`1700`/`2200`），修复新窗口返回 exit 2 导致节点无法加锁；非法窗口仍返回退出码 2 且不创建锁文件。

## 0.5.2（2027-01-01）
### Fixed

- Windows 下获取锁 guard 时，若文件刚被删除或替换而短暂返回 `EPERM`/`EACCES`/`EBUSY`，按锁竞争重试，不再直接抛出并中断本次加锁/解锁。

## 0.5.1（2027-01-01）
### Fixed

- 测试中的日期期望改用核心 `zonedParts` 生成，不再依赖运行环境的 locale 数据；CI 在 Node 20.0.0（小体积 ICU）下日期相关测试稳定通过，产品行为不变。

## 0.5.0（2027-01-01）
### Added

- `carlos-flywheel help <命令>` 输出对应命令帮助；`--help` 按“个人主线 / 学习 / 开发 / 发布”分组并标注适用 workflow 与输出约定。
- 空 `project list` 输出创建提示；`project list` 增加表头；未知顶层参数（如 `status --bogus`）返回退出码 2 并提示 `<命令> --help`。
- `learn` / `task` / `journal` 默认输出人类可读摘要（`journal start` 首行固定 `runId: <id>`，可直接用于 `journal finish --run`）；加 `--json` 仍输出与旧版一致的结构化 JSON。
- `journal record-build` 必须显式提供 `--build-dir` 或 `CARLOS_FLYWHEEL_BUILD_DIR`，缺失时返回 `BUILD_DIR_REQUIRED`（退出码 2）；文档补充用法与不兼容说明。
- `docs/cli.md` 增加输出契约（core 只出 JSON、顶层决定展示、提示/错误走 stderr）与构建记录说明。

### Changed

- 新建项目的 `doctor` 不再把“尚无 Markdown 报告”记为警告。
- 清理 `core/` 中旧 `node scripts/...` 路径说明与内部模板引用，统一指向 `core/` 或 `carlos-flywheel <命令>`。
- 公开树清理：移除内部环境变量遗留及其隐式状态读取，内部词条扫描规则新增对应环境变量拦截。
- **不兼容变更（配置）**：移除 `pureWorkspace` 项目配置键及其隐式环境变量传递；0.5.0 起不再读取该键或任何相关环境变量，无等价替代（发布窗口由工具既有内部状态维护，项目配置中的该键会被忽略）。
- **不兼容变更（sandbox）**：`sandbox --cmd` 改为参数数组解析、不经过 shell；原先可传管道/重定向/`&&` 等 shell 字符串的用法不再支持，检测到时返回 `SHELL_SYNTAX_UNSUPPORTED`（退出码 2），需改写成项目内脚本或拆分参数；`--help`/文档补充“只执行你信任的命令”。
- `.githooks/pre-push` 串联 `npm test`、`check-public-release`、`check-pack`；CI Node 矩阵最低档固定为 `20.0.0`（`['20.0.0','22']`），并保留 `scan-pending-plans` 在无 `node:sqlite` 时的可行动错误路径测试。
## 0.4.0（2027-01-01）
### Added

- `task show <id>`：查看单个任务的依赖/缺失依赖、反向依赖、blockers、ready 状态与关联经验，未知任务返回 `NOT_FOUND`（exit 1）。
- `task next` 输出补充 `blockersCount/blockers`，说明未就绪任务的具体原因（status/claimed/waiting_dep/missing_dep）。
- `learn add --task-id <taskId>` 的任务关联、`learn list --task-id` 过滤与渲染展示；不传 taskId 时历史去重键与记录格式保持兼容。
- CLI `task --help`、`learn --help`、README、docs/cli.md 与自动循环模板同步任务上下文与经验关联用法。

## 0.3.0（2027-01-01）
### Added

- `task next`：按优先级、创建时间和依赖状态选择下一可执行任务；支持 `--claim --by <runId>` 在文件锁内原子认领，无就绪任务返回明确 `no_ready_task` 状态。
- `overview` 增加运行锁（active/expired/invalid 与安全条目）和告警（total/open/P0/P1 与最近未关闭安全字段）摘要，JSON 与人类可读输出同步展示。

### Changed

- `task update` 严格校验任务状态枚举（queued/in_progress/blocked/done/cancelled），非法状态拒绝并返回退出码 2。
- CLI `task --help`、README、docs/cli.md 与自动循环模板同步 `task next`、状态枚举及 overview 观测说明。

## 0.2.0（2027-01-01）
### Added

- CLI 增加 `--version`，所有子命令 `--help` 输出用法与示例；统一 `--json` / `--dry-run` 与退出码说明。
- 项目时区配置（默认 `Asia/Shanghai`）贯穿日期、运行记录、调度与计划输出。
- `state-rollback` 支持 `--repair-schedules-lock` 显式修复损坏的调度锁摘要；`doctor` 与 `verify` 一致校验 `schedulesLock.digest`。
- 新增 `core/npm-runner.mjs`：跨平台 npm 调用去除 `shell:true` 字符串拼接，并兼容解析 `npm pack --dry-run --json` 的多段/带提示输出。
- CI 增加 Windows + Linux 矩阵与多 Node 版本测试；`prepublishOnly` 先运行 `npm test`。

### Changed

- 状态层边界明确：`core/state-io.mjs` 负责唯一锁/CAS/调度锁实现，发布适配层仅保留状态快照指纹兼容包装。
- 文件锁统一使用带 TTL 与陈旧锁回收的实现；任务图、经验库、熔断与审批队列多进程读写不丢更新。
- `verify`/`init` 对未知 workflow 一致拒绝；只保留有效 workflow 集合。
- `overview` 在健康检查有错误时返回 `ok:false` 与退出码 `1`。
- `migrate-to-flywheel --apply` 始终落盘迁移报告，递归重写 state 内旧路径，失败自动回滚；`--force` 明确为备份后合并语义。
- `run-journal finish` 的预算记录与 `post-release-review` 的经验库写入失败不再静默吞掉，返回明确错误字段与退出码。
- `worktree` 默认路径限制在项目仓库内，`remove` 失败返回非零；`sandbox` 跳过符号链接；Windows 原子重命名增加有限重试。
- 文档改为用户视角：移除内部流程/试点记录，新增 CLI 约定、时区、锁与回滚说明，许可证说明改为通用表述。
- 文档补充 `sandbox --cmd` 参数数组解析限制（不走 shell，不支持管道/`&&`/重定向/通配符/变量/`$()` 等复合语法，以及改用项目脚本的替代方式）与 `worktree` 默认路径/显式 `--path` 外部路径语义及风险，并同步 README、docs/cli.md 与 CLI `--help`。

### Fixed

- `npm pack` JSON 解析兼容新版 npm 输出。
- `verify-release` 与窗口预检的 npm 调用使用参数数组与跨平台可执行路径。
- `scan-pending-plans` 的 `node:sqlite` 依赖延迟加载，缺失时返回可操作错误，核心 CLI 不再因该模块不可用而失败。

## 0.1.1

- 状态锁与原子写、日志噪声过滤、运行锁与可观测性（`doctor` / `overview` / `journal recover`）、公开包与隐私扫描、npm 首次发布。

## 0.1.0

- 初始公开版本：本地优先的自动学习、自动开发、自动发布编排框架；通用项目 `init`、共享内核、public-release 可选适配器与示例。
