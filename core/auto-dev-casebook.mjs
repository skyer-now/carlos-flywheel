#!/usr/bin/env node
/**
 * 自动开发自身失败案例库（最小实现）
 * 状态存于工作区 casebook.json（schema 1），独立锁 + 原子写 + 读侧结构/大小校验；
 * 自动记录只创建/更新 candidate，显式 verify 才可升级 verified。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeJsonAtomic, redactText, nowIso, shanghaiDate, acquireFileLock, releaseLock } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');

export const CASEBOOK_SCHEMA = 1;
export const MAX_CASES = 200;
export const MAX_CASEBOOK_BYTES = 256 * 1024;
export const MAX_TEXT = 800;
export const MAX_FILES = 40;
export const MAX_RECOMMENDATIONS = 3;
export const CASE_STATUSES = Object.freeze(['candidate', 'verified', 'rejected', 'archived']);
const CASEBOOK_FILE = 'casebook.json';
const LOCK_FILE = path.join('runs', '.casebook.lock');
const CONTEXT_KEYS = ['runId', 'window', 'date', 'reportFile', 'version', 'reviewer', 'implementer', 'source'];

function fail(code, reason) {
  return { ok: false, code, reason };
}

function clipChars(value, max) {
  const chars = Array.from(String(value == null ? '' : value));
  return chars.length <= max ? chars.join('') : chars.slice(0, Math.max(0, max - 1)).join('') + '…';
}

function cleanText(value, max = MAX_TEXT) {
  let s = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  s = redactText(s, max);
  return clipChars(s, max);
}

function cleanToken(value, fallback, max = 80) {
  const s = cleanText(value, max);
  return s || fallback;
}

function resolveWorkspace(workspace) {
  const ws = path.resolve(workspace || DEFAULT_WS);
  try {
    const st = fs.statSync(ws);
    if (!st.isDirectory()) return { ok: false, code: 'CASEBOOK_WORKSPACE_INVALID', reason: '工作区不是目录' };
  } catch {
    return { ok: false, code: 'CASEBOOK_WORKSPACE_INVALID', reason: '工作区不存在或不可读' };
  }
  return { ok: true, ws };
}

function casebookPath(ws) {
  return path.join(ws, CASEBOOK_FILE);
}

/** 工作区内安全相对路径：归一/拒绝绝对/.. /控制字符/符号链接；可选存在与普通文件校验。 */
function safeWorkspacePath(ws, raw, { mustExist = false, requireFile = false } = {}) {
  if (typeof raw !== 'string') return null;
  const input = raw.trim();
  if (!input || /[\u0000-\u001f\u007f-\u009f]/.test(input)) return null;
  let s = input.replace(/\\/g, '/');
  if (s.startsWith('/') || /^[A-Za-z]:\//.test(s)) return null;
  const segs = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' || /[<>:"|?*]/.test(seg) || /[ .]$/.test(seg)) return null;
    segs.push(seg);
  }
  if (!segs.length) return null;
  const wsAbs = path.resolve(ws);
  const abs = path.resolve(wsAbs, ...segs);
  const rel = path.relative(wsAbs, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  let cur = wsAbs;
  for (let i = 0; i < segs.length; i++) {
    cur = path.join(cur, segs[i]);
    let st = null;
    try { st = fs.lstatSync(cur); } catch (e) {
      if (!e || e.code !== 'ENOENT') return null;
      if (mustExist) return null;
      break;
    }
    if (st.isSymbolicLink()) return null;
    if (i < segs.length - 1 && !st.isDirectory()) return null;
    if (i === segs.length - 1 && requireFile && !st.isFile()) return null;
    if (i === segs.length - 1 && !requireFile && !st.isFile() && !st.isDirectory()) return null;
  }
  if (mustExist) {
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) return null;
      if (requireFile && !st.isFile()) return null;
      if (!requireFile && !st.isFile() && !st.isDirectory()) return null;
    } catch { return null; }
  }
  return segs.join('/');
}

function normalizeFileList(ws, list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const rel = safeWorkspacePath(ws, raw, { mustExist: false, requireFile: false });
    if (!rel) return { ok: false, code: 'CASEBOOK_INVALID_PATH', reason: '涉及文件路径不安全或越界' };
    if (!seen.has(rel)) { seen.add(rel); out.push(rel); }
    if (out.length >= MAX_FILES) break;
  }
  return { ok: true, files: out };
}

function normalizeContext(ws, context) {
  const out = {};
  if (!context || typeof context !== 'object' || Array.isArray(context)) return { ok: true, context: out };
  let count = 0;
  for (const key of CONTEXT_KEYS) {
    if (!Object.hasOwn(context, key)) continue;
    const value = context[key];
    if (value === null || value === undefined || value === '') continue;
    if (key === 'reportFile') {
      const rel = safeWorkspacePath(ws, value, { mustExist: false, requireFile: false });
      if (!rel) return { ok: false, code: 'CASEBOOK_INVALID_PATH', reason: '上下文报告路径不安全或越界' };
      out[key] = rel;
    } else {
      const text = cleanText(value, key === 'runId' ? 120 : 80);
      if (text) out[key] = text;
    }
    count++;
    if (count >= 12) break;
  }
  return { ok: true, context: out };
}

function mergeContext(existing, incoming) {
  return { ...(existing || {}), ...(incoming || {}) };
}

function mergeFiles(existing, incoming) {
  const out = [];
  const seen = new Set();
  for (const f of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (typeof f !== 'string' || !f || seen.has(f)) continue;
    seen.add(f);
    out.push(f);
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

function caseIdFromSignature(signature) {
  return 'cb-' + crypto.createHash('sha1').update(String(signature)).digest('hex').slice(0, 12);
}

function safeStoredRel(value) {
  if (typeof value !== 'string' || !value) return false;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return false;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  const segs = value.split('/');
  return segs.length > 0 && segs.every((seg) => seg && seg !== '.' && seg !== '..' && !/[<>:"|?*]/.test(seg) && !/[ .]$/.test(seg));
}

function validStoredCase(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  if (typeof c.id !== 'string' || !c.id || typeof c.signature !== 'string' || !c.signature) return false;
  if (typeof c.category !== 'string' || !c.category || typeof c.source !== 'string' || !c.source) return false;
  if (typeof c.phenomenon !== 'string' || !c.phenomenon) return false;
  if (!c.context || typeof c.context !== 'object' || Array.isArray(c.context)) return false;
  if (Object.keys(c.context).some((k) => !CONTEXT_KEYS.includes(k) || typeof c.context[k] !== 'string')) return false;
  if (typeof c.context.reportFile === 'string' && !safeStoredRel(c.context.reportFile)) return false;
  if (!Array.isArray(c.files) || c.files.some((f) => !safeStoredRel(f))) return false;
  if (!Number.isSafeInteger(c.occurrences) || c.occurrences < 1) return false;
  if (typeof c.firstSeenAt !== 'string' || typeof c.lastSeenAt !== 'string' || typeof c.updatedAt !== 'string') return false;
  if (!CASE_STATUSES.includes(c.status)) return false;
  for (const key of ['rootCause', 'fix', 'lesson']) {
    if (!(c[key] === null || typeof c[key] === 'string')) return false;
  }
  if (!(c.statusNote === null || typeof c.statusNote === 'string')) return false;
  const r = c.regression;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  if (!['testFile', 'command', 'evidence'].every((k) => r[k] === null || typeof r[k] === 'string')) return false;
  if (r.testFile !== null && !safeStoredRel(r.testFile)) return false;
  if (r.evidence !== null && !safeStoredRel(r.evidence)) return false;
  return true;
}

function readCasebook(ws) {
  const file = casebookPath(ws);
  let st
  try { st = fs.lstatSync(file) } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: true, missing: true, data: { schema: CASEBOOK_SCHEMA, cases: [] }, file }
    return fail('CASEBOOK_READ_FAILED', '案例库不可读')
  }
  if (st.isSymbolicLink() || !st.isFile()) return fail('CASEBOOK_PATH_UNSAFE', '案例库路径不安全')
  if (st.size > MAX_CASEBOOK_BYTES) return fail('CASEBOOK_OVERSIZE', '案例库超过大小上限')
  let parsed
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fail('CASEBOOK_CORRUPT', '案例库损坏或结构不符合预期') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.schema !== CASEBOOK_SCHEMA || !Array.isArray(parsed.cases)) {
    return fail('CASEBOOK_CORRUPT', '案例库损坏或结构不符合预期')
  }
  if (parsed.cases.length > MAX_CASES) return fail('CASEBOOK_OVERSIZE', '案例库超过条数上限')
  if (!parsed.cases.every(validStoredCase)) return fail('CASEBOOK_CORRUPT', '案例库损坏或结构不符合预期')
  return { ok: true, missing: false, data: { schema: CASEBOOK_SCHEMA, cases: parsed.cases }, file }
}

function checkWriteBudget(cases) {
  if (cases.length > MAX_CASES) return fail('CASEBOOK_OVERSIZE', '案例数量超过上限')
  const size = Buffer.byteLength(JSON.stringify({ schema: CASEBOOK_SCHEMA, cases }, null, 2) + '\n', 'utf8')
  if (size > MAX_CASEBOOK_BYTES) return fail('CASEBOOK_OVERSIZE', '案例库超过大小上限')
  return null
}

function writeCasebook(ws, data) {
  const budget = checkWriteBudget(data.cases);
  if (budget) return budget;
  try {
    writeJsonAtomic(casebookPath(ws), { schema: CASEBOOK_SCHEMA, cases: data.cases });
    return { ok: true };
  } catch (e) {
    return fail('CASEBOOK_WRITE_FAILED', '案例库写入失败：' + (e && e.code ? e.code : 'UNKNOWN'));
  }
}

function withCasebookLock(ws, fn) {
  const lockFile = path.join(ws, LOCK_FILE);
  const deadline = Date.now() + 5000;
  const info = { kind: 'auto-dev-casebook', pid: process.pid, runId: `casebook-${process.pid}-${Date.now()}`, ttlMinutes: 2 };
  let acquired = null;
  while (Date.now() < deadline) {
    try { acquired = acquireFileLock(lockFile, info, 2); break; } catch (e) {
      if (!e || e.code !== 'LOCK_HELD') return fail('CASEBOOK_LOCK_FAILED', '案例库锁不可用');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  if (!acquired) return fail('CASEBOOK_LOCKED', '案例库锁被占用');
  try { return fn(); } finally { releaseLock(lockFile, info.runId); }
}

function sanitizeOutputCase(c) {
  const clean = (v) => (v === null ? null : cleanText(v, MAX_TEXT));
  return {
    id: c.id,
    signature: c.signature,
    category: c.category,
    source: c.source,
    phenomenon: cleanText(c.phenomenon, MAX_TEXT),
    context: { ...(c.context || {}) },
    files: [...(c.files || [])],
    occurrences: c.occurrences,
    firstSeenAt: c.firstSeenAt,
    lastSeenAt: c.lastSeenAt,
    status: c.status,
    rootCause: clean(c.rootCause),
    fix: clean(c.fix),
    lesson: clean(c.lesson),
    regression: {
      testFile: c.regression ? c.regression.testFile : null,
      command: c.regression && c.regression.command !== null ? cleanText(c.regression.command, 300) : null,
      evidence: c.regression ? c.regression.evidence : null,
    },
    statusNote: clean(c.statusNote),
    updatedAt: c.updatedAt,
  };
}

function prepareAddInput(input, ws) {
  const a = input && typeof input === 'object' ? input : {};
  const category = cleanToken(a.category, 'unknown', 60);
  const source = cleanToken(a.source, 'unknown', 120);
  const phenomenon = cleanText(a.phenomenon ?? a.summary ?? a.text ?? '', MAX_TEXT);
  if (!phenomenon) return fail('CASEBOOK_PHENOMENON_REQUIRED', '失败现象摘要不能为空');
  const filesRes = normalizeFileList(ws, a.files);
  if (!filesRes.ok) return filesRes;
  const ctxRes = normalizeContext(ws, a.context);
  if (!ctxRes.ok) return ctxRes;
  const rawEvidence = a.evidence ?? (a.regression && a.regression.evidence);
  let evidence = null;
  if (rawEvidence !== undefined && rawEvidence !== null && rawEvidence !== '') {
    evidence = safeWorkspacePath(ws, rawEvidence, { mustExist: true, requireFile: true });
    if (!evidence) return fail('CASEBOOK_INVALID_EVIDENCE', '案例证据必须是工作区内存在的普通文件');
  }
  let signature = cleanText(a.signature, 200);
  if (!signature) {
    const hash = crypto.createHash('sha1').update(`${category}\0${source}\0${phenomenon}`).digest('hex').slice(0, 16);
    signature = `sig-${hash}`;
  }
  return { ok: true, category, source, phenomenon, files: filesRes.files, context: ctxRes.context, evidence, signature };
}

/** 自动/手动记录失败候选：只创建或更新 candidate/count，不自动 verified。 */
export function addCase(input = {}, options = {}) {
  const wsRes = resolveWorkspace(options.workspace || input.workspace);
  if (!wsRes.ok) return wsRes;
  const ws = wsRes.ws;
  const prep = prepareAddInput(input, ws);
  if (!prep.ok) return prep;
  return withCasebookLock(ws, () => {
    const read = readCasebook(ws);
    if (!read.ok) return read;
    const cases = read.data.cases.map((c) => ({ ...c }));
    const idx = cases.findIndex((c) => c.signature === prep.signature);
    const now = nowIso();
    if (idx >= 0) {
      const ex = cases[idx];
      const updated = {
        ...ex,
        occurrences: ex.occurrences + 1,
        lastSeenAt: now,
        updatedAt: now,
        files: mergeFiles(ex.files, prep.files),
        context: mergeContext(ex.context, prep.context),
        regression: {
          ...ex.regression,
          ...(ex.regression && ex.regression.evidence ? {} : (prep.evidence ? { evidence: prep.evidence } : {})),
        },
      };
      cases[idx] = updated;
      const w = writeCasebook(ws, { schema: CASEBOOK_SCHEMA, cases });
      if (!w.ok) return w;
      return { ok: true, created: false, updated: true, duplicate: true, case: sanitizeOutputCase(updated) };
    }
    if (cases.length >= MAX_CASES) return fail('CASEBOOK_OVERSIZE', '案例数量超过上限');
    const entry = {
      id: caseIdFromSignature(prep.signature),
      signature: prep.signature,
      category: prep.category,
      source: prep.source,
      phenomenon: prep.phenomenon,
      context: prep.context,
      files: prep.files,
      occurrences: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: 'candidate',
      rootCause: null,
      fix: null,
      lesson: null,
      regression: { testFile: null, command: null, evidence: prep.evidence || null },
      statusNote: null,
      updatedAt: now,
    };
    cases.push(entry);
    const w = writeCasebook(ws, { schema: CASEBOOK_SCHEMA, cases });
    if (!w.ok) return w;
    return { ok: true, created: true, updated: false, duplicate: false, case: sanitizeOutputCase(entry) };
  });
}

export const recordCase = addCase;

/** 显式升级为已验证案例：必须补齐根因/修复/教训、普通回归测试文件与证据文件。 */
export function verifyCase(id, input = {}, options = {}) {
  const cid = typeof id === 'string' ? id.trim() : '';
  if (!cid) return fail('CASEBOOK_ID_REQUIRED', '缺少案例 id');
  const wsRes = resolveWorkspace(options.workspace || (input && input.workspace));
  if (!wsRes.ok) return wsRes;
  const ws = wsRes.ws;
  const a = input && typeof input === 'object' ? input : {};
  const rootCause = cleanText(a.rootCause ?? a['root-cause'] ?? '', MAX_TEXT);
  const fix = cleanText(a.fix ?? '', MAX_TEXT);
  const lesson = cleanText(a.lesson ?? '', MAX_TEXT);
  if (!rootCause || !fix || !lesson) {
    return fail('CASEBOOK_VERIFY_INCOMPLETE', 'verify 必须提供非空 rootCause、fix、lesson');
  }
  const rawTest = a.testFile ?? a['test-file'] ?? a.regressionTest ?? (a.regression && a.regression.testFile);
  const rawEvidence = a.evidence ?? (a.regression && a.regression.evidence);
  const testFile = safeWorkspacePath(ws, rawTest, { mustExist: true, requireFile: true });
  if (!testFile) return fail('CASEBOOK_REGRESSION_TEST_INVALID', '回归测试必须是工作区内存在的普通文件');
  const evidence = safeWorkspacePath(ws, rawEvidence, { mustExist: true, requireFile: true });
  if (!evidence) return fail('CASEBOOK_EVIDENCE_INVALID', '验证证据必须是工作区内存在的普通文件');
  const command = a.command === undefined || a.command === null ? null : (cleanText(a.command, 300) || null);
  const note = a.note === undefined || a.note === null ? undefined : cleanText(a.note, MAX_TEXT);
  return withCasebookLock(ws, () => {
    const read = readCasebook(ws);
    if (!read.ok) return read;
    const cases = read.data.cases.map((c) => ({ ...c }));
    const idx = cases.findIndex((c) => c.id === cid);
    if (idx < 0) return fail('CASEBOOK_NOT_FOUND', '未找到该案例');
    const ex = cases[idx];
    if (ex.status === 'rejected') return fail('CASEBOOK_REJECTED', '已驳回案例不可 verify 升级');
    if (ex.status === 'archived') return fail('CASEBOOK_ARCHIVED', '已归档案例不可 verify 升级');
    const now = nowIso();
    const updated = {
      ...ex,
      status: 'verified',
      rootCause,
      fix,
      lesson,
      regression: { testFile, command, evidence },
      statusNote: note !== undefined ? (note || null) : ex.statusNote,
      updatedAt: now,
    };
    cases[idx] = updated;
    const w = writeCasebook(ws, { schema: CASEBOOK_SCHEMA, cases });
    if (!w.ok) return w;
    return { ok: true, verified: true, case: sanitizeOutputCase(updated) };
  });
}

/** 驳回案例：必须写理由；保留墓碑，不自动复活，不进入推荐。 */
export function rejectCase(id, input = {}, options = {}) {
  const cid = typeof id === 'string' ? id.trim() : '';
  if (!cid) return fail('CASEBOOK_ID_REQUIRED', '缺少案例 id');
  const wsRes = resolveWorkspace(options.workspace || (input && input.workspace));
  if (!wsRes.ok) return wsRes;
  const ws = wsRes.ws;
  const noteRaw = typeof input === 'string' ? input : (input && (input.note ?? input.reason ?? input.statusNote));
  const note = cleanText(noteRaw, MAX_TEXT);
  if (!note) return fail('CASEBOOK_REJECT_NOTE_REQUIRED', '驳回案例需要提供理由');
  return withCasebookLock(ws, () => {
    const read = readCasebook(ws);
    if (!read.ok) return read;
    const cases = read.data.cases.map((c) => ({ ...c }));
    const idx = cases.findIndex((c) => c.id === cid);
    if (idx < 0) return fail('CASEBOOK_NOT_FOUND', '未找到该案例');
    const updated = { ...cases[idx], status: 'rejected', statusNote: note, updatedAt: nowIso() };
    cases[idx] = updated;
    const w = writeCasebook(ws, { schema: CASEBOOK_SCHEMA, cases });
    if (!w.ok) return w;
    return { ok: true, rejected: true, case: sanitizeOutputCase(updated) };
  });
}

/** 归档案例：保留原始记录，不进入推荐。 */
export function archiveCase(id, input = {}, options = {}) {
  const cid = typeof id === 'string' ? id.trim() : '';
  if (!cid) return fail('CASEBOOK_ID_REQUIRED', '缺少案例 id');
  const wsRes = resolveWorkspace(options.workspace || (input && input.workspace));
  if (!wsRes.ok) return wsRes;
  const ws = wsRes.ws;
  const noteRaw = typeof input === 'string' ? input : (input && (input.note ?? input.reason ?? input.statusNote));
  const note = noteRaw === undefined || noteRaw === null || noteRaw === '' ? null : (cleanText(noteRaw, MAX_TEXT) || null);
  return withCasebookLock(ws, () => {
    const read = readCasebook(ws);
    if (!read.ok) return read;
    const cases = read.data.cases.map((c) => ({ ...c }));
    const idx = cases.findIndex((c) => c.id === cid);
    if (idx < 0) return fail('CASEBOOK_NOT_FOUND', '未找到该案例');
    const updated = { ...cases[idx], status: 'archived', statusNote: note !== null ? note : cases[idx].statusNote, updatedAt: nowIso() };
    cases[idx] = updated;
    const w = writeCasebook(ws, { schema: CASEBOOK_SCHEMA, cases });
    if (!w.ok) return w;
    return { ok: true, archived: true, case: sanitizeOutputCase(updated) };
  });
}

/** 只读列出案例。 */
export function listCases(options = {}) {
  const wsRes = resolveWorkspace(options.workspace);
  if (!wsRes.ok) return wsRes;
  const read = readCasebook(wsRes.ws);
  if (!read.ok) return read;
  let cases = read.data.cases.map(sanitizeOutputCase);
  if (typeof options.status === 'string' && options.status.trim()) {
    const status = options.status.trim();
    if (!CASE_STATUSES.includes(status)) return fail('CASEBOOK_INVALID_STATUS', '未知案例状态');
    cases = cases.filter((c) => c.status === status);
  }
  return { ok: true, count: cases.length, cases };
}

/** 只读查看单个案例。 */
export function showCase(id, options = {}) {
  const cid = typeof id === 'string' ? id.trim() : '';
  if (!cid) return fail('CASEBOOK_ID_REQUIRED', '缺少案例 id');
  const wsRes = resolveWorkspace(options.workspace);
  if (!wsRes.ok) return wsRes;
  const read = readCasebook(wsRes.ws);
  if (!read.ok) return read;
  const hit = read.data.cases.find((c) => c.id === cid);
  if (!hit) return fail('CASEBOOK_NOT_FOUND', '未找到该案例');
  return { ok: true, case: sanitizeOutputCase(hit) };
}

/** 只读推荐：仅 verified，按文件重合/次数/最近时间排序，最多 3 条短摘要。 */
export function recommendCases(options = {}) {
  const wsRes = resolveWorkspace(options.workspace);
  if (!wsRes.ok) return wsRes;
  const ws = wsRes.ws;
  const rawFiles = Array.isArray(options.files) ? options.files : [];
  const fileRes = normalizeFileList(ws, rawFiles);
  if (!fileRes.ok) return fileRes;
  const wanted = new Set(fileRes.files);
  const read = readCasebook(ws);
  if (!read.ok) return read;
  const ranked = read.data.cases
    .filter((c) => c.status === 'verified')
    .map((c) => {
      const overlapFiles = (c.files || []).filter((f) => wanted.has(f));
      return { c, overlapFiles, overlapCount: overlapFiles.length, ts: Date.parse(c.lastSeenAt || '') || 0 };
    })
    .sort((a, b) => (b.overlapCount - a.overlapCount) || ((b.c.occurrences || 0) - (a.c.occurrences || 0)) || (b.ts - a.ts) || String(a.c.id).localeCompare(String(b.c.id)));
  const recommendations = ranked.slice(0, MAX_RECOMMENDATIONS).map(({ c, overlapFiles, overlapCount }) => ({
    id: c.id,
    category: c.category,
    summary: clipChars(c.phenomenon, 140),
    overlapCount,
    overlapFiles,
    occurrences: c.occurrences,
    lastSeenAt: c.lastSeenAt,
  }));
  return { ok: true, count: recommendations.length, recommendations };
}

// ---- CLI -------------------------------------------------------------------
function parseCli(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = out[key] === undefined ? next : [].concat(out[key], next);
        i++;
      } else {
        out[key] = true;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function listFlag(v) {
  if (v === undefined) return [];
  if (Array.isArray(v)) return v.flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean);
  return String(v).split(',').map((x) => x.trim()).filter(Boolean);
}

function firstFlag(v) {
  return Array.isArray(v) ? v[v.length - 1] : v;
}

export function runCli(argv = process.argv.slice(2)) {
  const args = parseCli(argv);
  const cmd = args._[0];
  const workspace = typeof args.workspace === 'string' ? args.workspace : DEFAULT_WS;
  const id = args._[1];
  let res;
  if (cmd === 'add' || cmd === 'record') {
    const files = [...listFlag(args.file), ...listFlag(args.files)];
    const context = {};
    if (args['run-id'] !== undefined) context.runId = firstFlag(args['run-id']);
    if (args.window !== undefined) context.window = firstFlag(args.window);
    if (args.date !== undefined) context.date = firstFlag(args.date);
    if (args['report-file'] !== undefined) context.reportFile = firstFlag(args['report-file']);
    if (args.version !== undefined) context.version = firstFlag(args.version);
    if (args.reviewer !== undefined) context.reviewer = firstFlag(args.reviewer);
    if (args.implementer !== undefined) context.implementer = firstFlag(args.implementer);
    res = addCase({
      category: args.category,
      source: args.source,
      phenomenon: args.summary ?? args.phenomenon,
      signature: args.signature,
      files,
      context,
      evidence: firstFlag(args.evidence),
    }, { workspace });
  } else if (cmd === 'verify') {
    res = verifyCase(id, {
      rootCause: firstFlag(args['root-cause'] ?? args.rootCause),
      fix: firstFlag(args.fix),
      lesson: firstFlag(args.lesson),
      testFile: firstFlag(args['test-file'] ?? args['regression-test'] ?? args.testFile),
      evidence: firstFlag(args.evidence),
      command: firstFlag(args.command),
      note: firstFlag(args.note),
    }, { workspace });
  } else if (cmd === 'reject') {
    res = rejectCase(id, { note: firstFlag(args.note ?? args.reason) }, { workspace });
  } else if (cmd === 'archive') {
    res = archiveCase(id, { note: firstFlag(args.note) }, { workspace });
  } else if (cmd === 'list') {
    res = listCases({ workspace, status: firstFlag(args.status) });
  } else if (cmd === 'show') {
    res = showCase(id, { workspace });
  } else if (cmd === 'recommend') {
    const files = [...listFlag(args.file), ...listFlag(args.files)];
    res = recommendCases({ workspace, files });
  } else {
    res = fail('CASEBOOK_UNKNOWN_COMMAND', '未知命令；可用：add|record|verify|reject|archive|list|show|recommend');
  }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  return res && res.ok ? 0 : 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isMain = invokedPath && invokedPath === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  process.exitCode = runCli(process.argv.slice(2));
}
