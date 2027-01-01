// CLI 静态命令表与帮助文本（由 bin/carlos-flywheel.mjs 使用）。
export const CORE_SCRIPTS = [
  'state-io.mjs', 'run-journal.mjs', 'circuit-breaker.mjs', 'learnings.mjs', 'task-graph.mjs',
  'alert.mjs', 'state-rollback.mjs', 'auto-dev-casebook.mjs', 'failure-triage.mjs',
  'research-safety.mjs', 'sandbox-run.mjs', 'worktree-isolate.mjs', 'weekly-health.mjs',
  'review-precheck.mjs', 'spec.mjs', 'daily-log-review.mjs', 'realtime-log-sentinel.mjs',
  'verify-alert-evidence.mjs', 'generate-repair-tasks.mjs', 'post-release-review.mjs', 'log-noise.mjs',
];

export const WORKFLOWS = new Set(['public-release', 'generic']);

export const FORWARD = {
  learn: { script: 'learnings.mjs', workspace: true, repo: false },
  task: { script: 'task-graph.mjs', workspace: true, repo: false },
  journal: { script: 'run-journal.mjs', workspace: true, repo: true },
  circuit: { script: 'circuit-breaker.mjs', workspace: true, repo: false },
  alert: { script: 'alert.mjs', workspace: true, repo: false },
  casebook: { script: 'auto-dev-casebook.mjs', workspace: true, repo: false },
  triage: { script: 'failure-triage.mjs', workspace: true, repo: false },
  spec: { script: 'spec.mjs', workspace: true, repo: false },
  review: { script: 'review-precheck.mjs', workspace: true, repo: true },
  'log-review': { script: 'daily-log-review.mjs', workspace: true, repo: false },
  sentinel: { script: 'realtime-log-sentinel.mjs', workspace: true, repo: false },
  'repair-tasks': { script: 'generate-repair-tasks.mjs', workspace: true, repo: false },
  'verify-alert': { script: 'verify-alert-evidence.mjs', adapter: 'verify-alert-evidence.mjs', workspace: true, repo: false },
  'scan-pending-plans': { script: null, adapter: 'scan-pending-plans.mjs', workspace: true, repo: false },
  'release-jitter': { script: null, adapter: 'release-jitter.mjs', workspace: true, repo: false },
  'score-pool': { script: null, adapter: 'score-pool.mjs', workspace: true, repo: false },
  'window-preflight': { script: null, adapter: 'window-preflight.mjs', workspace: true, repo: true },
  'verify-release': { script: null, adapter: 'verify-release.mjs', workspace: true, repo: true },
  'post-release': { script: 'post-release-review.mjs', workspace: true, repo: false },
  'weekly-health': { script: 'weekly-health.mjs', workspace: true, repo: true },
  'state-rollback': { script: 'state-rollback.mjs', workspace: true, repo: false },
  sandbox: { script: 'sandbox-run.mjs', workspace: true, repo: false },
  'research-safety': { script: 'research-safety.mjs', workspace: false, repo: false },
  worktree: { script: 'worktree-isolate.mjs', workspace: false, repo: true },
};

export function printHelp() {
  console.log(`Carlos Flywheel（卡洛斯飞轮）— 本地自动学习 / 自动开发 / 自动发布编排

用法：
  carlos-flywheel <命令> [参数...] [--project <id>] [--json] [--dry-run]
  carlos-flywheel <命令> --help | carlos-flywheel help <命令>   # 查看该命令用法与示例
  carlos-flywheel --version | --help

个人主线入口（generic 工作流即可用）：
  init --repo <git仓库> [--id <id>] [--workflow generic|public-release] [--dry-run]
  project list [--json] | project show <id> [--json]
  verify --project <id>     只读校验配置、仓库、状态、RUNBOOK 契约与内核脚本
  doctor --project <id>     只读健康检查
  overview --project <id>   一屏状态看板
  status --project <id>     项目状态摘要

学习（group: 学习）：
  learn <add|list|search|render|mark|prune>       经验库（默认人类可读，--json 机器格式）
  log-review / sentinel                          日志复盘与哨兵（需显式配置日志源，否则 skipped）
  triage --source ... --text ...                 失败分诊
  casebook <list|show|verify|reject|archive|recommend|add>  案例库
  spec <create|check|list>                       版本规格
  review <packet|record|check>                   独立复核记录
  research-safety sanitize                       研究材料脱敏

开发与运行（group: 开发）：
  task <sync|add|list|next|show|claim|update|render>        任务图（默认人类可读）
  journal <start|step|finish|status|list|recover|...>       运行记录与锁（默认人类可读）
  circuit <check|record|trip|reset|request-approval|...>    熔断与审批闸门
  alert <raise|list|ack>                         告警队列
  repair-tasks / verify-alert / post-release    修复任务、告警核验、发布后复盘
  weekly-health / state-rollback / sandbox / worktree      周报、状态回滚、沙箱、worktree

发布（仅 workflow=public-release，group: 发布）：
  scan-pending-plans / release-jitter / score-pool / window-preflight / verify-release
  说明：generic 工作流调用发布类命令会返回 WORKFLOW_ADAPTER_MISSING 指引（退出码 2），不会报“脚本不存在”。
  可选适配器 scan-pending-plans 读取会话库需 Node.js >=22.5；核心命令支持 Node.js >=20。

输出约定：
  默认人类可读（learn/task/journal 及顶层命令）；加 --json 输出机器可读 JSON（stdout 仅结构化结果，人类提示与错误走 stderr）。

退出码：0 成功/跳过/预览；1 检查失败或运行错误；2 用法/配置错误或当前 workflow 不支持；3 锁被占用；4 目标已存在。
环境变量：
  CARLOS_FLYWHEEL_HOME     数据根目录（projects/workspaces，默认 ~/.carlos-flywheel）
  CARLOS_FLYWHEEL_PROJECT  默认项目 id
  CARLOS_FLYWHEEL_TIMEZONE 项目时区（默认 Asia/Shanghai）
`);
}
