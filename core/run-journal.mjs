#!/usr/bin/env node
/**
 * 自动开发｜窗口运行锁与步骤检查点（P0-1）
 *
 * 用法：
 *   node core/run-journal.mjs start --lock submit|prepare|summary|node --window 0000|0200|0800|0930|1100|1400|1700|2000|2200 [--date YYYY-MM-DD] [--ttl-minutes N] [--workspace DIR]
 *   node core/run-journal.mjs heartbeat --run <runId> [--extend-minutes N]
 *   node core/run-journal.mjs step --run <runId> --name <step> --status running|ok|failed|skipped [--detail text] [--extend-minutes N]
 *   node core/run-journal.mjs submit-begin --run <runId> --prepared-id <id> --version <ver> [--sha256 <sha>]
 *   node core/run-journal.mjs submit-result --run <runId> --submission-id <id> --release-id <id> --outcome <text>
 *   node core/run-journal.mjs cost --run <runId> --tokens <N> [--cost <C>]
 *   node core/run-journal.mjs record-build --version <ver> [--build-dir DIR] [--install-dir DIR] [--repo DIR]
 *   node core/run-journal.mjs finish --run <runId> --result approved|rejected|skipped|failed|needs_attention|env_error [--report <path>]
 *   node core/run-journal.mjs status --run <runId>|--latest [--date YYYY-MM-DD]
 *   node core/run-journal.mjs list [--date YYYY-MM-DD]
 *   node core/run-journal.mjs unlock --run <runId> --force --reason <text>
 *   node core/run-journal.mjs recover [--apply]  # 清理过期运行锁（默认 dry-run）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  acquireFileLock, releaseLock, refreshLock, readLock,
  readJsonSafe, writeJsonAtomic, appendJsonl, ensureDir,
  shanghaiDate, redactText, updateState, readState, nowIso, parseTimeMs,
  computeDirManifest, compareDirManifests,
} from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = path.resolve(__dirname, '..');
const FINISH_RESULTS = new Set(['approved', 'rejected', 'skipped', 'failed', 'needs_attention', 'env_error']);
const STEP_NAMES = new Set(['preflight', 'plan-scan', 'sentinel', 'prepare', 'submit', 'submit-begin', 'await-result', 'record', 'report', 'prepare-next', 'research', 'implement', 'test', 'build', 'install', 'commit', 'finish', 'verify-release', 'summary', 'other']);
const LOCK_TYPES = new Set(['submit', 'prepare', 'node', 'summary']);
// 新旧自动开发窗口并集：当前六窗口（0000/0200/0800/1400/2000/2200）与兼容保留的旧窗口（0930/1100/1700/2200）。
const NODE_SLOTS = new Set(['0000', '0200', '0800', '0930', '1100', '1400', '1700', '2000', '2200']);
function isValidLockType(v) { return typeof v === 'string' && (/^(submit|prepare|node|summary|research|release)$/.test(v) || /^[a-z][a-z0-9-]{0,30}$/.test(v)); }

function parseArgs(argv) {
  const out = { _: [], workspace: DEFAULT_WORKSPACE, repo: process.env.CARLOS_FLYWHEEL_REPO || null, date: null, window: null, lock: null, run: null, name: null, status: null, detail: null, ttlMinutes: null, extendMinutes: null, preparedId: null, version: null, sha256: null, submissionId: null, releaseId: null, outcome: null, result: null, report: null, latest: false, force: false, apply: false, reason: null, tokens: null, cost: null, minutes: null, note: null, buildDir: null, installDir: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { out._.push(a); continue; }
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--repo') out.repo = argv[++i];
    else if (a === '--build-dir') out.buildDir = argv[++i];
    else if (a === '--install-dir') out.installDir = argv[++i];
    else if (a === '--date') out.date = argv[++i];
    else if (a === '--window') out.window = argv[++i];
    else if (a === '--lock') out.lock = argv[++i];
    else if (a === '--run') out.run = argv[++i];
    else if (a === '--name') out.name = argv[++i];
    else if (a === '--status') out.status = argv[++i];
    else if (a === '--detail') out.detail = argv[++i];
    else if (a === '--ttl-minutes') out.ttlMinutes = Number(argv[++i]);
    else if (a === '--extend-minutes') out.extendMinutes = Number(argv[++i]);
    else if (a === '--prepared-id') out.preparedId = argv[++i];
    else if (a === '--version') out.version = argv[++i];
    else if (a === '--sha256') out.sha256 = argv[++i];
    else if (a === '--submission-id') out.submissionId = argv[++i];
    else if (a === '--release-id') out.releaseId = argv[++i];
    else if (a === '--outcome') out.outcome = argv[++i];
    else if (a === '--result') out.result = argv[++i];
    else if (a === '--report') out.report = argv[++i];
    else if (a === '--latest') out.latest = true;
    else if (a === '--force') out.force = true;
    else if (a === '--apply') out.apply = true;
    else if (a === '--reason') out.reason = argv[++i];
    else if (a === '--tokens') out.tokens = Number(argv[++i]);
    else if (a === '--cost') out.cost = Number(argv[++i]);
    else if (a === '--minutes') out.minutes = Number(argv[++i]);
    else if (a === '--note') out.note = argv[++i];
    else if (a === '--help' || a === '-h') { console.log('运行 carlos-flywheel --help 查看全局命令，或 carlos-flywheel <命令> --help 查看子命令用法'); process.exit(0); }
    else { console.error('Unknown argument: ' + a); process.exit(2); }
  }
  return out;
}

function runsDir(ws) { return path.join(ws, 'runs'); }
function runFile(ws, date, runId) { return path.join(runsDir(ws), date, `${runId}.json`); }
function normalizeNodeSlot(window) {
  const slot = String(window || '').replace(':', '');
  return NODE_SLOTS.has(slot) ? slot : null;
}
function lockFileFor(ws, lockType, window) {
  if (lockType === 'node') return path.join(runsDir(ws), `.lock.node-${normalizeNodeSlot(window) || String(window || '').replace(':', '')}`);
  return path.join(runsDir(ws), `.lock.${lockType}`);
}
function logFile(ws) { return path.join(ws, 'runs.jsonl'); }

function findRun(ws, runId, date) {
  if (date) {
    const f = runFile(ws, date, runId);
    if (fs.existsSync(f)) return { file: f, run: readJsonSafe(f, null) };
  }
  const dir = runsDir(ws);
  if (!fs.existsSync(dir)) return null;
  for (const d of fs.readdirSync(dir)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const f = runFile(ws, d, runId);
    if (fs.existsSync(f)) return { file: f, run: readJsonSafe(f, null) };
  }
  return null;
}

function latestRun(ws, date) {
  const dir = runsDir(ws);
  if (!fs.existsSync(dir)) return null;
  const dates = date ? [date] : fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
  for (const d of dates) {
    const sub = path.join(dir, d);
    if (!fs.existsSync(sub)) continue;
    const files = fs.readdirSync(sub).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(sub, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    if (files.length) {
      const file = path.join(sub, files[0].f);
      return { file, run: readJsonSafe(file, null) };
    }
  }
  return null;
}

function saveRun(file, run) {
  run.updatedAt = nowIso();
  writeJsonAtomic(file, run);
}

function summaryRun(ws, run) {
  try {
    updateState(ws, (s) => {
      s.runs = s.runs || {};
      if (run.status === 'running') { s.runs.activeRunId = run.runId; }
      else { if (s.runs.activeRunId === run.runId) s.runs.activeRunId = null; }
      s.runs.lastRunId = run.runId;
      s.runs.lastWindow = run.window;
      s.runs.lastResult = run.result || run.status;
      s.runs.lastFinishedAt = run.finishedAt || run.updatedAt;
    });
  } catch { /* state summary 失败不阻断运行记录 */ }
}

function cmdStart(args) {
  const date = args.date || shanghaiDate();
  if (!isValidLockType(args.lock)) { console.error('start requires --lock <submit|prepare|summary|node|...>'); process.exit(2); }
  if (!args.window) { console.error('start requires --window HH:mm'); process.exit(2); }
  if (args.lock === 'node') {
    const slot = normalizeNodeSlot(args.window);
    if (!slot) { console.error('node lock requires --window <0000|0200|0800|0930|1100|1400|1700|2000|2200>'); process.exit(2); }
    args.window = slot;
  }
  const ttl = Number.isFinite(args.ttlMinutes) && args.ttlMinutes > 0 ? args.ttlMinutes : (args.lock === 'submit' ? 20 : 240);
  const runId = args.run || `${date}-${String(args.window).replace(':', '')}-${crypto.randomBytes(3).toString('hex')}`;
  const lf = lockFileFor(args.workspace, args.lock, args.window);
  let lock;
  try {
    lock = acquireFileLock(lf, { runId, lockType: args.lock, window: args.window, sessionId: process.env.CARLOS_FLYWHEEL_SESSION_ID || null, host: process.env.COMPUTERNAME || process.env.HOSTNAME || 'unknown' }, ttl);
  } catch (e) {
    if (e.code === 'LOCK_HELD') {
      console.log(JSON.stringify({ ok: false, code: 'LOCK_HELD', lockFile: lf, holder: e.holder }, null, 2));
      process.exit(3);
    }
    throw e;
  }
  const file = runFile(args.workspace, date, runId);
  const run = { schema: 1, runId, date, window: args.window, lockType: args.lock, repo: args.repo || null, startedAt: nowIso(), updatedAt: nowIso(), status: 'running', steps: [], pendingSubmit: null, result: null, report: null };
  ensureDir(path.dirname(file));
  writeJsonAtomic(file, run);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'start', runId, date, window: args.window, lockType: args.lock, expiresAt: lock.expiresAt });
  summaryRun(args.workspace, run);
  console.log(JSON.stringify({ ok: true, runId, date, window: args.window, lockType: args.lock, lockFile: lf, runFile: file, expiresAt: lock.expiresAt }, null, 2));
}

function cmdHeartbeat(args) {
  if (!args.run) { console.error('heartbeat requires --run'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND', runId: args.run })); process.exit(1); }
  const run = found.run;
  const lf = lockFileFor(args.workspace, run.lockType, run.window);
  const updated = refreshLock(lf, run.runId, Number.isFinite(args.extendMinutes) && args.extendMinutes > 0 ? args.extendMinutes : 0);
  saveRun(found.file, run);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'heartbeat', runId: run.runId, expiresAt: updated && updated.expiresAt });
  console.log(JSON.stringify({ ok: !!updated, runId: run.runId, lockFile: lf, expiresAt: updated && updated.expiresAt }, null, 2));
}

function cmdStep(args) {
  if (!args.run || !args.name || !args.status) { console.error('step requires --run --name --status'); process.exit(2); }
  if (!STEP_NAMES.has(args.name)) { console.error('unknown step name: ' + args.name); process.exit(2); }
  if (!['running', 'ok', 'failed', 'skipped'].includes(args.status)) { console.error('invalid --status'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND', runId: args.run })); process.exit(1); }
  const run = found.run;
  const now = Date.now();
  let step = run.steps.find((s) => s.name === args.name && (s.status === 'running' || s.status === args.status));
  if (!step) { step = { name: args.name, status: 'running', startedAt: new Date(now).toISOString() }; run.steps.push(step); }
  if (args.status === 'running') { step.startedAt = step.startedAt || new Date(now).toISOString(); }
  step.status = args.status;
  if (args.status !== 'running') {
    step.finishedAt = new Date(now).toISOString();
    step.durationMs = Math.max(0, now - (parseTimeMs(step.startedAt) || now));
  }
  if (args.detail) step.detail = redactText(args.detail, 120);
  if (Number.isFinite(args.extendMinutes) && args.extendMinutes > 0) refreshLock(lockFileFor(args.workspace, run.lockType, run.window), run.runId, args.extendMinutes);
  saveRun(found.file, run);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'step', runId: run.runId, name: step.name, status: step.status, durationMs: step.durationMs || null });
  console.log(JSON.stringify({ ok: true, runId: run.runId, step }, null, 2));
}

function cmdSubmitBegin(args) {
  if (!args.run || !args.preparedId || !args.version) { console.error('submit-begin requires --run --prepared-id --version'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND' })); process.exit(1); }
  const run = found.run;
  run.pendingSubmit = { preparedId: args.preparedId, version: args.version, sha256: args.sha256 || null, startedAt: nowIso() };
  saveRun(found.file, run);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'submit-begin', runId: run.runId, version: args.version, preparedId: args.preparedId, sha256: args.sha256 || null });
  console.log(JSON.stringify({ ok: true, runId: run.runId, pendingSubmit: run.pendingSubmit }, null, 2));
}

function cmdSubmitResult(args) {
  if (!args.run || !args.submissionId || !args.outcome) { console.error('submit-result requires --run --submission-id --outcome'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND' })); process.exit(1); }
  const run = found.run;
  run.pendingSubmit = null;
  run.submitResult = { submissionId: args.submissionId, releaseId: args.releaseId || null, outcome: args.outcome, at: nowIso() };
  saveRun(found.file, run);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'submit-result', runId: run.runId, submissionId: args.submissionId, releaseId: args.releaseId || null, outcome: args.outcome });
  console.log(JSON.stringify({ ok: true, runId: run.runId, submitResult: run.submitResult }, null, 2));
}

function cmdCost(args) {
  if (!args.run) { console.error('cost requires --run <runId> --tokens <N> [--cost <C>]'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND' })); process.exit(1); }
  const run = found.run;
  const tokens = Number.isFinite(args.tokens) ? args.tokens : 0;
  const cost = Number.isFinite(args.cost) ? args.cost : 0;
  run.costs = Array.isArray(run.costs) ? run.costs : [];
  run.costs.push({ tokens, cost, at: nowIso() });
  saveRun(found.file, run);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'cost', runId: run.runId, tokens, cost, note: args.note ? redactText(args.note, 80) : null });
  console.log(JSON.stringify({ ok: true, runId: run.runId, tokens, cost, totalTokens: run.costs.reduce((a, x) => a + x.tokens, 0), totalCost: run.costs.reduce((a, x) => a + x.cost, 0) }, null, 2));
}

function cmdFinish(args) {
  if (!args.run || !args.result) { console.error('finish requires --run --result'); process.exit(2); }
  if (!FINISH_RESULTS.has(args.result)) { console.error('invalid --result (allowed: approved|rejected|skipped|failed|needs_attention|env_error)'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND' })); process.exit(1); }
  const run = found.run;
  run.status = 'finished';
  run.result = args.result;
  run.finishedAt = nowIso();
  if (args.report) run.report = redactText(args.report, 160);
  const minutes = Math.max(0, Number(((Date.now() - (parseTimeMs(run.startedAt) || Date.now())) / 60000).toFixed(2)));
  const totalCost = Array.isArray(run.costs) ? Number(run.costs.reduce((a, x) => a + (Number(x.cost) || 0), 0).toFixed(4)) : 0;
  const totalTokens = Array.isArray(run.costs) ? run.costs.reduce((a, x) => a + (Number(x.tokens) || 0), 0) : 0;
  saveRun(found.file, run);
  releaseLock(lockFileFor(args.workspace, run.lockType, run.window), run.runId);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'finish', runId: run.runId, result: run.result, minutes, tokens: totalTokens, cost: totalCost });
  // 预算自动累计：失败不吞错，返回明确错误并写审计事件（收尾本身已完成、锁已释放）
  let budgetError = null;
  try {
    const cb = path.join(__dirname, 'circuit-breaker.mjs');
    execFileSync(process.execPath, [cb, 'record', '--event', 'run', '--minutes', String(minutes), '--cost', String(totalCost), '--workspace', args.workspace], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
  } catch (e) {
    budgetError = { code: 'CIRCUIT_RECORD_FAILED', message: redactText(String(e.stderr || e.message || e).trim(), 200), exitCode: typeof e.status === 'number' ? e.status : null };
    appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'budget-error', runId: run.runId, ...budgetError });
  }
  summaryRun(args.workspace, run);
  console.log(JSON.stringify({ ok: !budgetError, runId: run.runId, result: run.result, finishedAt: run.finishedAt, minutes, tokens: totalTokens, cost: totalCost, budgetError, ...(budgetError ? { warnings: [budgetError.code] } : {}) }, null, 2));
  if (budgetError) process.exitCode = 1;
}

function cmdRecordBuild(args) {
  if (!args.version) { console.error('record-build requires --version <ver>'); process.exit(2); }
  const repo = args.repo || process.env.CARLOS_FLYWHEEL_REPO || null;
  const buildDir = args.buildDir || process.env.CARLOS_FLYWHEEL_BUILD_DIR || null;
  if (!buildDir) {
    console.log(JSON.stringify({ ok: false, code: 'BUILD_DIR_REQUIRED', message: 'record-build requires --build-dir or CARLOS_FLYWHEEL_BUILD_DIR（不再隐式猜测构建目录）' }, null, 2));
    process.exit(2);
  }
  const installDir = args.installDir || process.env.CARLOS_FLYWHEEL_INSTALL_DIR || null;
  const bm = computeDirManifest(buildDir);
  if (!bm.ok) { console.log(JSON.stringify({ ok: false, code: 'BUILD_DIR_MISSING', dir: buildDir })); process.exit(1); }
  let cmp = null, installVer = null;
  if (installDir && fs.existsSync(installDir)) {
    cmp = compareDirManifests(bm, computeDirManifest(installDir));
    try { installVer = JSON.parse(fs.readFileSync(path.join(installDir, 'package.json'), 'utf8')).version || null; } catch { /* ignore */ }
  }
  updateState(args.workspace, (s) => {
    if (!s.prepared || String(s.prepared.version) !== String(args.version)) throw new Error('prepared version mismatch');
    s.prepared.buildInfo = { ...(s.prepared.buildInfo || {}), files: bm.files, manifestHash: bm.hash, repo: repo || null };
    if (cmp) s.prepared.buildInfo.installMatch = cmp.ok;
    if (installVer) s.prepared.buildInfo.installVersion = installVer;
  });
  console.log(JSON.stringify({ ok: true, version: args.version, buildDir, installDir, files: bm.files, manifestHash: bm.hash, installMatch: cmp ? cmp.ok : null, installVersion: installVer }, null, 2));
}

function cmdStatus(args) {
  const found = args.run ? findRun(args.workspace, args.run, args.date) : latestRun(args.workspace, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND' }, null, 2)); process.exit(1); }
  const run = found.run;
  const lock = readLock(lockFileFor(args.workspace, run.lockType, run.window));
  const nextStep = run.status === 'running' ? (run.pendingSubmit ? 'await-result' : 'continue') : 'none';
  console.log(JSON.stringify({ ok: true, file: found.file, run, lock, nextStep }, null, 2));
}

function cmdList(args) {
  const dir = runsDir(args.workspace);
  const out = [];
  if (fs.existsSync(dir)) {
    const dates = args.date ? [args.date] : fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    for (const d of dates) {
      const sub = path.join(dir, d);
      if (!fs.existsSync(sub)) continue;
      for (const f of fs.readdirSync(sub).filter((x) => x.endsWith('.json'))) {
        const r = readJsonSafe(path.join(sub, f), null);
        if (r) out.push({ runId: r.runId, date: r.date, window: r.window, status: r.status, result: r.result || null, startedAt: r.startedAt, finishedAt: r.finishedAt || null });
      }
    }
  }
  console.log(JSON.stringify({ ok: true, runs: out }, null, 2));
}

function cmdRecover(args) {
  const dir = runsDir(args.workspace);
  const expired = [];
  const active = [];
  const invalid = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => /^\.lock\.[a-z0-9-]+$/.test(x)).sort()) {
      const file = path.join(dir, f);
      const holder = readJsonSafe(file, null);
      const exp = holder && typeof holder.expiresAt === 'string' ? Date.parse(holder.expiresAt) : NaN;
      if (!holder || !Number.isFinite(exp)) { invalid.push({ file: f, holder }); continue; }
      if (exp > Date.now()) { active.push({ file: f, runId: holder.runId || null, expiresAt: holder.expiresAt }); continue; }
      expired.push({ file: f, runId: holder.runId || null, lockType: holder.lockType || f.replace(/^\.lock\./, ''), expiresAt: holder.expiresAt });
    }
  }
  let recovered = 0;
  if (args.apply) {
    for (const item of expired) {
      const lf = path.join(dir, item.file);
      if (releaseLock(lf, item.runId || undefined)) {
        recovered++;
        appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'recover', runId: item.runId || null, lockType: item.lockType, expiresAt: item.expiresAt, file: item.file, reason: 'expired_lock' });
      }
    }
  }
  console.log(JSON.stringify({ ok: true, dryRun: !args.apply, expired, active, invalid, recovered: args.apply ? recovered : 0 }, null, 2));
}

function cmdUnlock(args) {
  if (!args.run || !args.reason) { console.error('unlock requires --run --reason'); process.exit(2); }
  const found = findRun(args.workspace, args.run, args.date);
  if (!found || !found.run) { console.log(JSON.stringify({ ok: false, code: 'RUN_NOT_FOUND' })); process.exit(1); }
  const run = found.run;
  const lf = lockFileFor(args.workspace, run.lockType, run.window);
  const holder = readLock(lf);
  const expired = !holder || (parseTimeMs(holder.expiresAt) || 0) <= Date.now();
  if (!expired && !args.force) { console.log(JSON.stringify({ ok: false, code: 'LOCK_NOT_EXPIRED', holder }, null, 2)); process.exit(1); }
  releaseLock(lf, run.runId);
  appendJsonl(logFile(args.workspace), { ts: nowIso(), event: 'unlock', runId: run.runId, force: !!args.force, reason: redactText(args.reason, 120) });
  console.log(JSON.stringify({ ok: true, runId: run.runId, unlocked: true, force: !!args.force }, null, 2));
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
try {
  if (cmd === 'start') cmdStart(args);
  else if (cmd === 'heartbeat') cmdHeartbeat(args);
  else if (cmd === 'step') cmdStep(args);
  else if (cmd === 'submit-begin') cmdSubmitBegin(args);
  else if (cmd === 'submit-result') cmdSubmitResult(args);
  else if (cmd === 'finish') cmdFinish(args);
  else if (cmd === 'cost') cmdCost(args);
  else if (cmd === 'record-build') cmdRecordBuild(args);
  else if (cmd === 'status') cmdStatus(args);
  else if (cmd === 'list') cmdList(args);
  else if (cmd === 'unlock') cmdUnlock(args);
  else if (cmd === 'recover') cmdRecover(args);
  else { console.error('Unknown command. Use start|heartbeat|step|submit-begin|submit-result|cost|record-build|finish|status|list|unlock'); process.exit(2); }
} catch (e) {
  console.log(JSON.stringify({ ok: false, code: e.code || 'ERROR', message: redactText(e.message, 160) }, null, 2));
  process.exit(e.code === 'LOCK_HELD' ? 3 : 1);
}
