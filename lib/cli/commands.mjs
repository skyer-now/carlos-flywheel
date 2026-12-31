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
  console.log(`Carlos Flywheel（自动学习 / 自动开发 / 自动发布编排平台）

用法：
  node bin/carlos-flywheel.mjs init --repo <git仓库> [--id <项目id>] [--workspace <目录>] [--workflow generic] [--dry-run] [--json]
  node bin/carlos-flywheel.mjs project list [--json]
  node bin/carlos-flywheel.mjs project show <id>
  node bin/carlos-flywheel.mjs status [--project <id>] [--json]
  node bin/carlos-flywheel.mjs doctor [--project <id>] [--json]
  node bin/carlos-flywheel.mjs overview [--project <id>] [--json]
  node bin/carlos-flywheel.mjs verify [--project <id>] [--json]
  node bin/carlos-flywheel.mjs <命令> [参数...] [--project <id>] [--json] [--dry-run]
  node bin/carlos-flywheel.mjs --version
  node bin/carlos-flywheel.mjs <命令> --help   # 查看该命令用法与示例

共享命令：
  learn <add|list|search|render|mark|prune>
  task <sync|add|list|claim|update|render>
  journal <start|step|submit-begin|recover|...>
  circuit <check|record|request-approval|...>
  alert <raise|list|ack>
  casebook <list|show|verify|reject|archive|recommend|add>
  triage --source ... --text ...
  spec <create|check|list>
  review <packet|record|check>
  log-review / sentinel / repair-tasks / verify-alert / post-release
  scan-pending-plans / release-jitter / score-pool / window-preflight / verify-release
  weekly-health / state-rollback / sandbox / research-safety / worktree

退出码：0 成功/跳过/预览；1 检查失败或运行错误；2 用法/配置错误或当前 workflow 不支持；3 锁被占用；4 目标已存在。
环境变量：
  CARLOS_FLYWHEEL_HOME     数据根目录（projects/workspaces，默认 ~/.carlos-flywheel）
  CARLOS_FLYWHEEL_PROJECT  默认项目 id
  CARLOS_FLYWHEEL_TIMEZONE 项目时区（默认 Asia/Shanghai）
`);
}

