// CLI 静态命令表与帮助文本（由 bin/carlos-flywheel.mjs 使用）。
import { TOP_HELP } from '../i18n.mjs';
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

export function printHelp(lang = 'en') {
  console.log(TOP_HELP[lang] || TOP_HELP.en);
}
