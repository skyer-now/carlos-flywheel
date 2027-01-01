# 自动循环接入说明（Cindy / OpenCode / Claude Code）

Carlos Flywheel 本身**不提供常驻调度器**。它提供项目配置、状态、运行记录/锁、日志复盘、任务与经验库、预检和发布核验命令；定时触发由宿主或系统定时器负责。

## 每日 4 节点建议接入

将下面 4 条提示词配置为宿主每天 09:30 / 11:00 / 17:00 / 22:00 的定时任务（或系统 cron / Task Scheduler / launchd 每天执行对应 CLI）。请把 `<project-id>`、`<repo-path>`、`<build/test/release-command>` 替换为项目真实值，并在任务环境中设置 `CARLOS_FLYWHEEL_HOME`（默认 `~/.carlos-flywheel`）。

### 09:30 研究/准备节点

```text
在项目 <project-id> 执行 Carlos Flywheel 准备节点：
1. carlos-flywheel verify --project <project-id>（失败先自愈一次，仍失败停止并写报告）
2. carlos-flywheel doctor --project <project-id> 与 carlos-flywheel overview --project <project-id>
3. carlos-flywheel learn list --project <project-id> --status open
4. carlos-flywheel task list --project <project-id>
5. 查看项目真实仓库与近期变更，把值得做的可验证事项用 carlos-flywheel task add 入队（不编造证据）
6. carlos-flywheel journal start --project <project-id> --lock summary --window 09:30 --ttl-minutes 90
7. 结束前用 carlos-flywheel journal finish --run <runId> --result skipped 释放锁，并汇报证据与下一步
```

### 11:00 / 17:00 开发与验证节点

```text
在项目 <project-id> 执行 Carlos Flywheel 开发/验证节点：
1. carlos-flywheel verify --project <project-id>
2. carlos-flywheel sentinel --project <project-id> --dry-run
3. carlos-flywheel task next --project <project-id>（无就绪任务时查看 blockers 或 task list），按优先级/依赖选择任务；需要任务上下文时运行 carlos-flywheel task show --project <project-id> <taskId>
4. carlos-flywheel journal start --project <project-id> --lock summary --window <11:00|17:00> --ttl-minutes 90
5. 在项目仓库执行真实命令：<build-command>、<test-command>；若失败先根因定位再最小修复并重跑
6. 把真实结论写入经验库：carlos-flywheel learn add --project <project-id> --type lesson --summary "<真实结论>"
7. 任务状态更新：carlos-flywheel task claim ... / carlos-flywheel task update ... --status done --outcome "<命令/退出码/结果>"
8. 如需发布，仅执行你已明确配置并授权的 <release-command>；否则不改外部状态
9. carlos-flywheel journal finish --run <runId> --result <skipped|approved|failed>，输出真实证据
```

### 22:00 收尾节点

```text
在项目 <project-id> 执行 Carlos Flywheel 当日收尾：
1. carlos-flywheel verify --project <project-id>
2. carlos-flywheel overview --project <project-id> 与 carlos-flywheel task/learn list
3. carlos-flywheel journal start --project <project-id> --lock summary --window 22:00 --ttl-minutes 90
4. carlos-flywheel weekly-health --project <project-id>
5. 汇总今日验证结果、未完成事项与明日候选；不编造未运行的结果
6. carlos-flywheel journal finish --run <runId> --result skipped，释放运行锁；如发现过期锁先 `carlos-flywheel journal recover --project <project-id>` 预览再 `--apply`
```

## 显式项目配置（日志源与宿主集成）

通用项目默认**不读取任何宿主私有目录或日志**：未配置日志源时，`sentinel` 与 `log-review` 会输出 `skipped: true`（`reason: "log_source_not_configured"`），不会静默回退到其他日志目录。

在项目配置（`~/.carlos-flywheel/projects/<id>.json`）中按需显式添加：

- `logHome`：日志根目录绝对路径；不配置则不读取日志。
- `logSources`（可选）：日志源数组，每项 `{ "name": "gate-audit" | "judge" | "gate-usage", "rel": "<相对目录>" }`；默认 `gate-audit`、`judge/events`、`gate-usage`。
- `sessionDb`（可选）：待实施计划扫描的本地会话库路径；不配置时 `scan-pending-plans` 返回 `skipped`，不再默认扫描用户目录。
- `buildDir` / `installDir` / `pureWorkspace` / `sessionId`（可选）：构建目录、安装目录与运行隔离标记，仅由项目配置显式提供。

也可以在各命令上显式传参（例如 `--home`、`--workspace`）或在宿主环境变量中注入对应配置。

## 宿主接入方式

- **Cindy**：在 Cindy 自动化/定时任务中设置 4 个每日 cron，每个任务的提示词使用上面的模板，并确保目标会话/项目环境能运行 `carlos-flywheel`（或 `node <flywheel-root>/bin/carlos-flywheel.mjs`）。
- **OpenCode**：用 `oneday`/项目命令或系统 cron 调用 `carlos-flywheel` CLI；在 OpenCode 中可把上述模板作为自定义命令/任务说明，命令执行由 OpenCode 终端工具完成。
- **Claude Code**：把模板写入项目 `CLAUDE.md`/自定义 slash command，并由系统 cron / launchd / Windows Task Scheduler 每日触发；需要 Claude Code 自己判断时让它调用同样的 `carlos-flywheel` 命令并回传退出码。

## 时区、退出码与状态

- 日期与计划输出使用项目配置的时区（默认 `Asia/Shanghai`）；可在 `init --timezone <IANA>` 指定。
- 退出码与 `--json`/`--dry-run` 约定见 [CLI 约定](cli.md)；`overview` 健康检查有错误时退出码为 `1`。
- 节点锁、回滚校验与显式数据源配置见 [CLI 约定](cli.md)；未配置日志源/会话库时相关命令明确 `skipped`。

## 最小验证原则

- 每个节点都以真实命令输出、退出码为准；没跑过的检查不能写成已通过。
- `journal start` 若遇到 `LOCK_HELD`（同锁被占），记录 holder 并按项目策略处理；不要手工删除未过期锁。
- 任何外发、删除、费用、凭据或跨项目改动都必须先得到用户明确授权。
