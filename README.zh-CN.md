# Carlos Flywheel（卡洛斯飞轮）

本地优先的自动学习、自动开发与自动发布编排工具：把项目的验证/发布流程固化成可重复执行的循环，状态可核对、发布可追溯。可独立使用，也可选接入外部门禁/验证提供方。

- GitHub：<https://github.com/skyer-now/carlos-flywheel>
- npm：`carlos-flywheel`
- 许可证：Apache-2.0（见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)）
- 版本变化见 [CHANGELOG.md](CHANGELOG.md)

## 适合与不适合

**适合**：需要长期维护的代码项目、希望把“学习→任务→验证→发布→复盘”流程本地化并可审计的个人或小团队、希望在宿主定时任务中运行统一 CLI 的项目。

**不适合**：云托管编码 Agent、SaaS 控制台、带遥测的远程平台、或希望工具自动替你决定外发/发布授权的场景。

**边界**：

- 不提供常驻调度器；由宿主（如 Cindy、OpenCode、Claude Code）或系统 cron / Task Scheduler / launchd 触发。
- 发布、推送、删除、费用与账号动作始终以项目工作流和你的授权为准；工具只记录和核验，不绕过授权。
- 状态与运行数据默认在 `~/.carlos-flywheel`（可用 `CARLOS_FLYWHEEL_HOME` 覆盖），与源码仓库分离；运行前建议备份数据目录。
- 核心 CLI 要求 Node.js `>=20`；可选的 `scan-pending-plans` 会话库适配器需要 Node.js `>=22.5`（`node:sqlite`），未安装时返回明确错误说明。

## 5 分钟上手（已实测路径）

安装（发布后）：

```bash
npm install -g carlos-flywheel
carlos-flywheel --version
carlos-flywheel --help
```

在源码目录可直接用 `node bin/carlos-flywheel.mjs` 代替 `carlos-flywheel`。准备一个真实 Git 仓库后：

```bash
# 1) 预览将创建的配置、RUNBOOK/state/子目录与下一步（不写盘）
carlos-flywheel init --repo <repo-path> --dry-run

# 2) 正式初始化：创建项目配置、工作区、state.json v2 与 RUNBOOK
carlos-flywheel init --repo <repo-path> --id demo

# 3) 核对项目与健康状态
carlos-flywheel project list
carlos-flywheel project show demo
carlos-flywheel verify --project demo --json
carlos-flywheel doctor --project demo --json
carlos-flywheel overview --project demo

# 4) 走一次学习/任务/运行记录闭环（无需外部集成）
carlos-flywheel learn add --project demo --type lesson --summary "先复现再修复，补负对照"
carlos-flywheel learn list --project demo --status open
carlos-flywheel task add --project demo --title "补充验收测试" --priority P1
carlos-flywheel task list --project demo
carlos-flywheel task next --project demo --claim --by demo-run-1
carlos-flywheel task show --project demo <taskId>
carlos-flywheel learn add --project demo --type lesson --summary "该任务的复盘结论" --task-id <taskId>
carlos-flywheel journal start --project demo --lock summary --window 11:00
# 默认输出首行为 `runId: <id>`（例如 runId: 2027-01-01-1100-ab12cd），直接用于：
carlos-flywheel journal finish --project demo --run <runId> --result skipped

# 5) 只读日志/发布检查（未配置日志源或会话库时会明确 skipped）
carlos-flywheel sentinel --project demo --dry-run
carlos-flywheel log-review --project demo --dry-run
carlos-flywheel weekly-health --project demo
```

`task show` 汇总单个任务的依赖/反向依赖、blockers、ready 状态与关联经验；`learn add --task-id <taskId>` 将经验关联到任务，`learn list --task-id` 可按任务筛选。`verify` 会校验配置、仓库、state 结构、RUNBOOK 命令契约（引用 `carlos-flywheel` 命令必须真实存在）与核心脚本；`doctor` 额外检查 JSONL、运行锁、报告与 `schedulesLock.digest`。`overview` 汇总任务/经验/运行/发布后复盘，并显示运行锁（active/expired/invalid）与告警（open 总数及 P0/P1）摘要；健康检查有错误时仍显示看板，但退出码为 `1`。`task next` 按优先级与依赖选择就绪任务，`--claim --by <runId>` 可原子认领；非法任务状态会被拒绝。

构建记录：`carlos-flywheel journal record-build --version <ver> --build-dir <dir>`；必须显式传 `--build-dir`（或项目配置 `buildDir` / 环境变量 `CARLOS_FLYWHEEL_BUILD_DIR`），缺少时返回 `BUILD_DIR_REQUIRED`，不再从 `--repo` 推导默认构建目录。

输出约定：`learn`、`task`、`journal` 默认输出人类可读摘要，加 `--json` 输出机器可读 JSON（stdout 仅结构化结果，人类提示与错误走 stderr）；`verify`/`doctor`/`overview`/`status`/`project *` 默认人类可读，加 `--json` 输出 JSON。

更多示例见 [examples/README.md](examples/README.md)；所有子命令帮助可用 `carlos-flywheel <命令> --help` 或 `carlos-flywheel help <命令>` 查看。

## 核心能力

- **自动学习**：日志复盘（`log-review`）、实时哨兵（`sentinel`）、告警证据核验（`verify-alert`）、失败分诊（`triage`）、经验库/案例库、发布后效果复盘（`post-release`）、周报（`weekly-health`）。
- **自动开发**：待实施计划扫描（`scan-pending-plans`，需显式配置会话库）、候选评分（`score-pool`）、规格/任务图与下一任务选择/原子认领/任务上下文（`spec`/`task next`/`task show`）、经验与任务关联（`learn add --task-id`）、运行记录与锁（`journal`）、熔断与审批（`circuit`）、沙箱/worktree（`sandbox`/`worktree`）、独立复核（`review`）。
- **自动发布**（`public-release` 工作流）：发版窗口与今日计划（`release-jitter`/`window-preflight`）、发布后核验（`verify-release`）。
- **可选集成**：外部门禁/验证提供方、宿主自动循环、GitHub Actions、npm。

## 项目配置与数据源

项目配置位于 `<CARLOS_FLYWHEEL_HOME>/projects/<id>.json`，常用字段：

- 必填：`id`、`name`、`repo`（Git 仓库绝对路径）、`workspace`（数据工作区绝对路径）、`workflow`（`generic` 或 `public-release`）、`timezone`（IANA 时区，默认 `Asia/Shanghai`）。
- 可选显式数据源：`logHome`、`logSources`、`sessionDb`、`buildDir`、`installDir`。未配置时相关命令返回 `skipped:true` 与原因，不会隐式读取用户主目录日志或会话库。

环境变量：`CARLOS_FLYWHEEL_HOME`（数据根目录）、`CARLOS_FLYWHEEL_PROJECT`（默认项目）、`CARLOS_FLYWHEEL_TIMEZONE`（时区，默认 `Asia/Shanghai`）。时区可在 `init --timezone <IANA>` 指定。

## CLI 约定

- `carlos-flywheel --version`、`--help`、`<命令> --help`。
- 统一支持 `--project <id>`、`--json`、`--dry-run`（具体命令语义见帮助）。
- 退出码：`0` 成功/跳过/预览；`1` 检查/运行失败；`2` 用法/配置/workflow 不支持；`3` 锁被占用；`4` 迁移目标已存在。
- 完整约定、时区、状态层与锁/回滚说明、任务选择/看板观测字段见 [docs/cli.md](docs/cli.md)。

## sandbox 与 worktree 边界

- `sandbox --cmd`：在临时副本中运行并跳过符号链接；命令按**参数数组**解析（支持简单参数与引号），不经过 shell，**不支持**管道 `|`、`&&`、重定向、通配符、变量替换、`$()` 等复合语法。需要复合步骤时，把步骤写成项目脚本后运行：`carlos-flywheel sandbox --project demo --cmd "node scripts/check.mjs"`；必须用 shell 组合时请在宿主 shell 明确授权执行（不受 sandbox 隔离保护）。sandbox 不替代门禁/发布授权，不要放入凭据或外部副作用。
- `worktree`：默认创建在项目仓库内的 `<repo>/.worktrees/carlos-worktree-<name>`（建议把 `.worktrees/` 加入 `.gitignore`）；显式 `--path <dir>` 仍允许指向项目仓库外，其清理、权限与 CI 可见性由调用方负责，存在误清理/越界风险，优先使用默认路径。`remove` 失败返回非零与明确错误码。完整说明见 [docs/cli.md](docs/cli.md)。

## 状态、锁与回滚

- `state.json` 是唯一真源：所有写入经 `core/state-io.mjs` 的锁 + rev/CAS，敏感字段变更（如 `schedules`）需同步校验 `schedulesLock` 摘要。
- 任务图、经验库、熔断与审批队列的读改写使用统一 TTL 文件锁；过期锁在守护校验 holder 后原子接管，避免多进程丢更新。
- `state-rollback check` 会校验备份结构/schema 并报告将丢失/变更的字段；`restore --apply` 先校验再写快照，并重建 `schedulesLock`。当前调度锁摘要已损坏时可用 `--repair-schedules-lock` 显式修复。
- 发布适配层仅保留旧状态快照指纹兼容包装，实际写入仍委托核心状态层。

## 目录

- `bin/carlos-flywheel.mjs`：统一 CLI 入口。
- `core/`：共享内核（状态/锁、任务、经验、日志、证据、发布支撑、npm 调用）。
- `lib/cli/`：CLI 命令表、帮助、项目配置、验证/健康/看板。
- `adapters/public-release/`：可选发布工作流适配脚本。
- `scripts/migrate-to-flywheel.mjs`：旧数据目录迁移（默认 dry-run；`--apply` 写报告，失败回滚）。
- `templates/`、`examples/`：通用 RUNBOOK 模板与最小示例。
- `docs/`：CLI 约定、自动循环接入、OpenCode 调用、许可证说明；`CHANGELOG.md` 记录版本变化。

## 自动化接入

Flywheel 不常驻调度；在宿主的每日定时任务中调用上述 CLI 即可。每日节点模板与宿主接入方式见 [docs/automation-loop.md](docs/automation-loop.md)，OpenCode 示例见 [docs/opencode-cli.md](docs/opencode-cli.md)。

## 许可证

Apache-2.0。第三方/可选集成的许可证边界见 [docs/license-audit.md](docs/license-audit.md)。
