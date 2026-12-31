#!/usr/bin/env node
/**
 * Carlos Flywheel｜告警证据自动核验器
 *
 * 作用：
 * - 按 state.requirements.next[].evidence.logRefs 的文件/行号只读检查日志；
 * - 用结构化条件判断告警是否为真故障（confirmed）以及证据是否足以核验（confirmable）；
 * - 只输出检查结论与通用原因码，不输出日志原文、goal/findings/evidence/reason 或凭据；
 * - 不修改日志、不修改 state、不修改 prepared/版本/构建。
 *
 * 用法：
 *   node scripts/verify-alert-evidence.mjs --id <requirement-id> [--workspace DIR] [--home DIR]
 *   node scripts/verify-alert-evidence.mjs [--workspace DIR] [--home DIR]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shanghaiParts } from './runtime.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = path.resolve(__dirname, '..');
const DEFAULT_LOG_HOME = process.env.CARLOS_FLYWHEEL_LOG_HOME || null;

function parseArgs(argv) {
  const out = { id: null, workspace: DEFAULT_WORKSPACE, home: DEFAULT_LOG_HOME };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--id') out.id = argv[++i] || null;
    else if (a === '--workspace') out.workspace = argv[++i] || out.workspace;
    else if (a === '--home') out.home = argv[++i] || out.home;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/verify-alert-evidence.mjs [--id ID] [--workspace DIR] [--home DIR]');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return out;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function shanghaiDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function nextDate(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

function previousDate(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function splitLines(raw) {
  if (!raw) return [];
  const parts = raw.split(/\r?\n/);
  if (parts.length && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

function kindOf(o) {
  return String((o && (o.kind || o.type || o.event)) || 'unknown');
}

function eventMatchesSignature(o, signature) {
  const raw = String(signature || '').toLowerCase();
  const sig = raw.replace(/^(?:decision|run):/, '');
  const kind = kindOf(o);
  if (['blocked', 'card_cancelled', 'falsify_denied', 'verdict_denied'].includes(sig)) return kind === sig;
  if (sig === 'falsify_vacuous' || (sig === 'falsify' && String(o.verdict || '').toLowerCase() === 'vacuous')) return kind === 'falsify' && String(o.verdict || '').toLowerCase() === 'vacuous';
  if (sig === 'verify_failed' || sig === 'verify_result:fail') return kind === 'verify_result' && (o.ok === false || (typeof o.exitCode === 'number' && o.exitCode !== 0));
  if (sig === 'advisory_fail' || sig === 'advisory_submit:fail') return kind === 'advisory_submit' && String(o.verdict || '').toUpperCase() === 'FAIL';
  if (sig === 'audit_axis_fail' || sig === 'audit_axis_submitted:fail') return kind === 'audit_axis_submitted' && String(o.verdict || '').toUpperCase() === 'FAIL';
  return kind === sig || raw === kind;
}

function safeLogPath(home, rel) {
  const root = path.resolve(home);
  const abs = path.resolve(root, String(rel || ''));
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

function readLogFile(home, rel) {
  const abs = safeLogPath(home, rel);
  if (!abs) return { exists: false, readable: false, lines: [], abs: null };
  try {
    if (!fs.existsSync(abs)) return { exists: false, readable: false, lines: [], abs };
    const raw = fs.readFileSync(abs, 'utf8');
    return { exists: true, readable: true, lines: splitLines(raw), abs };
  } catch {
    return { exists: true, readable: false, lines: [], abs };
  }
}

function findPreviousAuditHash(home, ref, lineNo, lines) {
  for (let i = lineNo - 2; i >= 0; i--) {
    try {
      const o = JSON.parse(lines[i]);
      if (o && typeof o.hash === 'string') return o.hash;
    } catch { /* skip corrupt lines, same as sentinel */ }
  }
  const m = String(ref.file || '').match(/gate-audit\/(\d{4}-\d{2}-\d{2})\.jsonl$/);
  if (!m) return null;
  const prev = readLogFile(home, `gate-audit/${previousDate(m[1])}.jsonl`);
  if (!prev.readable) return null;
  for (let i = prev.lines.length - 1; i >= 0; i--) {
    try {
      const o = JSON.parse(prev.lines[i]);
      if (o && typeof o.hash === 'string') return o.hash;
    } catch { /* skip corrupt */ }
  }
  return null;
}

function verifyRepeatedThreshold(home, req, refs) {
  const code = String(req.evidence?.code || req.key || '');
  const signature = String(req.evidence?.signature || code.slice('REPEATED_'.length)).toLowerCase();
  const files = [...new Set(refs.map((r) => r.file).filter(Boolean))];
  const events = [];
  let scanReadable = false;
  for (const rel of files) {
    const log = readLogFile(home, rel);
    if (!log.readable) continue;
    scanReadable = true;
    for (const line of log.lines) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        if (!o || typeof o !== 'object' || !eventMatchesSignature(o, signature)) continue;
        const ts = Date.parse(o.ts || '');
        if (Number.isFinite(ts)) events.push(ts);
      } catch { /* skip corrupt line */ }
    }
  }
  events.sort((a, b) => a - b);
  const windowMs = 30 * 60 * 1000;
  let best = 0;
  let left = 0;
  for (let right = 0; right < events.length; right++) {
    while (events[right] - events[left] > windowMs) left++;
    best = Math.max(best, right - left + 1);
  }
  return { scanReadable, best, thresholdMet: best >= 3, signature };
}

export function verifyRequirementEvidence(req, opts = {}) {
  const home = opts.home || DEFAULT_LOG_HOME;
  const code = String(req?.evidence?.code || req?.key || '');
  const refs = Array.isArray(req?.evidence?.logRefs) ? req.evidence.logRefs : [];
  const checks = [];
  if (!home) {
    return { confirmable: false, confirmed: false, verdict: 'unconfirmable', reason: 'log_home_not_configured', checks: [], checkedAt };
  }
  const checkedAt = new Date().toISOString();

  if (!refs.length) {
    return {
      confirmable: false,
      confirmed: false,
      verdict: 'unconfirmable',
      reason: 'no_log_refs',
      checks: [],
      checkedAt,
    };
  }

  const isCorruptCode = code === 'AUDIT_JSON_CORRUPT' || code === 'LOG_JSON_CORRUPT';
  const isRepeated = code.startsWith('REPEATED_');
  const signature = String(req?.evidence?.signature || (isRepeated ? code.slice('REPEATED_'.length) : '')).toLowerCase();
  const fileCache = new Map();
  const getFile = (rel) => {
    if (!fileCache.has(rel)) fileCache.set(rel, readLogFile(home, rel));
    return fileCache.get(rel);
  };

  for (const ref of refs) {
    const check = {
      file: ref?.file || null,
      line: ref?.line || null,
      kind: ref?.kind || null,
      inspectable: false,
      parsed: false,
      matches: false,
      reason: 'not_checked',
    };
    if (!ref || !ref.file || !ref.line || !Number.isFinite(Number(ref.line))) {
      check.reason = 'invalid_log_ref';
      checks.push(check);
      continue;
    }
    const lineNo = Number(ref.line);
    const log = getFile(ref.file);
    if (!log.exists) { check.reason = 'log_file_missing'; checks.push(check); continue; }
    if (!log.readable) { check.reason = 'log_file_unreadable'; checks.push(check); continue; }
    const line = log.lines[lineNo - 1];
    if (typeof line !== 'string') { check.reason = 'line_missing'; checks.push(check); continue; }

    if (isCorruptCode) {
      try {
        JSON.parse(line);
        check.parsed = true;
        check.inspectable = true;
        check.matches = false;
        check.reason = 'line_is_valid_json_not_corrupt';
      } catch {
        check.parsed = false;
        check.inspectable = true;
        check.matches = true;
        check.reason = 'json_parse_failed_as_expected';
      }
      checks.push(check);
      continue;
    }

    let o;
    try { o = JSON.parse(line); }
    catch {
      check.reason = 'line_unparsable';
      checks.push(check);
      continue;
    }
    if (!o || typeof o !== 'object') {
      check.reason = 'line_not_object';
      checks.push(check);
      continue;
    }
    check.parsed = true;
    check.inspectable = true;
    if (ref.kind && kindOf(o) !== ref.kind) {
      check.reason = 'kind_mismatch';
      checks.push(check);
      continue;
    }

    if (code === 'AUDIT_CHAIN_BREAK') {
      const prevHash = findPreviousAuditHash(home, ref, lineNo, log.lines);
      if (!prevHash) {
        check.inspectable = false;
        check.reason = 'previous_hash_not_found';
      } else if (typeof o.prevHash !== 'string') {
        check.reason = 'prev_hash_missing';
      } else if (o.prevHash !== prevHash) {
        check.matches = true;
        check.reason = 'hash_chain_mismatch_confirmed';
      } else {
        check.reason = 'hash_chain_contiguous';
      }
      checks.push(check);
      continue;
    }

    if (code === 'RESTORE_FAILED') {
      const failed = o.restore_ok === false
        || (Array.isArray(o.restore_mismatched) && o.restore_mismatched.length > 0)
        || (typeof o.restore_mismatched === 'number' && o.restore_mismatched > 0);
      check.matches = failed;
      check.reason = failed ? 'restore_failed_confirmed' : 'restore_fields_not_failed';
      checks.push(check);
      continue;
    }

    if (isRepeated) {
      const matched = eventMatchesSignature(o, signature);
      check.matches = matched;
      check.reason = matched ? 'event_matches_signature' : 'signature_mismatch';
      checks.push(check);
      continue;
    }

    check.reason = 'unsupported_alert_code';
    checks.push(check);
  }

  let confirmed = false;
  let confirmable = checks.some((c) => c.inspectable);
  let reason = 'evidence_does_not_match_alert';

  if (isRepeated) {
    const scan = verifyRepeatedThreshold(home, req, refs);
    confirmable = scan.scanReadable || confirmable;
    confirmed = scan.thresholdMet;
    if (confirmed) reason = 'repeated_threshold_confirmed';
    else if (!confirmable) reason = checks.find((c) => !c.inspectable)?.reason || 'log_not_inspectable';
    else reason = 'repeated_threshold_not_met';
  } else if (checks.some((c) => c.matches)) {
    confirmed = true;
    reason = checks.find((c) => c.matches)?.reason || 'evidence_confirmed';
  } else if (!confirmable) {
    reason = checks.find((c) => !c.inspectable)?.reason || 'log_not_inspectable';
  }

  const verdict = confirmed ? 'confirmed' : (confirmable ? 'not_confirmed' : 'unconfirmable');
  return { confirmable, confirmed, verdict, reason, checks, checkedAt };
}

export function verifyRequirement(req, { home, now = new Date() } = {}) {
  const code = req?.evidence?.code || req?.code || null;
  const enriched = { ...req, evidence: { ...(req?.evidence || {}), code } };
  const result = verifyRequirementEvidence(enriched, { home });
  return {
    ok: true,
    requirementId: req?.id || null,
    code,
    severity: req?.severity || null,
    confirmable: Boolean(result.confirmable),
    confirmed: Boolean(result.confirmed),
    verdict: result.verdict || 'unconfirmable',
    reason: result.reason || '',
    checks: Array.isArray(result.checks) ? result.checks : [],
    checkedAt: shanghaiParts(now).iso,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const workspace = path.resolve(args.workspace);
  const stateFile = path.join(workspace, 'state.json');
  const state = readJson(stateFile, null);
  if (!state || typeof state !== 'object') {
    console.error(`state.json not found or invalid: ${stateFile}`);
    process.exit(1);
  }
  const reqRoot = state.requirements || {};
  const next = Array.isArray(reqRoot.next) ? reqRoot.next : [];
  const history = Array.isArray(reqRoot.history) ? reqRoot.history : [];
  const home = args.home || DEFAULT_LOG_HOME;

  if (args.id) {
    const req = [...next, ...history].find((x) => x && x.id === args.id);
    if (!req) {
      console.error(`requirement not found: ${args.id}`);
      process.exit(1);
    }
    const result = verifyRequirementEvidence(req, { home });
    console.log(JSON.stringify({
      ok: true,
      requirementId: req.id,
      code: req.evidence?.code || req.key || null,
      severity: req.severity || null,
      ...result,
    }, null, 2));
    return;
  }

  const results = next.filter((x) => x && x.status !== 'done').map((req) => ({
    requirementId: req.id,
    code: req.evidence?.code || req.key || null,
    severity: req.severity || null,
    ...verifyRequirementEvidence(req, { home }),
  }));
  console.log(JSON.stringify({ ok: true, results }, null, 2));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
