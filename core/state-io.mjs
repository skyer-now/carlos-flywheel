#!/usr/bin/env node
/**
 * Carlos Flow 专版自动开发｜统一状态读写与文件锁（P0-0 前置）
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

export function shanghaiDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function shanghaiHHmm(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = parts.find((p) => p.type === 'hour')?.value || '00';
  const m = parts.find((p) => p.type === 'minute')?.value || '00';
  return `${h}:${m}`;
}

/** 解析时间；无偏移的 ISO 串按 Asia/Shanghai 解释。返回毫秒，失败返回 NaN。 */
export function parseTimeMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string' || !value.trim()) return NaN;
  const s = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) return Date.parse(s + '+08:00');
  return Date.parse(s);
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** 拒绝写入符号链接目标（不跟随链接），避免写到工作区之外。 */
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
  fs.renameSync(tmp, file);
}

export function writeTextAtomic(file, text) {
  ensureDir(path.dirname(file));
  assertNotSymlink(file);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  fs.writeFileSync(tmp, text, { encoding: 'utf8', flag: 'wx' });
  assertNotSymlink(file);
  fs.renameSync(tmp, file);
}

/** 递归目录清单哈希：按相对路径排序后对 `rel:sha256` 求整体 sha256。 */
export function computeDirManifest(dir, { exclude = ['.cindy-trust.json', '.cindy'] } = {}) {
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

/** 比较两个目录清单：install 允许额外存在 `.cindy-trust.json`。 */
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
    if (rel === '.cindy-trust.json') continue;
    extra.push(rel);
  }
  const ok = missing.length === 0 && changed.length === 0 && extra.length === 0;
  return { ok, missing, changed, extra };
}

/** 解析本机插件安装目录（可用 --install-dir 或 CARLOS_FLOW_INSTALL_DIR 覆盖）。 */
export function resolveInstallDir({ home = os.homedir(), env = process.env } = {}) {
  if (env.CARLOS_FLOW_INSTALL_DIR) return env.CARLOS_FLOW_INSTALL_DIR;
  const ownersRoot = path.join(home, 'AppData/Roaming/CindyGlobal/owners');
  if (!fs.existsSync(ownersRoot)) return null;
  for (const owner of fs.readdirSync(ownersRoot).sort()) {
    const candidate = path.join(ownersRoot, owner, 'cindy-brain/_ns/local/carlos-flow');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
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

/** 获取独占锁文件（wx）。仅在持有者 TTL 过期后允许接管（rename 比较交换）。 */
export function acquireFileLock(lockFile, info, ttlMinutes = 60) {
  ensureDir(path.dirname(lockFile));
  const now = Date.now();
  const record = { ...info, startedAt: info.startedAt || new Date(now).toISOString(), heartbeatAt: new Date(now).toISOString(), expiresAt: new Date(now + ttlMinutes * 60000).toISOString(), ttlMinutes };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      assertNotSymlink(lockFile);
      const fd = fs.openSync(lockFile, 'wx');
      fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n', 'utf8');
      fs.closeSync(fd);
      return record;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let holder = readJsonSafe(lockFile, null);
      // 刚以 wx 创建、正文尚未写完整的锁文件会短暂为空/半截；先短暂等待，不能误判为陈旧锁接管。
      if (!holder) {
        for (let wait = 0; wait < 3 && !holder; wait++) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
          holder = readJsonSafe(lockFile, null);
        }
        if (!holder) {
          let stat = null;
          try { stat = fs.statSync(lockFile); } catch { /* 锁已消失 */ }
          if (stat && Date.now() - stat.mtimeMs < 1000) throw new LockHeldError(lockFile, null);
        }
      }
      const exp = holder && holder.expiresAt ? Date.parse(holder.expiresAt) : 0;
      if (!holder || !Number.isFinite(exp) || exp <= now) {
        // 陈旧锁：改名后重试 wx（比较交换）
        const stale = `${lockFile}.stale-${now}-${crypto.randomBytes(2).toString('hex')}`;
        try { fs.renameSync(lockFile, stale); } catch {}
        try { fs.unlinkSync(stale); } catch {}
        continue;
      }
      throw new LockHeldError(lockFile, holder);
    }
  }
  throw new LockHeldError(lockFile, readJsonSafe(lockFile, null));
}

export function readLock(lockFile) {
  return readJsonSafe(lockFile, null);
}

export function refreshLock(lockFile, runId, extendMinutes = 0) {
  const holder = readJsonSafe(lockFile, null);
  if (!holder) return null;
  if (runId && holder.runId !== runId) return null;
  const now = Date.now();
  const ttl = Math.max(holder.ttlMinutes || 60, 1);
  holder.heartbeatAt = new Date(now).toISOString();
  holder.expiresAt = new Date(now + (extendMinutes > 0 ? extendMinutes : ttl) * 60000).toISOString();
  writeJsonAtomic(lockFile, holder);
  return holder;
}

export function releaseLock(lockFile, runId) {
  const holder = readJsonSafe(lockFile, null);
  if (!holder) return true;
  if (runId && holder.runId !== runId) return false;
  try { fs.unlinkSync(lockFile); } catch {}
  return true;
}

/** 进程内/跨进程短锁：用于 state.json 读改写（不与运行锁混淆）。 */
export function withStateLock(workspace, fn, { ttlMinutes = 2, timeoutMs = 15000 } = {}) {
  const { stateLock } = lockPaths(workspace);
  const deadline = Date.now() + timeoutMs;
  const info = { kind: 'state-io', pid: process.pid, runId: `state-${process.pid}-${Date.now()}`, ttlMinutes };
  let acquired = null;
  while (Date.now() < deadline) {
    try { acquired = acquireFileLock(stateLock, info, ttlMinutes); break; }
    catch (e) {
      if (e.code !== 'LOCK_HELD') throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  if (!acquired) throw new LockHeldError(stateLock, readLock(stateLock));
  try { return fn(); }
  finally { releaseLock(stateLock, info.runId); }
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

function assertSchedulesWrite(prev, next) {
  const hasPrev = prev && Object.prototype.hasOwnProperty.call(prev, 'schedules');
  const hasNext = next && Object.prototype.hasOwnProperty.call(next, 'schedules');
  if (!hasPrev && !hasNext) return;
  const prevSchedules = hasPrev ? prev.schedules : null;
  const nextSchedules = hasNext ? next.schedules : null;
  const prevRaw = prev && prev.schedulesLock;
  if (prevRaw && typeof prevRaw === 'object' && typeof prevRaw.digest === 'string' && hasPrev &&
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

export function writeState(workspace, next, { expectRev } = {}) {
  const file = stateFile(workspace);
  const prev = readJsonSafe(file, null);
  const prevRev = prev && typeof prev.rev === 'number' ? prev.rev : 0;
  if (typeof expectRev === 'number' && prevRev !== expectRev) {
    const err = new Error(`state rev mismatch: expected ${expectRev}, got ${prevRev}`);
    err.code = 'REV_MISMATCH';
    throw err;
  }
  assertSchedulesWrite(prev, next);
  next.schema = SCHEMA;
  next.rev = prevRev + 1;
  next.updatedAt = next.updatedAt || new Date().toISOString();
  writeJsonAtomic(file, next);
  return next;
}

/** 加锁读改写：mutator 可修改传入 state 或返回新对象；自动 rev+1。 */
export function updateState(workspace, mutator) {
  return withStateLock(workspace, () => {
    const state = readState(workspace);
    const rev = typeof state.rev === 'number' ? state.rev : 0;
    const out = mutator(state) || state;
    return writeState(workspace, out, { expectRev: rev });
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
    return writeState(workspace, out, { expectRev: rev });
  });
}

export function nowIso() {
  return new Date().toISOString();
}
