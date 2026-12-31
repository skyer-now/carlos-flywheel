// RUNBOOK 契约校验：verify 与 doctor 共用同一套已知命令与遗留脚本检查。
import { FORWARD } from './commands.mjs';

const KNOWN_COMMANDS = new Set([...Object.keys(FORWARD), 'init', 'status', 'verify', 'project', 'doctor', 'overview', 'help']);

const COMMAND_RE = /carlos-flywheel(?:\.mjs)?\s+([a-z][a-z-]*)/g;
const LEGACY_RE = /(?:node\s+)?(?:scripts\/)?(?:hub|realtime-log-sentinel|daily-log-review|generate-repair-tasks|verify-alert-evidence|scan-pending-plans|release-jitter|score-pool|window-preflight|verify-release)\.mjs\b/g;

export function checkRunbookContract(text) {
  const rb = String(text || '');
  const used = [...new Set([...rb.matchAll(COMMAND_RE)].map((m) => m[1]))];
  const unknown = used.filter((c) => !KNOWN_COMMANDS.has(c));
  const legacyHits = [...rb.matchAll(LEGACY_RE)].map((m) => m[0]);
  const reasons = [];
  if (used.length === 0) reasons.push('未发现可校验的 carlos-flywheel 命令引用');
  if (unknown.length) reasons.push('未知子命令：' + unknown.join(','));
  if (legacyHits.length) reasons.push(`残留旧脚本写法 ${legacyHits.length} 处，如 ${legacyHits.slice(0, 2).join(' ')}`);
  const ok = reasons.length === 0;
  return {
    ok,
    used,
    unknown,
    legacyHits,
    reason: reasons.join('；'),
    detail: ok
      ? `引用 ${used.length} 个命令均存在，无旧脚本写法`
      : reasons.join('；'),
  };
}
