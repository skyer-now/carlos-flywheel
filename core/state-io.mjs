#!/usr/bin/env node
/**
 * Carlos Flywheel｜统一状态读写与文件锁
 *
 * 目标：
 * - 所有对 state.json 的读改写都经过文件锁 + rev 比较交换，避免丢更新；
 * - 解析失败时拒绝回写（不 fallback 成空对象覆盖整份状态）；
 * - 提供原子写、JSONL 追加、脱敏与时间工具，供新脚本复用。
 *
 * 约束：不联网、不调用 ghost_*、不写日志原文/凭据/绝对路径。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const SCHEMA = 2;

export function projectTimeZone(env = process.env) {
  const raw = env && env.CARLOS_FLYWHEEL_TIMEZONE ? String(env.CARLOS_FLYWHEEL_TIMEZONE).trim() : '';
  const tz = raw || 'Asia/Shanghai';
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); return tz; } catch { return 'Asia/Shanghai'; }
}

function tzOffsetMinutes(utcMs, timeZone) {
  const d = new Date(utcMs);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const asUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), Number(map.hour), Number(map.minute), Number(map.second));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

function offsetLabel(minutes) {
  const sign = minutes >= 0 ? '+' : '-';
  const a = Math.abs(minutes);
  return sign + String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0');
}

/** 按项目时区（默认 Asia/Shanghai，可由 CARLOS_FLYWHEEL_TIMEZONE 覆盖）返回本地日期/时间/ISO。 */
export function zonedParts(input = new Date(), timeZone = projectTimeZone()) {
  const d = input instanceof Date ? input : new Date(input);
  const ms = d.getTime();
  if (!Number.isFinite(ms)) throw new Error('invalid date');
  const tz = timeZone || projectTimeZone();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const date = `${map.year}-${map.month}-${map.day}`;
  const time = `${map.hour}:${map.minute}`;
  const seconds = map.second || '00';
  const minutes = Number(map.hour) * 60 + Number(map.minute);
  const off = tzOffsetMinutes(ms, tz);
  return {
    date, time, iso: `${date}T${time}:${seconds}${offsetLabel(off)}`,
    minutes, timeZone: tz, offsetMinutes: off,
  };
}

export function shanghaiDate(d = new Date(), timeZone = projectTimeZone()) {
  return zonedParts(d, timeZone).date;
}

export function shanghaiHHmm(d = new Date(), timeZone = projectTimeZone()) {
  return zonedParts(d, timeZone).time;
}

/** 解析时间；无偏移的 ISO 串按项目时区解释。返回毫秒，失败返回 NaN。 */
export function parseTimeMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string' || !value.trim()) return NaN;
  const s = value.trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(s);
  if (local) {
    const [, y, mo, d, h, mi, sec = '0', frac = '0'] = local;
    const tz = projectTimeZone();
    const utcGuess = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec), Number(frac.padEnd(3, '0')));
    const off1 = tzOffsetMinutes(utcGuess, tz);
    const actual = utcGuess - off1 * 60000;
    const off2 = tzOffsetMinutes(actual, tz);
    return off2 === off1 ? actual : utcGuess - off2 * 60000;
  }
  return Date.parse(s);
}

/** 由本地日期 + 分钟数生成带项目时区偏移的 ISO 时间。 */
export function isoFromLocalDateTime(date, minutes, timeZone = projectTimeZone()) {
  const [y, mo, d] = String(date).split('-').map(Number);
  const tz = timeZone || projectTimeZone();
  const utcGuess = Date.UTC(y, mo - 1, d, 0, 0, 0) + Number(minutes) * 60000;
  const off1 = tzOffsetMinutes(utcGuess, tz);
  const actual = utcGuess - off1 * 60000;
  const off2 = tzOffsetMinutes(actual, tz);
  const finalMs = off2 === off1 ? actual : utcGuess - off2 * 60000;
  return zonedParts(new Date(finalMs), tz).iso;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** 拒绝写入符号链接目标（不跟随链接），避免写到工作区之外。 */
const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY']);
function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
export function renameWithRetry(src, dst, { attempts = 10, baseDelayMs = 15 } = {}) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try { fs.renameSync(src, dst); return true; }
    catch (e) {
      lastErr = e;
      if (!e || !RENAME_RETRY_CODES.has(e.code)) throw e;
      sleepSync(Math.min(120, baseDelayMs * (i + 1)));
    }
  }
  throw lastErr;
}

function assertNotSymlink(file) {
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink()) {
      const err = new Error('refuse to write through symlink: ' + path.basename(file));
      err.code = 'SYMLINK_TARGET';
      throw err;
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

export function writeJsonAtomic(file, value) {
  ensureDir(path.dirname(file));
  assertNotSymlink(file);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  assertNotSymlink(file);
  renameWithRetry(tmp, file);
}

export function writeTextAtomic(file, text) {
  ensureDir(path.dirname(file));
  assertNotSymlink(file);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  fs.writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx' });
  assertNotSymlink(file);
  renameWithRetry(tmp, file);
}

/** 递归目录清单哈希：按相对路径排序后对 `rel:sha256` 求整体 sha256。 */
export function computeDirManifest(dir, { exclude = [] } = {}) {
  if (!dir || !fs.existsSync(dir)) return { ok: false, code: 'DIR_MISSING', dir, files: 0, hash: null, entries: [] };
  const entries = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) { entries.push({ rel, symlink: true, sha256: null }); continue; }
      if (st.isDirectory()) {
        if (name === '.git' || exclude.includes(name)) continue;
        walk(full);
      } else if (st.isFile()) {
        if (exclude.includes(name)) continue;
        entries.push({ rel, size: st.size, sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') });
      }
    }
  };
  walk(dir);
  entries.sort((a, b) => a.rel.localeCompare(b.rel));
  const hash = crypto.createHash('sha256').update(entries.map((e) => `${e.rel}:${e.sha256 || 'symlink'}`).join('\n')).digest('hex');
  return { ok: true, dir, files: entries.length, hash, entries };
}

/** 比较两个目录清单。 */
export function compareDirManifests(build, install) {
  const bMap = new Map((build.entries || []).map((e) => [e.rel, e.sha256]));
  const iMap = new Map((install.entries || []).map((e) => [e.rel, e.sha256]));
  const missing = [];
  const changed = [];
  const extra = [];
  for (const [rel, sha] of bMap) {
    if (!iMap.has(rel)) missing.push(rel);
    else if (iMap.get(rel) !== sha) changed.push(rel);
  }
  for (const rel of iMap.keys()) {
    if (bMap.has(rel)) continue;
    extra.push(rel);
  }
  const ok = missing.length === 0 && changed.length === 0 && extra.length === 0;
  return { ok, missing, changed, extra };
}

export function readJsonStrict(file) {
  const text = fs.readFileSync(file, 'utf8');
  return JSON.parse(text);
}

export function readJsonSafe(file, fallback = null) {
  try { return readJsonStrict(file); } catch { return fallback; }
}

export function appendJsonl(file, obj) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8');
}

/** 轻量脱敏：覆盖常见凭据形态与 Windows/POSIX 绝对路径；长度截断。 */
export function redactText(value, maxLen = 200) {
  let s = String(value == null ? '' : value);
  s = s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted-key]');
  s = s.replace(/\b(Bearer\s+)[A-Za-z0-9._\-]{8,}/gi, '$1[redacted]');
  s = s.replace(/([A-Za-z_][A-Za-z0-9_]*\s*(?:=|:)\s*)(["']?)([^\s"',;]{6,})\2/g, (m, k, q, v) => {
    if (!/(pass|pwd|secret|token|key|auth|cookie|credential)/i.test(k)) return m;
    return `${k}${q}[redacted]${q}`;
  });
  s = s.replace(/\b(ghp_|gho_|ghu_|ghs_|github_pat_|sk-[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{12,})[A-Za-z0-9_\-]*/g, '[redacted]');
  s = s.replace(/[A-Za-z]:\\[^\s"'<>|]+/g, '[path]');
  s = s.replace(/(^|\s)\/(?:Users|home|etc|var|opt|tmp)\/[^\s"'<>|]+/g, '$1[path]');
  if (s.length > maxLen) s = s.slice(0, maxLen) + '…';
  return s;
}

export class LockHeldError extends Error {
  constructor(lockFile, holder) {
    super('lock held: ' + lockFile);
    this.code = 'LOCK_HELD';
    this.lockFile = lockFile;
    this.holder = holder;
  }
}

function lockPaths(workspace) {
  const runsDir = path.join(workspace, 'runs');
  return { runsDir, stateLock: path.join(runsDir, '.state.lock') };
}

const LOCK_SLEEP = new Int32Array(new SharedArrayBuffer(4));
function sleepMs(ms) { Atomics.wait(LOCK_SLEEP, 0, 0, ms); }
function tokenOf(prefix) { return prefix + '-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'); }
function readRawText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }
function parseJsonRaw(raw) { if (raw == null) return null; try { return JSON.parse(raw); } catch { return null; } }

function writeFileAtomicPlain(file, text) {
  assertNotSymlink(file);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx' });
    assertNotSymlink(file);
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

// 锁元操作使用短 guard 锁串行化：检查 holder、校验过期、原子替换/删除都不会互相踩踏。
function acquireGuard(lockFile, timeoutMs = 5000) {
  const guardFile = lockFile + '.guard';
  ensureDir(path.dirname(guardFile));
  const deadline = Date.now() + timeoutMs;
  const token = tokenOf('guard');
  const record = { pid: process.pid, token, startedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 5000).toISOString() };
  while (Date.now() < deadline) {
    try {
      assertNotSymlink(guardFile);
      const fd = fs.openSync(guardFile, 'wx');
      try { fs.writeFileSync(fd, JSON.stringify(record) + '\n', 'utf8'); } finally { fs.closeSync(fd); }
      return { guardFile, token };
    } catch (e) {
      if (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EBUSY') {
        // Windows 在 guard 文件刚被删除/替换的短窗口内可能返回 EPERM/EACCES，按竞争重试。
        sleepMs(5);
        continue;
      }
      if (e.code && e.code !== 'EEXIST') throw e;
      const raw = readRawText(guardFile);
      const holder = parseJsonRaw(raw);
      let stale = false;
      if (holder && typeof holder.expiresAt === 'string') {
        stale = !(Date.parse(holder.expiresAt) > Date.now());
      } else {
        try { const st = fs.statSync(guardFile); stale = Date.now() - st.mtimeMs > 2000; } catch { stale = true; }
      }
      if (stale) {
        const stalePath = `${guardFile}.stale-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        try {
          renameWithRetry(guardFile, stalePath);
          const moved = readRawText(stalePath);
          if (moved === raw) {
            try { fs.unlinkSync(stalePath); } catch {}
          } else {
            try { if (!fs.existsSync(guardFile)) renameWithRetry(stalePath, guardFile); else fs.unlinkSync(stalePath); } catch {}
          }
        } catch {}
        continue;
      }
      sleepMs(5);
    }
  }
  throw new LockHeldError(lockFile, readLock(lockFile));
}

function releaseGuard(guard) {
  const raw = readRawText(guard.guardFile);
  if (raw == null) return;
  const holder = parseJsonRaw(raw);
  if (!holder || holder.token !== guard.token) return;
  try { fs.unlinkSync(guard.guardFile); } catch {}
}

function withLockGuard(lockFile, fn) {
  const guard = acquireGuard(lockFile);
  try { return fn(); } finally { releaseGuard(guard); }
}

/** 获取独占锁文件（wx 创建；陈旧锁在 guard 内校验 holder 后原子替换）。 */
export function acquireFileLock(lockFile, info, ttlMinutes = 60) {
  ensureDir(path.dirname(lockFile));
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return withLockGuard(lockFile, () => {
        const now = Date.now();
        const startedAt = info && info.startedAt ? info.startedAt : new Date(now).toISOString();
        const record = {
          ...info,
          startedAt,
          heartbeatAt: new Date(now).toISOString(),
          expiresAt: new Date(now + ttlMinutes * 60000).toISOString(),
          ttlMinutes,
        };
        const raw = readRawText(lockFile);
        if (raw == null) {
          try {
            assertNotSymlink(lockFile);
            const fd = fs.openSync(lockFile, 'wx');
            try { fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n', 'utf8'); } finally { fs.closeSync(fd); }
            return record;
          } catch (e) {
            if (e.code === 'EEXIST') { const err = new Error('lock appeared'); err.code = 'LOCK_RETRY'; throw err; }
            throw e;
          }
        }
        const holder = parseJsonRaw(raw);
        if (!holder) {
          let age = Infinity;
          try { age = Date.now() - fs.statSync(lockFile).mtimeMs; } catch {}
          if (age < 1000) throw new LockHeldError(lockFile, null);
        } else {
          const exp = typeof holder.expiresAt === 'string' ? Date.parse(holder.expiresAt) : 0;
          if (Number.isFinite(exp) && exp > now) throw new LockHeldError(lockFile, holder);
        }
        // 陈旧锁：再次确认待接管的仍是刚才观察到的 holder（防止误覆盖刚续期/新建的锁），再原子替换。
        const recheck = readRawText(lockFile);
        if (recheck !== raw) { const err = new Error('lock changed during takeover'); err.code = 'LOCK_RETRY'; throw err; }
        writeFileAtomicPlain(lockFile, JSON.stringify(record, null, 2) + '\n');
        return record;
      });
    } catch (e) {
      if (e && e.code === 'LOCK_RETRY') { lastErr = e; sleepMs(5); continue; }
      throw e;
    }
  }
  throw new LockHeldError(lockFile, readLock(lockFile) || lastErr);
}

export function readLock(lockFile) {
  return readJsonSafe(lockFile, null);
}

/** 续期：必须校验 holder（runId）一致；在 guard 内原子替换锁文件。 */
export function refreshLock(lockFile, runId, extendMinutes = 0) {
  if (!runId) return null;
  if (!fs.existsSync(lockFile)) return null;
  return withLockGuard(lockFile, () => {
    const raw = readRawText(lockFile);
    if (raw == null) return null;
    const holder = parseJsonRaw(raw);
    if (!holder || holder.runId !== runId) return null;
    const now = Date.now();
    const ttl = Math.max(holder.ttlMinutes || 60, 1);
    holder.heartbeatAt = new Date(now).toISOString();
    holder.expiresAt = new Date(now + (extendMinutes > 0 ? extendMinutes : ttl) * 60000).toISOString();
    const again = readRawText(lockFile);
    if (again !== raw) return null;
    writeFileAtomicPlain(lockFile, JSON.stringify(holder, null, 2) + '\n');
    return holder;
  });
}

/** 释放：仅当 holder 匹配（或双方都无 runId 的兼容锁）时删除，防止误删接管后的新锁。 */
export function releaseLock(lockFile, runId) {
  if (!fs.existsSync(lockFile)) return true;
  return withLockGuard(lockFile, () => {
    const raw = readRawText(lockFile);
    if (raw == null) return true;
    const holder = parseJsonRaw(raw);
    if (holder) {
      if (runId) { if (holder.runId !== runId) return false; }
      else if (holder.runId) return false;
    } else if (runId) {
      return false;
    }
    const again = readRawText(lockFile);
    if (again !== raw) return false;
    try { fs.unlinkSync(lockFile); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return true;
  });
}

const heldStateLocks = new Map();

/** 进程内/跨进程短锁：用于 state.json 读改写；同一工作区支持同步重入（writeState 在 withStateLock 内调用不重复加锁）。 */
export function withStateLock(workspace, fn, { ttlMinutes = 2, timeoutMs = 15000, lockKey = null } = {}) {
  const key = path.resolve(lockKey || workspace);
  const depth = heldStateLocks.get(key) || 0;
  if (depth > 0) {
    heldStateLocks.set(key, depth + 1);
    try { return fn(); } finally {
      const n = (heldStateLocks.get(key) || 1) - 1;
      if (n <= 0) heldStateLocks.delete(key); else heldStateLocks.set(key, n);
    }
  }
  const { stateLock } = lockPaths(workspace);
  const deadline = Date.now() + timeoutMs;
  const info = { kind: 'state-io', pid: process.pid, runId: tokenOf('state'), ttlMinutes };
  let acquired = null;
  while (Date.now() < deadline) {
    try { acquired = acquireFileLock(stateLock, info, ttlMinutes); break; }
    catch (e) {
      if (e.code !== 'LOCK_HELD') throw e;
      sleepMs(30);
    }
  }
  if (!acquired) throw new LockHeldError(stateLock, readLock(stateLock));
  heldStateLocks.set(key, 1);
  try { return fn(); }
  finally {
    heldStateLocks.delete(key);
    releaseLock(stateLock, info.runId);
  }
}

/** 通用带 TTL/陈旧回收的本地文件锁，供 task-graph/learnings/circuit-breaker 等复用。 */
export function withFileLock(lockFile, info, fn, { ttlMinutes = 5, timeoutMs = 20000 } = {}) {
  const key = path.resolve(lockFile);
  const depth = heldStateLocks.get(key) || 0;
  if (depth > 0) {
    heldStateLocks.set(key, depth + 1);
    try { return fn(); } finally {
      const n = (heldStateLocks.get(key) || 1) - 1;
      if (n <= 0) heldStateLocks.delete(key); else heldStateLocks.set(key, n);
    }
  }
  const deadline = Date.now() + timeoutMs;
  const runId = (info && info.runId) || tokenOf('filelock');
  const recordInfo = { ...(info || {}), pid: process.pid, runId };
  let acquired = null;
  while (Date.now() < deadline) {
    try { acquired = acquireFileLock(lockFile, recordInfo, ttlMinutes); break; }
    catch (e) {
      if (e.code !== 'LOCK_HELD') throw e;
      sleepMs(30);
    }
  }
  if (!acquired) throw new LockHeldError(lockFile, readLock(lockFile));
  heldStateLocks.set(key, 1);
  try { return fn(); }
  finally {
    heldStateLocks.delete(key);
    releaseLock(lockFile, runId);
  }
}

export function stateFile(workspace) {
  return path.join(workspace, 'state.json');
}

export function readState(workspace) {
  const s = readJsonStrict(stateFile(workspace));
  if (!s || typeof s !== 'object') throw new Error('state.json is not an object');
  return s;
}

// ---- schedules 锁 / 版本校验（防止旧快照覆盖调度映射）----------------------
//
// 事故：并发会话用 20:59 的旧 state 快照覆盖了 state.schedules / submitJitter，
// 把已调整的 4 窗口调度改回旧的 5 窗口。仅靠 state.rev CAS 无法拦住
// 「同一 rev 快照被旧进程读走、随后整份写回」或「脚本直接改 schedules 字段」。
// 因此 schedules 单独带锁：
//   schedulesLock = { version, digest, updatedAt, by }
// 任何写入只要改变 schedules，必须同时把 version 递增 1 且 digest 等于新 schedules
// 的稳定摘要；否则 writeState 直接拒绝（SCHEDULES_LOCK_VIOLATION）。
// 未改 schedules 的写入必须保留有效锁，禁止版本回退或摘要不一致。
// 正常修改 schedules 请使用 updateSchedules()，不要直接改字段。
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((x) => stableStringify(x)).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

export function schedulesDigest(schedules) {
  return crypto.createHash('sha256').update(stableStringify(schedules ?? null)).digest('hex');
}

function schedulesLockError(message, code = 'SCHEDULES_LOCK_VIOLATION') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function effectiveSchedulesLock(state) {
  const raw = state && typeof state === 'object' ? state.schedulesLock : null;
  if (raw && typeof raw === 'object' && Number.isInteger(raw.version) && raw.version >= 0 && typeof raw.digest === 'string') {
    return { version: raw.version, digest: raw.digest, updatedAt: raw.updatedAt || null, by: raw.by || null };
  }
  const hasSchedules = state && Object.prototype.hasOwnProperty.call(state, 'schedules');
  return { version: 0, digest: hasSchedules ? schedulesDigest(state.schedules) : null, updatedAt: null, by: null };
}

export function readSchedulesLock(state) {
  return effectiveSchedulesLock(state);
}

export function verifySchedulesLock(state) {
  if (!state || typeof state !== 'object' || !Object.prototype.hasOwnProperty.call(state, 'schedules')) {
    return { ok: true, present: false, version: 0, reason: 'no_schedules' };
  }
  const raw = state.schedulesLock;
  if (!raw || typeof raw !== 'object' || !Number.isInteger(raw.version) || raw.version < 1 || typeof raw.digest !== 'string') {
    return { ok: false, present: !!raw, version: 0, reason: 'lock_missing' };
  }
  const digest = schedulesDigest(state.schedules);
  if (raw.digest !== digest) return { ok: false, present: true, version: raw.version, reason: 'digest_mismatch' };
  return { ok: true, present: true, version: raw.version, reason: 'ok' };
}

function assertSchedulesWrite(prev, next, { repairSchedulesLock = false } = {}) {
  const hasPrev = prev && Object.prototype.hasOwnProperty.call(prev, 'schedules');
  const hasNext = next && Object.prototype.hasOwnProperty.call(next, 'schedules');
  if (!hasPrev && !hasNext) return;
  const prevSchedules = hasPrev ? prev.schedules : null;
  const nextSchedules = hasNext ? next.schedules : null;
  const prevRaw = prev && prev.schedulesLock;
  if (!repairSchedulesLock && prevRaw && typeof prevRaw === 'object' && typeof prevRaw.digest === 'string' && hasPrev &&
      prevRaw.digest !== schedulesDigest(prevSchedules)) {
    throw schedulesLockError('state.json 现有 schedulesLock.digest 与 schedules 不一致（疑似被旧快照篡改），拒绝写入；请先核对调度并重建锁', 'SCHEDULES_LOCK_CORRUPT');
  }
  const prevLock = effectiveSchedulesLock(prev);
  const changed = stableStringify(prevSchedules) !== stableStringify(nextSchedules);
  const nextLock = next && next.schedulesLock;
  if (!changed) {
    if (!nextLock || typeof nextLock !== 'object') {
      next.schedulesLock = {
        version: prevLock.version > 0 ? prevLock.version : 1,
        digest: schedulesDigest(nextSchedules),
        updatedAt: prevLock.updatedAt || new Date().toISOString(),
        by: prevLock.by || 'state-io-migrate',
      };
      return;
    }
    if (typeof nextLock.digest !== 'string' || nextLock.digest !== schedulesDigest(nextSchedules)) {
      throw schedulesLockError('schedulesLock.digest 与当前 schedules 不一致，拒绝写入', 'SCHEDULES_LOCK_DIGEST_MISMATCH');
    }
    if (!Number.isInteger(nextLock.version) || nextLock.version < prevLock.version) {
      throw schedulesLockError(`schedulesLock.version 回退（当前 ${prevLock.version}，写入 ${nextLock.version}），拒绝旧快照覆盖`, 'SCHEDULES_LOCK_REGRESSION');
    }
    return;
  }
  const expectedVersion = prevLock.version + 1;
  if (!nextLock || typeof nextLock !== 'object') {
    throw schedulesLockError(`schedules 发生变化但未提供 schedulesLock（期望 version=${expectedVersion}）；请使用 updateSchedules() 修改调度`, 'SCHEDULES_LOCK_VIOLATION');
  }
  if (!Number.isInteger(nextLock.version) || nextLock.version !== expectedVersion) {
    throw schedulesLockError(`schedulesLock.version 必须为 ${expectedVersion}（实际 ${nextLock.version}），拒绝旧快照覆盖`, 'SCHEDULES_LOCK_VERSION_MISMATCH');
  }
  if (nextLock.digest !== schedulesDigest(nextSchedules)) {
    throw schedulesLockError('schedulesLock.digest 与新 schedules 不一致，拒绝写入', 'SCHEDULES_LOCK_DIGEST_MISMATCH');
  }
  next.schedulesLock = {
    version: expectedVersion,
    digest: schedulesDigest(nextSchedules),
    updatedAt: typeof nextLock.updatedAt === 'string' && nextLock.updatedAt ? nextLock.updatedAt : new Date().toISOString(),
    by: typeof nextLock.by === 'string' && nextLock.by ? nextLock.by : 'state-io',
  };
}

function applyStateWrite(workspace, next, { expectRev, repairSchedulesLock = false } = {}) {
  const file = stateFile(workspace);
  const prev = readJsonSafe(file, null);
  const prevRev = prev && typeof prev.rev === 'number' ? prev.rev : 0;
  if (typeof expectRev === 'number' && prevRev !== expectRev) {
    const err = new Error(`state rev mismatch: expected ${expectRev}, got ${prevRev}`);
    err.code = 'REV_MISMATCH';
    throw err;
  }
  assertSchedulesWrite(prev, next, { repairSchedulesLock });
  next.schema = SCHEMA;
  next.rev = prevRev + 1;
  next.updatedAt = next.updatedAt || new Date().toISOString();
  writeJsonAtomic(file, next);
  return next;
}

/** 公共写入口始终在统一状态锁内执行；未加锁实现为模块私有，不暴露旁路。 */
export function writeState(workspace, next, options = {}) {
  const { lockTimeoutMs } = options || {};
  return withStateLock(workspace, () => applyStateWrite(workspace, next, options), lockTimeoutMs ? { timeoutMs: lockTimeoutMs } : {});
}

/** 加锁读改写：mutator 可修改传入 state 或返回新对象；自动 rev+1。 */
export function updateState(workspace, mutator) {
  return withStateLock(workspace, () => {
    const state = readState(workspace);
    const rev = typeof state.rev === 'number' ? state.rev : 0;
    const out = mutator(state) || state;
    return applyStateWrite(workspace, out, { expectRev: rev });
  });
}

/**
 * 受控修改 schedules：必须显式经过本函数（锁 + 版本 + 摘要校验）。
 * @param {string} workspace
 * @param {(state: object) => (object|void)} mutator 修改 state.schedules
 * @param {{ expectedVersion?: number, by?: string }} [options]
 */
export function updateSchedules(workspace, mutator, options = {}) {
  return withStateLock(workspace, () => {
    const state = readState(workspace);
    const prevLock = effectiveSchedulesLock(state);
    if (options.expectedVersion !== undefined && prevLock.version !== options.expectedVersion) {
      const err = new Error(`schedulesLock.version 不匹配：期望 ${options.expectedVersion}，当前 ${prevLock.version}`);
      err.code = 'SCHEDULES_VERSION_MISMATCH';
      throw err;
    }
    const rev = typeof state.rev === 'number' ? state.rev : 0;
    const draft = structuredClone ? structuredClone(state) : JSON.parse(JSON.stringify(state));
    const out = mutator(draft) || draft;
    const nextSchedules = Object.prototype.hasOwnProperty.call(out, 'schedules') ? out.schedules : null;
    out.schedulesLock = {
      version: prevLock.version + 1,
      digest: schedulesDigest(nextSchedules),
      updatedAt: new Date().toISOString(),
      by: options.by || 'state-io',
    };
    return applyStateWrite(workspace, out, { expectRev: rev });
  });
}

export function nowIso() {
  return new Date().toISOString();
}
