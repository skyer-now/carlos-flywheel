# Carlos Flywheel（卡洛斯飞轮）

本地自动学习、自动开发与自动发布编排平台。  
**定位**：面向需要持续维护代码项目的开发者，本地运行、状态可核对、发布可追溯；可独立使用，**可选**集成 Carlos Flow 做门禁/验证，不依赖 Carlos Flow。

> 曾用暂名 Carlos Hub；2026-12-30 正式定名 Carlos Flywheel（卡洛斯飞轮）。入口为 `bin/carlos-flywheel.mjs`，环境变量统一为 `CARLOS_FLYWHEEL_*`。
>
> GitHub：<https://github.com/skyer-now/carlos-flywheel> · npm：`carlos-flywheel` · License：Apache-2.0

## 核心闭环

- **自动学习**：日志复盘、哨兵、告警证据核验、失败分诊、经验库/案例库、发布后效果复盘、周报
- **自动开发**：待实施计划扫描、候选评分、规格、任务图、运行锁、熔断、沙箱/worktree、独立复核
- **自动发布**：随机窗口、今日计划、窗口预检、门禁、CI 等待、tag/npm 发布、发布后核验
- **可选集成**：Carlos Flow（验证/门禁 provider）、Cindy、OpenCode、GitHub Actions、npm

## 安装与 5 分钟上手

发布后可通过 npm 安装（当前仓库已按公开发布准备）：

```bash
npm install -g carlos-flywheel
carlos-flywheel --help
```

未安装前可在源码目录用 `node bin/carlos-flywheel.mjs` 代替 `carlos-flywheel`。准备一个真实 Git 仓库后，完整可复制流程如下：

```bash
# 默认数据目录为 ~/.carlos-flywheel；可用 CARLOS_FLYWHEEL_HOME 覆盖
carlos-flywheel init --repo <repo-path> --dry-run   # 可选：预览将创建的项目/工作区
carlos-flywheel init --repo <repo-path>             # 生成项目配置、工作区、state.json v2 与 RUNBOOK

carlos-flywheel project list
carlos-flywheel project show <project-id>
carlos-flywheel verify --project <project-id>
carlos-flywheel doctor --project <project-id>       # 只读健康检查
carlos-flywheel overview --project <project-id>     # 一屏状态看板

carlos-flywheel learn add --project <project-id> --type lesson --summary "先复现再修复，补负对照"
carlos-flywheel learn list --project <project-id> --status open

carlos-flywheel task add --project <project-id> --title "首个可验证任务" --priority P1
carlos-flywheel task list --project <project-id>

carlos-flywheel journal start --project <project-id> --lock summary --window 11:00
# 记下输出中的 runId，然后：
carlos-flywheel journal finish --project <project-id> --run <runId> --result skipped
# 异常恢复：默认只看过期锁，确认后加 --apply 清理
carlos-flywheel journal recover --project <project-id>

carlos-flywheel weekly-health --project <project-id>
carlos-flywheel sentinel --project <project-id> --dry-run
```

- 完整示例见 [examples/README.md](examples/README.md)
- 通用 RUNBOOK 模板见 [templates/generic-RUNBOOK.md](templates/generic-RUNBOOK.md)，示例见 [examples/generic-runbook.example.md](examples/generic-runbook.example.md)
- 自动循环接入（Cindy / OpenCode / Claude Code 每日 4 节点模板）见 [docs/automation-loop.md](docs/automation-loop.md)
- OpenCode 调用说明见 [docs/opencode-cli.md](docs/opencode-cli.md)

## 目录

- `core/`：共享内核脚本（状态/锁、任务、运行日志、学习、证据、发布支撑）
- `adapters/<workflow>/`：工作流适配脚本（当前 `public-release/`）与共享辅助模块
- `bin/carlos-flywheel.mjs`：统一入口 CLI（npm bin：`carlos-flywheel`）
- `lib/`：CLI 模块（项目配置/验证/状态查询与命令表）
- `scripts/migrate-to-flywheel.mjs`：旧 Hub 目录/数据目录 → Flywheel 数据目录迁移（默认 dry-run）
- `templates/`：generic 工作流 RUNBOOK 模板（`carlos-flywheel init` 使用）
- `docs/`：5 分钟上手/自动循环接入、OpenCode CLI、许可证审计、同名命令合并记录、run-journal 试点说明
- `examples/`：不依赖 Carlos Flow 的最小示例
- 运行数据不在源码仓库中：默认在 `CARLOS_FLYWHEEL_HOME`（默认 `~/.carlos-flywheel`），按项目隔离。

## 常用命令

```bash
carlos-flywheel init --repo <repo-path>
carlos-flywheel project list
carlos-flywheel project show <project-id>
carlos-flywheel verify --project <project-id>
carlos-flywheel status --project <project-id>
carlos-flywheel doctor --project <project-id>
carlos-flywheel overview --project <project-id>

carlos-flywheel learn list --project <project-id>
carlos-flywheel task list --project <project-id>
carlos-flywheel journal start --project <project-id> --lock summary --window 11:00
carlos-flywheel circuit check --project <project-id>
carlos-flywheel sentinel --project <project-id> --dry-run
carlos-flywheel log-review --project <project-id> --dry-run
carlos-flywheel weekly-health --project <project-id>
```

## 与 Carlos Flow 的关系

- **Carlos Flow**：单次 AI 改动的门禁/验收证据层（作用域、真实验证、负对照、复核、审计、还原计划）。
- **Carlos Flywheel**：跨任务、跨版本的自动学习/开发/发布编排平台。
- 关系：**Flow 管住一次改动，Flywheel 驱动持续循环**；Flywheel 可选接入 Flow，也可独立用通用测试/验证运行。

## 边界

- Flywheel 不替代 Carlos Flow 门禁内核，但可作为独立产品运行。
- 发布/外部动作仍受项目工作流和宿主授权控制，不绕过隐私过滤与门禁。
- Flywheel 自身不提供常驻调度器；定时触发由宿主或系统定时器负责。
- 数据目录默认 `~/.carlos-flywheel`，升级或迁移前建议备份该目录。

## 许可证

Apache-2.0，见 `LICENSE` 与 `NOTICE`；许可证审计见 `docs/license-audit.md`。
