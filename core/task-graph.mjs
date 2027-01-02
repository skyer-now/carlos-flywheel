#!/usr/bin/env node
/**
 * 自动开发｜结构化任务图（P1，借鉴 Beads：id/依赖/原子认领/尝试记录）
 * 真源：task-graph.jsonl；视图：tasks/graph.md；与 state.requirements.next 同步。
 *
 * 用法：
 *   node core/task-graph.mjs sync [--workspace DIR]
 *   node core/task-graph.mjs add --title <text> --priority P0|P1|P2 [--deps id1,id2] [--source ...] [--evidence file:line]
 *   node core/task-graph.mjs list [--status queued|in_progress|done] [--priority P0]
 *   node core/task-graph.mjs next [--claim --by <runId>]
 *   node core/task-graph.mjs show <id>
 *   node core/task-graph.mjs claim --id <id> --by <runId|session>
 *   node core/task-graph.mjs update --id <id> --status <status> [--outcome <text>] [--attempt]
 *   node core/task-graph.mjs render
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readState, readJsonSafe, writeJsonAtomic, writeTextAtomic, shanghaiDate, redactText, nowIso, withFileLock } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
function parse(argv) {
  const o = { _: [], workspace: DEFAULT_WS, title: null, priority: null, deps: [], source: null, evidence: [], status: null, id: null, by: null, outcome: null, attempt: false, claim: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { o._.push(a); continue; }
    if (a === '--workspace') o.workspace = argv[++i];
    else if (a === '--title') o.title = argv[++i];
    else if (a === '--priority') o.priority = argv[++i];
    else if (a === '--deps') o.deps = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (a === '--source') o.source = argv[++i];
    else if (a === '--evidence') o.evidence.push(argv[++i]);
    else if (a === '--status') o.status = argv[++i];
    else if (a === '--id') o.id = argv[++i];
    else if (a === '--by') o.by = argv[++i];
    else if (a === '--outcome') o.outcome = argv[++i];
    else if (a === '--attempt') o.attempt = true;
    else if (a === '--claim') o.claim = true;
  }
  return o;
}
const args = parse(process.argv.slice(2));
const cmd = args._[0];
const graphFile = path.join(args.workspace, 'task-graph.jsonl');
const lockFile = path.join(args.workspace, 'runs', '.task-graph.lock');
const TASK_STATUSES = new Set(['queued', 'in_progress', 'blocked', 'done', 'cancelled']);
const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
const TASK_PRIORITIES = new Set(Object.keys(PRIORITY_RANK));
function isReady(task, list) {
  if (!task || task.status !== 'queued' || task.claimedBy) return false;
  const deps = Array.isArray(task.deps) ? task.deps : [];
  return deps.every((depId) => { const dep = list.find((x) => x.id === depId); return dep && dep.status === 'done'; });
}
function blockReasons(task, list) {
  if (!task) return ['missing_task'];
  const reasons = [];
  if (task.status !== 'queued') reasons.push('status:' + task.status);
  if (task.claimedBy) reasons.push('claimed:' + task.claimedBy);
  for (const depId of (Array.isArray(task.deps) ? task.deps : [])) {
    const dep = list.find((x) => x.id === depId);
    if (!dep) reasons.push('missing_dep:' + depId);
    else if (dep.status !== 'done') reasons.push('waiting_dep:' + depId);
  }
  return reasons;
}
function loadLearnings() {
  const file = path.join(args.workspace, 'learnings.jsonl');
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch { /* 忽略坏行 */ }
  }
  return out;
}

function load() {
  if (!fs.existsSync(graphFile)) return [];
  const out = [];
  for (const l of fs.readFileSync(graphFile, 'utf8').split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}
function save(list) {
  writeTextAtomic(graphFile, list.map((x) => JSON.stringify(x)).join('\n') + (list.length ? '\n' : ''));
  render(list);
}
function render(list) {
  const lines = ['# 自动开发任务图', '', `> 生成时间：${nowIso()}；共 ${list.length} 项。`, '', '| id | 优先级 | 状态 | 标题 | 依赖 | 尝试 | 认领 | 结果 |', '|---|---|---|---|---|---|---|---|'];
  for (const t of [...list].sort((a, b) => String(a.priority || 'P9').localeCompare(String(b.priority || 'P9')))) {
    lines.push(`| ${t.id} | ${t.priority || '-'} | ${t.status} | ${String(t.title || '').replace(/\|/g, '\\|')} | ${(t.deps || []).join(',') || '-'} | ${t.attempts || 0} | ${t.claimedBy || '-'} | ${String(t.outcome || '-').replace(/\|/g, '\\|')} |`);
  }
  lines.push('');
  writeTextAtomic(path.join(args.workspace, 'tasks', 'graph.md'), lines.join('\n') + '\n');
}
function withLock(fn) {
  const info = { kind: 'task-graph', pid: process.pid, runId: 'taskgraph-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') };
  return withFileLock(lockFile, info, fn, { ttlMinutes: 5, timeoutMs: 20000 });
}

if (cmd === 'add') {
  if (!args.title) { console.error('add requires --title'); process.exit(2); }
  const priority = args.priority || 'P2';
  if (!TASK_PRIORITIES.has(priority)) {
    console.log(JSON.stringify({ ok: false, code: 'INVALID_PRIORITY', priority, message: '无效任务优先级：' + priority + '；可用优先级：' + [...TASK_PRIORITIES].join('、') }, null, 2));
    process.exit(2);
  }
  const res = withLock(() => {
    const list = load();
    const missingDeps = (args.deps || []).filter((d) => !list.some((x) => x.id === d));
    if (missingDeps.length) return { ok: false, code: 'DEP_NOT_FOUND', deps: missingDeps, message: '依赖任务不存在：' + missingDeps.join('、') };
    const id = 'T-' + crypto.createHash('sha1').update(args.title + '|' + (args.source || '')).digest('hex').slice(0, 8);
    const existing = list.find((x) => x.id === id);
    if (existing) return { ok: true, duplicate: true, task: existing };
    const task = { id, title: redactText(args.title, 200), priority, status: 'queued', deps: args.deps, attempts: 0, outcome: null, claimedBy: null, source: args.source || 'manual', evidence: args.evidence, createdAt: nowIso(), updatedAt: nowIso() };
    list.push(task);
    save(list);
    return { ok: true, task };
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(2);
} else if (cmd === 'next') {
  if (args.claim && !args.by) { console.error('task next --claim 需要 --by <runId>'); process.exit(2); }
  const res = withLock(() => {
    const list = load();
    const ready = list.filter((t) => isReady(t, list)).sort((a, b) => {
      const ar = PRIORITY_RANK[a.priority] ?? 9, br = PRIORITY_RANK[b.priority] ?? 9;
      return ar - br || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id));
    });
    const task = ready[0] || null;
    const blocked = list.filter((t) => t && t.status !== 'done' && t.status !== 'cancelled' && !isReady(t, list))
      .map((t) => ({ id: t.id, title: t.title || null, status: t.status || null, reasons: blockReasons(t, list) }))
      .slice(0, 20);
    if (!task) return { ok: true, task: null, readyCount: 0, reason: 'no_ready_task', blockersCount: blocked.length, blockers: blocked };
    if (args.claim) {
      task.status = 'in_progress';
      task.claimedBy = args.by;
      task.updatedAt = nowIso();
      save(list);
    }
    return { ok: true, task, readyCount: ready.length, claimed: Boolean(args.claim), blockersCount: blocked.length, blockers: blocked };
  });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'show') {
  const id = args.id || args._[1];
  if (!id) { console.error('task show 需要任务 id，例如：task show <taskId>'); process.exit(2); }
  const list = load();
  const task = list.find((x) => x.id === id);
  if (!task) { console.log(JSON.stringify({ ok: false, code: 'NOT_FOUND', id }, null, 2)); process.exit(1); }
  const deps = (Array.isArray(task.deps) ? task.deps : []).map((depId) => {
    const dep = list.find((x) => x.id === depId);
    return { id: depId, title: dep ? dep.title : null, status: dep ? dep.status : 'missing', done: Boolean(dep && dep.status === 'done') };
  });
  const dependents = list.filter((x) => (Array.isArray(x.deps) ? x.deps : []).includes(id)).map((x) => ({ id: x.id, title: x.title || null, status: x.status || null }));
  const linkedLearnings = loadLearnings().filter((l) => l && (l.taskId === id || l.requirementId === id));
  console.log(JSON.stringify({
    ok: true, task, ready: isReady(task, list), deps, dependents,
    blockers: blockReasons(task, list), linkedLearnings, linkedLearningsCount: linkedLearnings.length,
  }, null, 2));
} else if (cmd === 'list') {
  let list = load();
  if (args.status) list = list.filter((x) => x.status === args.status);
  if (args.priority) list = list.filter((x) => x.priority === args.priority);
  console.log(JSON.stringify({ ok: true, count: list.length, tasks: list }, null, 2));
} else if (cmd === 'claim') {
  if (!args.id || !args.by) { console.error('claim requires --id --by'); process.exit(2); }
  const res = withLock(() => {
    const list = load();
    const t = list.find((x) => x.id === args.id);
    if (!t) return { ok: false, code: 'NOT_FOUND' };
    if (t.status === 'done') return { ok: false, code: 'ALREADY_DONE' };
    if (t.claimedBy && t.claimedBy !== args.by) return { ok: false, code: 'CLAIMED', by: t.claimedBy };
    const deps = (t.deps || []).map((d) => list.find((x) => x.id === d)).filter(Boolean);
    if (deps.some((d) => d.status !== 'done')) return { ok: false, code: 'DEPS_PENDING', deps: deps.filter((d) => d.status !== 'done').map((d) => d.id) };
    t.claimedBy = args.by; t.status = 'in_progress'; t.updatedAt = nowIso(); save(list);
    return { ok: true, task: t };
  });
  console.log(JSON.stringify(res, null, 2)); process.exit(res.ok ? 0 : 1);
} else if (cmd === 'update') {
  if (!args.id || !args.status) { console.error('update requires --id --status'); process.exit(2); }
  if (!TASK_STATUSES.has(args.status)) { console.error('无效任务状态：' + args.status + '；可用状态：' + [...TASK_STATUSES].join('、')); process.exit(2); }
  if (args.status === 'done' && (!args.outcome || !String(args.outcome).trim())) {
    console.log(JSON.stringify({ ok: false, code: 'OUTCOME_REQUIRED', message: 'task update --status done 需要非空 --outcome' }, null, 2));
    process.exit(2);
  }
  const res = withLock(() => {
    const list = load();
    const t = list.find((x) => x.id === args.id);
    if (!t) return { ok: false, code: 'NOT_FOUND' };
    t.status = args.status; t.updatedAt = nowIso();
    if (args.outcome) t.outcome = redactText(args.outcome, 160);
    if (args.attempt) t.attempts = (t.attempts || 0) + 1;
    if (args.status === 'done' || args.status === 'cancelled') t.claimedBy = null;
    save(list);
    return { ok: true, task: t };
  });
  console.log(JSON.stringify(res, null, 2)); process.exit(res.ok ? 0 : 1);
} else if (cmd === 'sync') {
  const res = withLock(() => {
    const list = load();
    let state;
    try { state = readState(args.workspace); } catch { return { ok: false, code: 'STATE_INVALID' }; }
    const reqs = (state.requirements && Array.isArray(state.requirements.next)) ? state.requirements.next : [];
    let added = 0;
    for (const r of reqs) {
      if (!r || !r.id) continue;
      if (list.find((x) => x.id === r.id)) continue;
      list.push({ id: r.id, title: redactText(r.title || r.direction || r.id, 200), priority: r.severity || 'P1', status: r.status === 'done' ? 'done' : (r.status === 'in_progress' ? 'in_progress' : 'queued'), deps: [], attempts: 0, outcome: r.resolvedBy || null, claimedBy: null, source: r.source || 'requirements', evidence: r.evidence ? [r.evidence] : [], createdAt: r.addedAt || nowIso(), updatedAt: nowIso() });
      added++;
    }
    // 同步 backlog.md 中未勾选条目（source=backlog）
    let backlogAdded = 0;
    const backlogFile = path.join(args.workspace, 'backlog.md');
    if (fs.existsSync(backlogFile)) {
      const lines = fs.readFileSync(backlogFile, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const m = /^\s*-\s*\[ \]\s+(.+)$/.exec(line);
        if (!m) continue;
        const title = redactText(m[1].replace(/\*\*/g, '').trim(), 160);
        if (!title) continue;
        const id = 'B-' + crypto.createHash('sha1').update(title).digest('hex').slice(0, 8);
        if (list.find((x) => x.id === id)) continue;
        const prio = /P0|首个方向|优先/.test(title) ? 'P0' : (/P1/.test(title) ? 'P1' : 'P2');
        list.push({ id, title, priority: prio, status: 'queued', deps: [], attempts: 0, outcome: null, claimedBy: null, source: 'backlog', evidence: [], createdAt: nowIso(), updatedAt: nowIso() });
        backlogAdded++;
      }
    }
    // 同步候选池表格行（source=candidate-pool，仅未完成/无匹配项）
    let poolAdded = 0;
    const researchDir = path.join(args.workspace, 'research');
    if (fs.existsSync(researchDir)) {
      for (const f of fs.readdirSync(researchDir).filter((x) => /-pool\.md$/.test(x)).sort().slice(-3)) {
        const lines = fs.readFileSync(path.join(researchDir, f), 'utf8').split(/\r?\n/);
        for (const line of lines) {
          if (!/^\s*\|/.test(line)) continue;
          const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
          if (cells.length < 2) continue;
          const first = cells[0];
          if (!first || /^[-:\s]+$/.test(first) || /^(优先级|方向|候选方向|维度|序号|分数|候选|P[0-3]|#?\d+(\.\d+)?)$/.test(first)) continue;
          const title = redactText(first.replace(/\*\*/g, ''), 160);
          if (!title || title.length < 2) continue;
          const id = 'C-' + crypto.createHash('sha1').update(title).digest('hex').slice(0, 8);
          if (list.find((x) => x.id === id)) continue;
          list.push({ id, title, priority: 'P2', status: 'queued', deps: [], attempts: 0, outcome: null, claimedBy: null, source: 'candidate-pool:' + f, evidence: [], createdAt: nowIso(), updatedAt: nowIso() });
          poolAdded++;
        }
      }
    }
    save(list);
    return { ok: true, added, backlogAdded, poolAdded, count: list.length };
  });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'render') {
  const res = withLock(() => {
    const list = load(); render(list);
    return { ok: true, count: list.length, file: 'tasks/graph.md' };
  });
  console.log(JSON.stringify(res, null, 2));
} else {
  console.error('Unknown command. Use sync|add|list|next|show|claim|update|render'); process.exit(2);
}
