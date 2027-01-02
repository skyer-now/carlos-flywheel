#!/usr/bin/env node
/**
 * Carlos Flywheel｜熔断与人工确认闸门
 *
 * 口径（用户确认）：单次市场驳回即暂停自动提交并询问用户。
 * 数据：circuit.json（熔断状态）、approvals.json（审批队列）；阈值来自 state.circuitPolicy。
 *
 * 用法：
 *   node core/circuit-breaker.mjs check [--workspace DIR] [--now ISO]
 *   node core/circuit-breaker.mjs record --event submit-result --result approved|rejected|failed|needs_attention|env_error --submission-id <id>
 *   node core/circuit-breaker.mjs trip --rule <id> --reason <text>
 *   node core/circuit-breaker.mjs reset --rule <id> --by user --note <text> [--request-id <id>] [--answer-text <text>]
 *   node core/circuit-breaker.mjs request-approval --kind <kind> --summary <text> --request-id <id>
 *   node core/circuit-breaker.mjs resolve-approval --id <id> --decision approved|denied --by user --request-id <id> --answer-text <text>
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readJsonSafe, writeJsonAtomic, shanghaiDate, redactText, readState, nowIso, parseTimeMs, withFileLock } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = path.resolve(__dirname, '..');
const APPROVAL_KINDS = new Set(['new-permission', 'network', 'daily-cap-override', 'circuit-reset', 'reject-streak']);
const DEFAULT_POLICY = {
  maxRejectsBeforePause: 1,
  maxDailyRejects: 2,
  maxConsecutiveFailures: 3,
  maxDailyCost: null,
  maxRunMinutes: null,
  requireApprovalFor: ['new-permission', 'network', 'daily-cap-override', 'circuit-reset'],
  historyLimit: 50,
};

function parseArgs(argv) {
  const out = { _: [], workspace: DEFAULT_WORKSPACE, now: null, event: null, result: null, submissionId: null, rule: null, reason: null, by: null, note: null, requestId: null, answerText: null, kind: null, summary: null, id: null, decision: null, minutes: null, cost: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { out._.push(a); continue; }
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--now') out.now = argv[++i];
    else if (a === '--event') out.event = argv[++i];
    else if (a === '--result') out.result = argv[++i];
    else if (a === '--submission-id') out.submissionId = argv[++i];
    else if (a === '--rule') out.rule = argv[++i];
    else if (a === '--reason') out.reason = argv[++i];
    else if (a === '--by') out.by = argv[++i];
    else if (a === '--note') out.note = argv[++i];
    else if (a === '--request-id') out.requestId = argv[++i];
    else if (a === '--answer-text') out.answerText = argv[++i];
    else if (a === '--kind') out.kind = argv[++i];
    else if (a === '--summary') out.summary = argv[++i];
    else if (a === '--id') out.id = argv[++i];
    else if (a === '--decision') out.decision = argv[++i];
    else if (a === '--minutes') out.minutes = Number(argv[++i]);
    else if (a === '--cost') out.cost = Number(argv[++i]);
    else if (a === '--help' || a === '-h') { console.log('运行 carlos-flywheel --help 查看全局命令，或 carlos-flywheel <命令> --help 查看子命令用法'); process.exit(0); }
    else { console.error('Unknown argument: ' + a); process.exit(2); }
  }
  return out;
}

function withCircuitLock(ws, fn) {
  const lockFile = path.join(ws, 'runs', '.circuit.lock');
  const info = { kind: 'circuit-breaker', pid: process.pid, runId: 'circuit-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') };
  return withFileLock(lockFile, info, fn, { ttlMinutes: 5, timeoutMs: 20000 });
}
function withApprovalsLock(ws, fn) {
  const lockFile = path.join(ws, 'runs', '.approvals.lock');
  const info = { kind: 'circuit-approvals', pid: process.pid, runId: 'approvals-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') };
  return withFileLock(lockFile, info, fn, { ttlMinutes: 5, timeoutMs: 20000 });
}
function circuitFile(ws) { return path.join(ws, 'circuit.json'); }
function approvalsFile(ws) { return path.join(ws, 'approvals.json'); }
function policyOf(ws) {
  try { const s = readState(ws); return { ...DEFAULT_POLICY, ...(s.circuitPolicy || {}) }; }
  catch { return { ...DEFAULT_POLICY }; }
}
function loadCircuit(ws) {
  const c = readJsonSafe(circuitFile(ws), null);
  const today = shanghaiDate();
  const base = { schema: 1, state: 'closed', consecutiveRejects: 0, consecutiveFailures: 0, dailyRejects: { date: today, count: 0 }, dailyRuns: { date: today, minutes: 0, cost: 0, count: 0 }, openedAt: null, rule: null, reason: null, updatedAt: null, lastSubmitAt: null, lastSubmissionId: null, history: [] };
  const out = { ...base, ...(c || {}) };
  if (!out.dailyRejects || out.dailyRejects.date !== today) out.dailyRejects = { date: today, count: 0 };
  if (!out.dailyRuns || out.dailyRuns.date !== today) out.dailyRuns = { date: today, minutes: 0, cost: 0, count: 0 };
  if (!Array.isArray(out.history)) out.history = [];
  return out;
}
function loadApprovals(ws) {
  const a = readJsonSafe(approvalsFile(ws), null);
  const out = { schema: 1, pending: [], history: [], ...(a || {}) };
  if (!Array.isArray(out.pending)) out.pending = [];
  if (!Array.isArray(out.history)) out.history = [];
  return out;
}
function saveCircuit(ws, c) {
  const p = policyOf(ws);
  if (c.history.length > p.historyLimit) c.history = c.history.slice(-p.historyLimit);
  c.updatedAt = nowIso();
  writeJsonAtomic(circuitFile(ws), c);
}
function saveApprovals(ws, a) {
  const p = policyOf(ws);
  if (a.history.length > p.historyLimit) a.history = a.history.slice(-p.historyLimit);
  writeJsonAtomic(approvalsFile(ws), a);
}
function addCircuitHistory(c, entry) { c.history.push({ ts: nowIso(), ...entry }); }

function evaluate(ws) {
  const c = loadCircuit(ws);
  const a = loadApprovals(ws);
  const p = policyOf(ws);
  const rules = [];
  if (c.state === 'open') rules.push({ id: 'circuit-open', triggered: true, detail: c.reason || c.rule || 'open' });
  if (c.consecutiveRejects >= (p.maxRejectsBeforePause || 1)) rules.push({ id: 'reject-streak', triggered: true, detail: `consecutiveRejects=${c.consecutiveRejects}` });
  if (c.dailyRejects.count >= (p.maxDailyRejects || 2)) rules.push({ id: 'daily-rejects', triggered: true, detail: `dailyRejects=${c.dailyRejects.count}` });
  if (c.consecutiveFailures >= (p.maxConsecutiveFailures || 3)) rules.push({ id: 'failure-streak', triggered: true, detail: `consecutiveFailures=${c.consecutiveFailures}` });
  if (p.maxRunMinutes != null && c.dailyRuns.minutes >= p.maxRunMinutes) rules.push({ id: 'run-minutes', triggered: true, detail: `dailyRunMinutes=${c.dailyRuns.minutes}/${p.maxRunMinutes}` });
  if (p.maxDailyCost != null && c.dailyRuns.cost >= p.maxDailyCost) rules.push({ id: 'daily-cost', triggered: true, detail: `dailyCost=${c.dailyRuns.cost}/${p.maxDailyCost}` });
  const pending = a.pending.filter((x) => x.status === 'pending' && (!x.expiresAt || (parseTimeMs(x.expiresAt) || 0) > Date.now()));
  const tripped = rules.length > 0;
  return {
    ok: true,
    state: tripped ? 'open' : 'closed',
    tripped,
    rules,
    pendingApprovals: pending.map((x) => ({ id: x.id, kind: x.kind, summary: x.summary, requestId: x.requestId, createdAt: x.createdAt, expiresAt: x.expiresAt })),
    action: tripped ? 'pause-auto-submit' : (pending.length ? 'require-approval' : 'ok'),
    since: c.openedAt || null,
    circuit: c,
    policy: p,
  };
}

function cmdCheck(args) {
  console.log(JSON.stringify(evaluate(args.workspace), null, 2));
}

function cmdRecord(args) {
  if (args.event === 'run') {
    const res = withCircuitLock(args.workspace, () => {
      const c = loadCircuit(args.workspace);
      const p = policyOf(args.workspace);
      const minutes = Number.isFinite(args.minutes) ? args.minutes : 0;
      const cost = Number.isFinite(args.cost) ? args.cost : 0;
      c.dailyRuns = c.dailyRuns && c.dailyRuns.date === shanghaiDate() ? c.dailyRuns : { date: shanghaiDate(), minutes: 0, cost: 0, count: 0 };
      c.dailyRuns.minutes = Number((c.dailyRuns.minutes + minutes).toFixed(2));
      c.dailyRuns.cost = Number((c.dailyRuns.cost + cost).toFixed(4));
      c.dailyRuns.count += 1;
      if (p.maxRunMinutes != null && c.dailyRuns.minutes >= p.maxRunMinutes) { c.state = 'open'; c.openedAt = nowIso(); c.rule = 'run-minutes'; c.reason = `当日运行分钟数达到上限 ${p.maxRunMinutes}`; }
      if (p.maxDailyCost != null && c.dailyRuns.cost >= p.maxDailyCost) { c.state = 'open'; c.openedAt = nowIso(); c.rule = 'daily-cost'; c.reason = `当日成本达到上限 ${p.maxDailyCost}`; }
      addCircuitHistory(c, { event: 'run', minutes, cost });
      saveCircuit(args.workspace, c);
      return { ok: true, circuit: c, action: c.state === 'open' ? 'pause-auto-submit' : 'ok' };
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (args.event !== 'submit-result' || !['approved', 'rejected', 'failed', 'needs_attention', 'env_error'].includes(args.result) || !args.submissionId) {
    console.error('record requires --event submit-result --result approved|rejected|failed|needs_attention|env_error --submission-id <id>（或 --event run --minutes N [--cost C]）');
    process.exit(2);
  }
  const res = withCircuitLock(args.workspace, () => {
    const c = loadCircuit(args.workspace);
    const p = policyOf(args.workspace);
    const now = nowIso();
    // 按 submissionId 去重：同一提交结果只记一次
    if (c.history.some((h) => h.event === 'submit-result' && h.submissionId === args.submissionId)) {
      return { ok: true, duplicate: true, circuit: c };
    }
    c.lastSubmissionId = args.submissionId;
    c.lastSubmitAt = now;
    if (args.result === 'approved') {
      c.consecutiveRejects = 0;
      c.consecutiveFailures = 0;
      if (c.state === 'open' && c.rule === 'reject-streak') { c.state = 'closed'; c.rule = null; c.reason = null; c.openedAt = null; }
      addCircuitHistory(c, { event: 'submit-result', result: 'approved', submissionId: args.submissionId });
    } else if (args.result === 'rejected') {
      c.consecutiveRejects += 1;
      c.dailyRejects = { date: shanghaiDate(), count: (c.dailyRejects.date === shanghaiDate() ? c.dailyRejects.count : 0) + 1 };
      addCircuitHistory(c, { event: 'submit-result', result: 'rejected', submissionId: args.submissionId });
      if (c.consecutiveRejects >= (p.maxRejectsBeforePause || 1) || c.dailyRejects.count >= (p.maxDailyRejects || 2)) {
        c.state = 'open';
        c.openedAt = now;
        c.rule = c.consecutiveRejects >= (p.maxRejectsBeforePause || 1) ? 'reject-streak' : 'daily-rejects';
        c.reason = `市场驳回（${args.submissionId}）；按规则暂停自动提交并等待用户决定`;
      }
    } else if (args.result === 'needs_attention') {
      // 待人工核对：不计入驳回/失败连击，不自动重试，保留状态等人工确认
      addCircuitHistory(c, { event: 'submit-result', result: 'needs_attention', submissionId: args.submissionId });
    } else if (args.result === 'env_error') {
      // 环境/超时类错误：不算代码失败，不计入连击，下窗口原样重试
      addCircuitHistory(c, { event: 'submit-result', result: 'env_error', submissionId: args.submissionId });
    } else {
      c.consecutiveFailures += 1;
      addCircuitHistory(c, { event: 'submit-result', result: 'failed', submissionId: args.submissionId });
      if (c.consecutiveFailures >= (p.maxConsecutiveFailures || 3)) {
        c.state = 'open';
        c.openedAt = now;
        c.rule = 'failure-streak';
        c.reason = `连续提交失败 ${c.consecutiveFailures} 次；暂停自动提交并等待用户决定`;
      }
    }
    saveCircuit(args.workspace, c);
    return { ok: true, circuit: c, action: c.state === 'open' ? 'pause-auto-submit' : 'ok' };
  });
  console.log(JSON.stringify(res, null, 2));
}

function cmdTrip(args) {
  if (!args.rule || !args.reason) { console.error('trip requires --rule --reason'); process.exit(2); }
  const res = withCircuitLock(args.workspace, () => {
    const c = loadCircuit(args.workspace);
    c.state = 'open';
    c.openedAt = nowIso();
    c.rule = args.rule;
    c.reason = redactText(args.reason, 200);
    addCircuitHistory(c, { event: 'trip', rule: args.rule, reason: c.reason });
    saveCircuit(args.workspace, c);
    return { ok: true, circuit: c };
  });
  console.log(JSON.stringify(res, null, 2));
}

function cmdReset(args) {
  if (!args.rule || args.by !== 'user' || !args.note) {
    console.error('reset requires --rule <id> --by user --note <text>（Agent 不得自行重置）');
    process.exit(2);
  }
  if (!args.requestId || !args.answerText) {
    console.error('reset requires --request-id <id> --answer-text <用户原话>');
    process.exit(2);
  }
  const res = withCircuitLock(args.workspace, () => {
    const c = loadCircuit(args.workspace);
    c.state = 'closed';
    c.consecutiveRejects = 0;
    c.consecutiveFailures = 0;
    c.dailyRejects = { date: shanghaiDate(), count: 0 };
    c.openedAt = null;
    c.rule = null;
    c.reason = null;
    addCircuitHistory(c, { event: 'reset', rule: args.rule, by: 'user', note: redactText(args.note, 120), requestId: args.requestId });
    saveCircuit(args.workspace, c);
    return { ok: true, circuit: c };
  });
  console.log(JSON.stringify(res, null, 2));
}

function cmdRequestApproval(args) {
  if (!args.kind || !APPROVAL_KINDS.has(args.kind) || !args.summary || !args.requestId) {
    console.error('request-approval requires --kind <new-permission|network|daily-cap-override|circuit-reset|reject-streak> --summary <text> --request-id <ask_user_question request_id>');
    process.exit(2);
  }
  const res = withApprovalsLock(args.workspace, () => {
    const a = loadApprovals(args.workspace);
    const id = `A-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const item = { id, kind: args.kind, summary: redactText(args.summary, 200), requestId: args.requestId, createdAt: nowIso(), expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(), status: 'pending' };
    a.pending.push(item);
    saveApprovals(args.workspace, a);
    return { ok: true, approval: item };
  });
  console.log(JSON.stringify(res, null, 2));
}

function cmdResolveApproval(args) {
  if (!args.id || !['approved', 'denied'].includes(args.decision) || args.by !== 'user' || !args.requestId || !args.answerText) {
    console.error('resolve-approval requires --id <id> --decision approved|denied --by user --request-id <id> --answer-text <用户原话>');
    process.exit(2);
  }
  const res = withApprovalsLock(args.workspace, () => {
    const a = loadApprovals(args.workspace);
    const item = a.pending.find((x) => x.id === args.id && x.status === 'pending');
    if (!item) return { ok: false, code: 'APPROVAL_NOT_FOUND' };
    if (item.requestId !== args.requestId) return { ok: false, code: 'REQUEST_ID_MISMATCH' };
    item.status = args.decision;
    item.resolvedAt = nowIso();
    item.answerText = redactText(args.answerText, 120);
    a.history.push({ ...item });
    a.pending = a.pending.filter((x) => x.id !== item.id);
    saveApprovals(args.workspace, a);
    return { ok: true, approval: item };
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
try {
  if (cmd === 'check') cmdCheck(args);
  else if (cmd === 'record') cmdRecord(args);
  else if (cmd === 'trip') cmdTrip(args);
  else if (cmd === 'reset') cmdReset(args);
  else if (cmd === 'request-approval') cmdRequestApproval(args);
  else if (cmd === 'resolve-approval') cmdResolveApproval(args);
  else { console.error('Unknown command. Use check|record|trip|reset|request-approval|resolve-approval'); process.exit(2); }
} catch (e) {
  console.log(JSON.stringify({ ok: false, code: e.code || 'ERROR', message: redactText(e.message, 160) }, null, 2));
  process.exit(1);
}
