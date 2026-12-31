// Carlos Flywheel 共享运行时：参数解析、时间/路径工具、日志读取、告警目录与工作区投影。
// 不依赖任何适配器；所有工作区与日志源由调用方显式传入（或由 CLI 从项目配置注入）。
import fs from 'node:fs';
import path from 'node:path';
import { withStateLock, writeTextAtomic } from './state-io.mjs';

export { writeTextAtomic };

export const SENTINEL_START = '<!-- SENTINEL-AUTO-QUEUE:START -->';
export const SENTINEL_END = '<!-- SENTINEL-AUTO-QUEUE:END -->';
export const P1_POOL_START = '<!-- SENTINEL-P1-POOL:START -->';
export const P1_POOL_END = '<!-- SENTINEL-P1-POOL:END -->';
export const DEFAULT_LOG_SOURCES = [
  { name: 'gate-audit', rel: 'gate-audit' },
  { name: 'judge', rel: 'judge/events' },
  { name: 'gate-usage', rel: 'gate-usage' },
];

export function pad2(n) { return String(n).padStart(2, '0'); }

// Asia/Shanghai = UTC+8，无夏令时。
export function shanghaiParts(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  const date = `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
  const time = `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`;
  const iso = `${date}T${time}:${pad2(t.getUTCSeconds())}+08:00`;
  const minutes = t.getUTCHours() * 60 + t.getUTCMinutes();
  return { date, time, iso, minutes };
}

export function shanghaiDateOffset(baseDate, days) {
  const [y, m, d] = baseDate.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86400000;
  const t = new Date(ms);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function isoFromShanghai(date, minutes) {
  const hh = pad2(Math.floor(minutes / 60)), mm = pad2(minutes % 60);
  return `${date}T${hh}:${mm}:00+08:00`;
}

export function tomorrow(date) { return shanghaiDateOffset(date, 1); }

export function parseArgs(argv = process.argv.slice(2)) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--record') args.record = true;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

export function resolveWorkspace(args = {}, env = process.env) {
  const value = args.workspace || env.CARLOS_FLYWHEEL_WORKSPACE || null;
  if (!value) throw new Error('缺少 workspace：请传 --workspace 或设置 CARLOS_FLYWHEEL_WORKSPACE');
  return path.resolve(String(value));
}

/** 从项目配置/显式参数解析日志源；未提供 logHome 时返回 null（不得隐式读取用户主目录日志）。 */
export function resolveLogConfig({ args = {}, env = process.env } = {}) {
  const rawHome = args.home || args['log-home'] || env.CARLOS_FLYWHEEL_LOG_HOME || null;
  if (!rawHome) return null;
  const home = path.resolve(String(rawHome));
  let rawSources = args['log-sources'] || env.CARLOS_FLYWHEEL_LOG_SOURCES || null;
  let sources = DEFAULT_LOG_SOURCES;
  if (rawSources) {
    let parsed = rawSources;
    if (typeof rawSources === 'string') {
      try { parsed = JSON.parse(rawSources); } catch { throw new Error('logSources 必须是 JSON 数组，例如 [{"name":"gate-audit","rel":"gate-audit"}]'); }
    }
    if (!Array.isArray(parsed) || !parsed.length) throw new Error('logSources 必须是非空数组');
    sources = parsed.map((item) => {
      if (!item || typeof item !== 'object' || !item.name || !item.rel) throw new Error('logSources 每项需包含 name 与 rel');
      return { name: String(item.name), rel: String(item.rel) };
    });
  }
  return { home, sources };
}

export function sourceRel(logConfig, name) {
  if (!logConfig) return null;
  const hit = (logConfig.sources || []).find((s) => s.name === name);
  return hit ? hit.rel : null;
}

export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
export function logPath(home, sourceRel, date) { return path.join(home, sourceRel, `${date}.jsonl`); }

export function readJsonl(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { exists: false, lines: [], total: 0, valid: 0, corrupt: [] }; }
  const raw = text.split(/\r?\n/);
  if (raw.length && raw[raw.length - 1] === '') raw.pop();
  const lines = [];
  const corrupt = [];
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    if (!line.trim()) { lines.push({ line: i + 1, obj: null, empty: true }); continue; }
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) lines.push({ line: i + 1, obj });
      else { corrupt.push({ line: i + 1 }); lines.push({ line: i + 1, obj: null, corrupt: true }); }
    } catch {
      corrupt.push({ line: i + 1 }); lines.push({ line: i + 1, obj: null, corrupt: true });
    }
  }
  const valid = lines.filter((l) => l.obj).length;
  return { exists: true, lines, total: lines.length, valid, corrupt };
}

export function readLineAt(file, lineNo) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const raw = text.split(/\r?\n/);
    if (lineNo < 1 || lineNo > raw.length) return { exists: false };
    return { exists: true, text: raw[lineNo - 1] };
  } catch { return { exists: false }; }
}

// 摩擦签名：仅由固定枚举构成，不含用户文本。
export function frictionSignature(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.type === 'decision') {
    if (obj.kind === 'blocked') return 'decision:blocked';
    if (obj.kind === 'card_cancelled') return 'decision:card_cancelled';
    if (obj.kind === 'verdict_denied') return 'decision:verdict_denied';
    if (obj.kind === 'advisory_submit' && obj.verdict === 'FAIL') return 'decision:advisory_submit:FAIL';
    if (obj.kind === 'audit_axis_submitted' && obj.verdict === 'FAIL') return 'decision:audit_axis_submitted:FAIL';
    return null;
  }
  if (obj.type === 'run') {
    if (obj.kind === 'falsify_denied') return 'run:falsify_denied';
    if (obj.kind === 'falsify' && typeof obj.verdict === 'string' && obj.verdict !== 'meaningful') return `run:falsify:${obj.verdict}`;
    if (obj.kind === 'verify_result' && (obj.ok === false || (typeof obj.exitCode === 'number' && obj.exitCode !== 0))) return 'run:verify_result:FAIL';
    return null;
  }
  return null;
}

export const ALERT_CATALOG = {
  AUDIT_JSON_CORRUPT: {
    severity: 'P0', rank: 0, target: 'next-iteration-first', mustFixNext: true, suggestedL: 5,
    title: '审计日志出现无法解析的完整 JSON 行',
    direction: '排查 gate-audit 写入来源与损坏行，恢复审计链可解析性并补充写入保护',
  },
  AUDIT_CHAIN_BREAK: {
    severity: 'P0', rank: 0, target: 'next-iteration-first', mustFixNext: true, suggestedL: 5,
    title: '审计日志哈希链断裂（prevHash 与上一条 hash 不一致）',
    direction: '排查 prevHash/hash 计算、并发追加与快照回滚路径，修复链断裂根因并补充回归',
  },
  RESTORE_FAILED: {
    severity: 'P0', rank: 0, target: 'next-iteration-first', mustFixNext: true, suggestedL: 5,
    title: '负对照恢复失败（restore_ok=false 或存在恢复不一致文件）',
    direction: '排查 falsify 备份/恢复流程与工作区并发改动，确保负对照后文件完全恢复',
  },
  LOG_JSON_CORRUPT: {
    severity: 'P1', rank: 1, target: 'next-iteration-candidate', mustFixNext: false, suggestedL: 5,
    title: 'judge/events 或 gate-usage 日志出现损坏 JSON 行',
    direction: '排查日志写入截断与并发，补充损坏行隔离或原子追加保护',
  },
  REPEATED_FRICTION: {
    severity: 'P1', rank: 1, target: 'next-iteration-candidate', mustFixNext: false, suggestedL: 5,
    title: '30 分钟内同一摩擦签名重复 ≥3 次',
    direction: '按摩擦签名定位重复阻断/失败根因，修复后补充回归用例',
  },
};

export function sentinelBlock(requirements) {
  const items = (requirements || []).filter((r) => r.status !== 'done');
  if (!items.length) return `${SENTINEL_START}\n（暂无哨兵自动入队项）\n${SENTINEL_END}`;
  const rows = items.slice()
    .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || (b.occurrences || 0) - (a.occurrences || 0))
    .map((r) => `- [ ] **${r.severity} · ${r.code}**：${r.title}（key: \`${r.key}\`，出现 ${r.occurrences || 1} 次，状态 ${r.status}${r.taskFile ? `，任务卡 \`${r.taskFile}\`` : ''}）`);
  return `${SENTINEL_START}\n${rows.join('\n')}\n${SENTINEL_END}`;
}

export function updateBacklogSentinel(workspace, requirements) {
  const backlogFile = path.join(workspace, 'backlog.md');
  return withStateLock(workspace, () => {
    let text = '';
    try { text = fs.readFileSync(backlogFile, 'utf8'); } catch { text = '# 需求候选与技术积压池 (Backlog)\n'; }
    const block = sentinelBlock(requirements);
    const start = text.indexOf(SENTINEL_START);
    if (start >= 0) {
      const end = text.indexOf(SENTINEL_END, start);
      if (end >= 0) {
        writeTextAtomic(backlogFile, text.slice(0, start) + block + text.slice(end + SENTINEL_END.length));
        return;
      }
    }
    const sep = text.endsWith('\n') ? '\n' : '\n\n';
    writeTextAtomic(backlogFile, text + sep + '## 哨兵自动入队\n\n' + block + '\n');
  });
}

export function bumpPatchVersion(version) {
  const m = String(version || '0.0.0').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

// 下一版自动开发目标：暂停或已有待发布版本时从下一自然日 09:30 开始；否则取当天最近一个开发节点。
export function nextAutoDevTarget(state, now = new Date()) {
  const parts = shanghaiParts(now);
  const date = parts.date;
  const paused = Boolean(state?.pause?.active);
  const preparedReady = state?.prepared?.status === 'ready' && Boolean(state.prepared.version);
  if (paused || preparedReady) {
    return { date: tomorrow(date), node: '0930', reason: paused ? 'pause_active' : 'prepared_ready' };
  }
  const nodes = [
    { node: '0930', minutes: 9 * 60 + 30 },
    { node: '1100', minutes: 11 * 60 },
    { node: '1700', minutes: 17 * 60 },
  ];
  for (const n of nodes) {
    if (parts.minutes < n.minutes) return { date, node: n.node, reason: 'next_node' };
  }
  return { date: tomorrow(date), node: '0930', reason: 'day_rollover' };
}

export function releaseWindowForTarget(target) {
  if (!target) return null;
  if (target.node === '0930') return { date: target.date, windowKey: '1100' };
  if (target.node === '1100') return { date: target.date, windowKey: '1700' };
  return { date: tomorrow(target.date), windowKey: '1100' };
}

export function updatePoolSentinel(workspace, requirements, nextVersionPlan, date) {
  const researchDir = path.join(workspace, 'research');
  return withStateLock(workspace, () => {
    ensureDir(researchDir);
    const file = path.join(researchDir, `${date}-pool.md`);
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = `# ${date} 候选池\n`; }
    const items = (requirements || []).filter((r) => r.severity === 'P1' && r.status !== 'done');
    const plan = nextVersionPlan || {};
    const lines = [P1_POOL_START, `## 哨兵 P1 自动候选（下一版 ${plan.version || '待定'}）`];
    if (!items.length) lines.push('（暂无待处理 P1 候选）');
    else {
      const target = `${plan.targetDate || date} ${plan.targetNode || '0930'}`;
      const win = plan.releaseWindow ? `${plan.releaseWindow.date} ${plan.releaseWindow.windowKey}` : '待定';
      lines.push(`- 目标开发节点：${target}；目标发版窗口：${win}`);
      for (const r of items) lines.push(`- [ ] **P1 · ${r.code}**：${r.title}（id: \`${r.id}\`，出现 ${r.occurrences || 1} 次，mustFixNext=${r.mustFixNext === true}${r.taskFile ? `，任务卡 \`${r.taskFile}\`` : ''}）`);
    }
    lines.push(P1_POOL_END);
    const block = lines.join('\n');
    const start = text.indexOf(P1_POOL_START);
    if (start >= 0) {
      const end = text.indexOf(P1_POOL_END, start);
      if (end >= 0) {
        writeTextAtomic(file, text.slice(0, start) + block + text.slice(end + P1_POOL_END.length));
        return file;
      }
    }
    const sep = text.endsWith('\n') ? '\n' : '\n\n';
    writeTextAtomic(file, text + sep + '## 哨兵 P1 自动候选\n\n' + block + '\n');
    return file;
  });
}
