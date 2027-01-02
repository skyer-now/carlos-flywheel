#!/usr/bin/env node
/**
 * Carlos Flywheel｜结构化经验库
 *
 * 真源：learnings.jsonl（追加式）；learnings.md 由 render 生成（可重建）。
 * 幂等：id 由 dedupeKey 派生，重复 add 不重复写入。
 *
 * 用法：
 *   node core/learnings.mjs add --type <type> --summary <text> [--task-id <taskId>] [--direction] [--version] [--requirement-id] [--submission-id] [--release-id] [--evidence file:line] [--tags a,b] [--revisit-when YYYY-MM-DD] [--source-run id]
 *   node core/learnings.mjs list [--status open] [--type t] [--tag x] [--task-id <taskId>]
 *   node core/learnings.mjs search --query <text>
 *   node core/learnings.mjs render
 *   node core/learnings.mjs mark --id L-xxxx --status applied|superseded --by <version> [--superseded-by L-yyyy]
 *   node core/learnings.mjs prune --older-than 90d --status superseded [--apply]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { appendJsonl, writeTextAtomic, redactText, nowIso, shanghaiDate, updateState, withFileLock } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = path.resolve(__dirname, '..');
const TYPES = new Set(['rejected-direction', 'market-rejection', 'ineffective-change', 'pitfall', 'lesson']);
const STATUSES = new Set(['open', 'applied', 'superseded', 'archived']);

function parseArgs(argv) {
  const out = { _: [], workspace: DEFAULT_WORKSPACE, type: null, summary: null, direction: null, version: null, taskId: null, requirementId: null, submissionId: null, releaseId: null, evidence: [], tags: [], revisitWhen: null, sourceRun: null, status: null, id: null, by: null, supersededBy: null, query: null, olderThan: null, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { out._.push(a); continue; }
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--type') out.type = argv[++i];
    else if (a === '--summary') out.summary = argv[++i];
    else if (a === '--direction') out.direction = argv[++i];
    else if (a === '--version') out.version = argv[++i];
    else if (a === '--task-id') out.taskId = argv[++i];
    else if (a === '--requirement-id') out.requirementId = argv[++i];
    else if (a === '--submission-id') out.submissionId = argv[++i];
    else if (a === '--release-id') out.releaseId = argv[++i];
    else if (a === '--evidence') out.evidence.push(argv[++i]);
    else if (a === '--tags') out.tags = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (a === '--revisit-when') out.revisitWhen = argv[++i];
    else if (a === '--source-run') out.sourceRun = argv[++i];
    else if (a === '--status') out.status = argv[++i];
    else if (a === '--id') out.id = argv[++i];
    else if (a === '--by') out.by = argv[++i];
    else if (a === '--superseded-by') out.supersededBy = argv[++i];
    else if (a === '--query') out.query = argv[++i];
    else if (a === '--older-than') out.olderThan = argv[++i];
    else if (a === '--apply') out.apply = true;
    else if (a === '--help' || a === '-h') { console.log('运行 carlos-flywheel --help 查看全局命令，或 carlos-flywheel <命令> --help 查看子命令用法'); process.exit(0); }
    else { console.error('Unknown argument: ' + a); process.exit(2); }
  }
  return out;
}

const jsonl = (ws) => path.join(ws, 'learnings.jsonl');
function withLearnLock(ws, fn) {
  const lockFile = path.join(ws, 'runs', '.learnings.lock');
  const info = { kind: 'learnings', pid: process.pid, runId: 'learnings-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') };
  return withFileLock(lockFile, info, fn, { ttlMinutes: 5, timeoutMs: 20000 });
}
const mdFile = (ws) => path.join(ws, 'learnings.md');
const archiveFile = (ws) => path.join(ws, 'learnings-archive.jsonl');

function loadAll(ws) {
  const f = jsonl(ws);
  if (!fs.existsSync(f)) return [];
  const out = [];
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip bad line */ }
  }
  return out;
}
function rewriteAll(ws, list) {
  writeTextAtomic(jsonl(ws), list.map((x) => JSON.stringify(x)).join('\n') + (list.length ? '\n' : ''));
}
function dedupeKeyOf(a) {
  let key = [a.type, a.direction || '', a.version || '', a.summary || ''].join('|');
  if (a.taskId) key += '|task:' + a.taskId;
  return key.slice(0, 300);
}
function idOf(key) { return 'L-' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 8); }
function refreshStateMeta(ws, list) {
  try {
    updateState(ws, (s) => {
      s.learnings = { version: 1, updatedAt: nowIso() };
    });
  } catch { /* 不阻断 */ }
  const open = list.filter((x) => x.status === 'open').length;
  return { count: list.length, open };
}
function renderMd(ws, list) {
  const lines = ['# Carlos Flywheel｜经验库', '', `> 生成时间：${nowIso()}；共 ${list.length} 条，open ${list.filter((x) => x.status === 'open').length} 条。`, ''];
  for (const type of TYPES) {
    const group = list.filter((x) => x.type === type);
    if (!group.length) continue;
    lines.push(`## ${type}`, '');
    for (const r of group) {
      lines.push(`- **${r.id}** [${r.status}] ${r.summary}`);
      const meta = [];
      if (r.version) meta.push('version=' + r.version);
      if (r.taskId) meta.push('taskId=' + r.taskId);
      if (r.direction) meta.push('direction=' + r.direction);
      if (r.revisitWhen) meta.push('revisitWhen=' + r.revisitWhen);
      if (r.appliedBy) meta.push('appliedBy=' + r.appliedBy);
      if (r.supersededBy) meta.push('supersededBy=' + r.supersededBy);
      if (r.tags && r.tags.length) meta.push('tags=' + r.tags.join(','));
      if (meta.length) lines.push(`  - ${meta.join('；')}`);
      if (r.evidence && r.evidence.length) lines.push(`  - 证据：${r.evidence.map((e) => e.file + (e.line ? ':' + e.line : '')).join(', ')}`);
    }
    lines.push('');
  }
  writeTextAtomic(mdFile(ws), lines.join('\n') + '\n');
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];

if (cmd === 'add') {
  if (!args.type || !TYPES.has(args.type) || !args.summary) { console.error('add requires --type <rejected-direction|market-rejection|ineffective-change|pitfall|lesson> --summary <text>'); process.exit(2); }
  const key = dedupeKeyOf(args);
  const id = idOf(key);
  const res = withLearnLock(args.workspace, () => {
    if (args.taskId) {
      const taskFile = path.join(args.workspace, 'task-graph.jsonl');
      const taskIds = new Set();
      if (fs.existsSync(taskFile)) {
        for (const line of fs.readFileSync(taskFile, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try { const t = JSON.parse(line); if (t && t.id) taskIds.add(String(t.id)); } catch { /* 忽略坏行 */ }
        }
      }
      if (!taskIds.has(String(args.taskId))) return { ok: false, code: 'TASK_NOT_FOUND', taskId: args.taskId, message: '关联任务不存在：' + args.taskId };
    }
    const all = loadAll(args.workspace);
    const existing = all.find((x) => x.id === id);
    if (existing) return { ok: true, duplicate: true, learning: existing };
    const rec = {
      id, ts: nowIso(), type: args.type, dedupeKey: key,
      version: args.version || null, direction: args.direction || null, taskId: args.taskId || null,
      requirementId: args.requirementId || null, submissionId: args.submissionId || null, releaseId: args.releaseId || null,
      summary: redactText(args.summary, 200), detail: null,
      evidence: args.evidence.map((e) => { const i = e.lastIndexOf(':'); return i > 0 && /^\d+$/.test(e.slice(i + 1)) ? { file: e.slice(0, i), line: Number(e.slice(i + 1)) } : { file: e }; }),
      tags: args.tags, status: 'open', revisitWhen: args.revisitWhen || null, appliedBy: null, supersededBy: null, sourceRunId: args.sourceRun || null,
    };
    appendJsonl(jsonl(args.workspace), rec);
    const list = loadAll(args.workspace);
    renderMd(args.workspace, list);
    const meta = refreshStateMeta(args.workspace, list);
    return { ok: true, learning: rec, meta };
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(2);
} else if (cmd === 'list') {
  let list = loadAll(args.workspace);
  if (args.status) list = list.filter((x) => x.status === args.status);
  if (args.type) list = list.filter((x) => x.type === args.type);
  if (args.tags.length) list = list.filter((x) => args.tags.some((t) => (x.tags || []).includes(t)));
  if (args.taskId) list = list.filter((x) => x.taskId === args.taskId);
  console.log(JSON.stringify({ ok: true, count: list.length, learnings: list }, null, 2));
} else if (cmd === 'search') {
  if (!args.query) { console.error('search requires --query'); process.exit(2); }
  const q = args.query.toLowerCase();
  const list = loadAll(args.workspace).filter((x) => JSON.stringify(x).toLowerCase().includes(q));
  console.log(JSON.stringify({ ok: true, count: list.length, learnings: list }, null, 2));
} else if (cmd === 'render') {
  const res = withLearnLock(args.workspace, () => {
    const list = loadAll(args.workspace);
    renderMd(args.workspace, list);
    return { ok: true, file: mdFile(args.workspace), count: list.length };
  });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'mark') {
  if (!args.id || !args.status || !STATUSES.has(args.status) || args.status === 'archived') { console.error('mark requires --id --status applied|superseded'); process.exit(2); }
  if (args.status === 'applied' && !args.by) { console.error('mark applied requires --by <version>'); process.exit(2); }
  if (args.status === 'superseded' && !args.supersededBy) { console.error('mark superseded requires --superseded-by <L-id>'); process.exit(2); }
  const res = withLearnLock(args.workspace, () => {
    const all = loadAll(args.workspace);
    const item = all.find((x) => x.id === args.id);
    if (!item) return { ok: false, code: 'NOT_FOUND' };
    if (item.status === 'applied' || item.status === 'superseded' || item.status === 'archived') return { ok: false, code: 'ALREADY_TERMINAL', status: item.status };
    item.status = args.status;
    if (args.status === 'applied') item.appliedBy = args.by;
    if (args.status === 'superseded') item.supersededBy = args.supersededBy;
    rewriteAll(args.workspace, all);
    renderMd(args.workspace, all);
    refreshStateMeta(args.workspace, all);
    return { ok: true, learning: item };
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
} else if (cmd === 'prune') {
  const days = args.olderThan ? Number(String(args.olderThan).replace(/d$/, '')) : 90;
  if (!args.apply) {
    const all = loadAll(args.workspace);
    const cutoff = Date.now() - days * 86400000;
    const toArchive = all.filter((x) => x.status === 'superseded' && (Date.parse(x.ts) || 0) < cutoff);
    console.log(JSON.stringify({ ok: true, dryRun: true, count: toArchive.length, ids: toArchive.map((x) => x.id) }, null, 2));
    process.exit(0);
  }
  const res = withLearnLock(args.workspace, () => {
    const all = loadAll(args.workspace);
    const cutoff = Date.now() - days * 86400000;
    const toArchive = all.filter((x) => x.status === 'superseded' && (Date.parse(x.ts) || 0) < cutoff);
    if (!toArchive.length) return { ok: true, dryRun: false, archived: 0, ids: [] };
    for (const x of toArchive) { x.status = 'archived'; x.archivedAt = nowIso(); appendJsonl(archiveFile(args.workspace), x); }
    const keep = all.filter((x) => !toArchive.some((t) => t.id === x.id));
    rewriteAll(args.workspace, keep);
    renderMd(args.workspace, keep);
    refreshStateMeta(args.workspace, keep);
    return { ok: true, archived: toArchive.length, ids: toArchive.map((x) => x.id) };
  });
  console.log(JSON.stringify(res, null, 2));
} else {
  console.error('Unknown command. Use add|list|search|render|mark|prune'); process.exit(2);
}
