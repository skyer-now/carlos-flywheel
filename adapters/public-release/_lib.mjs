// public-release 适配器公共工具：工作区/状态快照/发布计划；通用时间、日志与告警函数复用 core/runtime.mjs。
// 状态层边界：默认状态读写委托 core/state-io.mjs（写锁/rev CAS/schedules 锁）；本文件仅保留快照指纹兼容包装与发布计划辅助，新代码直接使用 core/state-io。
// 只读本机日志；所有输出仅含聚合计数、事件类型/代码与时间，不回显用户原文、goal、reason 或凭据。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { writeState as writeHubState, readState as readHubState, withStateLock, writeJsonAtomic, writeTextAtomic } from '../../core/state-io.mjs'
import {
  parseArgs, pad2, shanghaiParts, shanghaiDateOffset, isoFromShanghai, ensureDir, logPath, readJsonl, readLineAt,
  frictionSignature, ALERT_CATALOG, sentinelBlock, bumpPatchVersion, nextAutoDevTarget, releaseWindowForTarget,
  tomorrow, DEFAULT_LOG_SOURCES, updateBacklogSentinel as updateBacklogSentinelCore,
  updatePoolSentinel as updatePoolSentinelCore,
} from '../../core/runtime.mjs'

export {
  parseArgs, pad2, shanghaiParts, shanghaiDateOffset, isoFromShanghai, ensureDir, logPath, readJsonl, readLineAt,
  frictionSignature, ALERT_CATALOG, sentinelBlock, bumpPatchVersion, nextAutoDevTarget, releaseWindowForTarget,
  tomorrow, writeTextAtomic,
}

export const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))

function resolveWorkspace() {
  if (process.env.CARLOS_FLYWHEEL_WORKSPACE) return path.resolve(process.env.CARLOS_FLYWHEEL_WORKSPACE)
  const argv = process.argv.slice(2)
  const i = argv.indexOf('--workspace')
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return path.resolve(argv[i + 1])
  const eq = argv.find((a) => a.startsWith('--workspace='))
  if (eq) return path.resolve(eq.slice('--workspace='.length))
  return process.cwd()
}

export const WORKSPACE = resolveWorkspace()
export const STATE_FILE = path.join(WORKSPACE, 'state.json')
export const BACKLOG_FILE = path.join(WORKSPACE, 'backlog.md')
export const RESEARCH_DIR = path.join(WORKSPACE, 'research')
export const REPORTS_DIR = path.join(WORKSPACE, 'reports')
export const TASKS_DIR = path.join(WORKSPACE, 'tasks')
export const LOG_HOME = process.env.CARLOS_FLYWHEEL_LOG_HOME || null
export const LOG_SOURCES = DEFAULT_LOG_SOURCES

function mirrorCompatFields(state) {
  if (!state || typeof state !== 'object') return state
  const currentVersion = state.current_version ?? state.current?.version
  if (currentVersion != null) {
    state.current_version = currentVersion
    state.current = {
      ...(state.current && typeof state.current === 'object' ? state.current : {}),
      version: currentVersion,
      status: state.current?.status || (state.last_release?.verified ? 'published' : 'unknown'),
    }
  }
  const dailyTarget = state.daily_target ?? state.dailyTarget
  if (dailyTarget != null) {
    state.daily_target = dailyTarget
    state.dailyTarget = dailyTarget
  }
  if (!state.workdir) state.workdir = WORKSPACE
  if (!state.legacyWorkdir && state.legacyWorkspace) state.legacyWorkdir = state.legacyWorkspace
  state.updatedAt = new Date().toISOString()
  return state
}

const STATE_SNAPSHOT = Symbol('carlosStateSnapshot')

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function stateError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function registerStateSnapshot(state, file, raw) {
  const target = path.resolve(file)
  const meta = {
    file: target,
    rev: typeof state.rev === 'number' ? state.rev : 0,
    fingerprint: sha256Text(raw),
  }
  // 使用 Symbol 存储快照元数据：JSON.stringify / Object.keys 均不可见，不落盘。
  Object.defineProperty(state, STATE_SNAPSHOT, { value: meta, enumerable: true, configurable: true, writable: true })
  return meta
}

function readSnapshotMeta(state, file) {
  const meta = state && typeof state === 'object' ? state[STATE_SNAPSHOT] : null
  const target = path.resolve(file)
  if (!meta || meta.file !== target) {
    throw stateError('STATE_SNAPSHOT_REQUIRED', 'STATE_SNAPSHOT_REQUIRED：请先调用 readState() 读取最新 state 快照，再修改并写回；禁止未读直接覆盖 state.json')
  }
  return meta
}

function snapshotMismatch(expectedRev, actualRev, detail = '') {
  const err = stateError('STATE_REV_MISMATCH', `STATE_REV_MISMATCH：state 已被其他进程修改（期望 rev ${expectedRev}，当前 ${actualRev}${detail ? '，' + detail : ''}）。请重新 readState() 读取最新状态，重跑失败步骤，禁止用旧快照覆盖。`)
  return err
}

export function readState(file = STATE_FILE) {
  const target = path.resolve(file)
  const raw = fs.readFileSync(target, 'utf8')
  const state = JSON.parse(raw)
  if (state && typeof state === 'object') registerStateSnapshot(state, target, raw)
  return state
}

function mirrorCompatFieldsWithoutTime(state) {
  // 由 mirrorCompatFields 负责兼容字段，updatedAt 在每次写成功时刷新。
  return mirrorCompatFields(state)
}

export function writeState(state, file = STATE_FILE, options = {}) {
  if (!state || typeof state !== 'object') throw stateError('STATE_SNAPSHOT_REQUIRED', 'STATE_SNAPSHOT_REQUIRED：state 必须来自 readState() 的对象')
  const target = path.resolve(file)
  const meta = readSnapshotMeta(state, target)
  mirrorCompatFields(state)
  if (target === path.resolve(STATE_FILE)) {
    return withStateLock(WORKSPACE, () => {
      let currentRaw
      try { currentRaw = fs.readFileSync(target, 'utf8') } catch {
        throw stateError('STATE_REV_MISMATCH', 'STATE_REV_MISMATCH：state.json 已不存在或不可读，请先确认文件状态')
      }
      let current
      try { current = JSON.parse(currentRaw) } catch {
        throw stateError('STATE_REV_MISMATCH', 'STATE_REV_MISMATCH：state.json 无法解析，拒绝覆盖写')
      }
      const currentRev = typeof current.rev === 'number' ? current.rev : 0
      if (currentRev !== meta.rev || sha256Text(currentRaw) !== meta.fingerprint) {
        throw snapshotMismatch(meta.rev, currentRev, '文件指纹已变化')
      }
      const expected = options.expectRev !== undefined ? options.expectRev : meta.rev
      if (expected !== meta.rev) {
        throw snapshotMismatch(expected, currentRev)
      }
      try {
        const written = writeHubState(WORKSPACE, state, { expectRev: meta.rev })
        registerStateSnapshot(written, target, fs.readFileSync(target, 'utf8'))
        return written
      } catch (err) {
        if (err && (err.code === 'REV_MISMATCH' || err.code === 'STATE_REV_MISMATCH')) {
          throw snapshotMismatch(meta.rev, currentRev)
        }
        throw err
      }
    })
  }
  // 自定义 --state 文件：同目录短锁 + 文件指纹 CAS + 原子写（夹具/历史快照）。
  return withStateLock(path.dirname(target), () => {
    let currentRaw
    try { currentRaw = fs.readFileSync(target, 'utf8') } catch {
      throw stateError('STATE_REV_MISMATCH', 'STATE_REV_MISMATCH：目标 state 文件不存在或不可读，请重新 readState()')
    }
    let current
    try { current = JSON.parse(currentRaw) } catch {
      throw stateError('STATE_REV_MISMATCH', 'STATE_REV_MISMATCH：目标 state 文件无法解析，拒绝覆盖写')
    }
    const currentRev = typeof current.rev === 'number' ? current.rev : 0
    const expected = options.expectRev !== undefined ? options.expectRev : meta.rev
    if (expected !== meta.rev || currentRev !== meta.rev || sha256Text(currentRaw) !== meta.fingerprint) {
      throw snapshotMismatch(meta.rev, currentRev, '文件指纹已变化')
    }
    mirrorCompatFieldsWithoutTime(state)
    state.schema = 2
    state.rev = currentRev + 1
    state.updatedAt = new Date().toISOString()
    writeJsonAtomic(target, state)
    registerStateSnapshot(state, target, fs.readFileSync(target, 'utf8'))
    return state
  })
}

/** 锁内重新读取最新 state、应用变更并原子写回；用于长耗时步骤，避免旧快照覆盖。 */
export function commitState(mutator, file = STATE_FILE) {
  const target = path.resolve(file)
  if (typeof mutator !== 'function') throw stateError('STATE_MUTATOR_REQUIRED', 'commitState 需要 mutator 函数')
  if (target === path.resolve(STATE_FILE)) {
    return withStateLock(WORKSPACE, () => {
      const current = readHubState(WORKSPACE)
      const rev = typeof current.rev === 'number' ? current.rev : 0
      const out = mutator(current) || current
      if (out === current) mirrorCompatFields(out)
      const written = writeHubState(WORKSPACE, out, { expectRev: rev })
      registerStateSnapshot(written, target, fs.readFileSync(target, 'utf8'))
      return written
    })
  }
  return withStateLock(path.dirname(target), () => {
    const raw = fs.readFileSync(target, 'utf8')
    const current = JSON.parse(raw)
    const rev = typeof current.rev === 'number' ? current.rev : 0
    const out = mutator(current) || current
    mirrorCompatFields(out)
    out.schema = 2
    out.rev = rev + 1
    out.updatedAt = new Date().toISOString()
    writeJsonAtomic(target, out)
    registerStateSnapshot(out, target, fs.readFileSync(target, 'utf8'))
    return out
  })
}

export function updateBacklogSentinel(requirements) { return updateBacklogSentinelCore(WORKSPACE, requirements) }
export function updatePoolSentinel(requirements, nextVersionPlan, date) { return updatePoolSentinelCore(WORKSPACE, requirements, nextVersionPlan, date) }

// ── 今日计划表与重排器 ─────────────────────────────────────────────
// 固定唤醒（4 个 cron 不变）+ 今日计划表 + 重排器：临时调度/额外要求只改计划时段，
// 不突破硬约束（22:00 截止、每日 2 版、发版不早于原 jitter 目标、已完成/进行中不重排、
// 与外部项目提交窗口至少间隔 1 小时）。
export const PLAN_CUTOFF_MINUTES = 22 * 60
export const PLAN_BUFFER_MINUTES = 5
export const PURE_SEPARATION_MINUTES = 60
export const PLAN_KINDS = ['research', 'release', 'summary', 'temp', 'user-request', 'busy']
const PLAN_FROZEN_STATUS = new Set(['done', 'in_progress', 'cancelled', 'deferred'])

export function parsePlanIso(value, date) {
  if (!value) return null
  const s = String(value).trim()
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const [h, m] = s.split(':').map(Number)
    return isoFromShanghai(date, h * 60 + m)
  }
  const ms = Date.parse(s)
  if (Number.isNaN(ms)) return null
  return shanghaiParts(new Date(ms)).iso
}

export function readPureSubmitWindows(date, { state } = {}) {
  if (state?.pureSubmitWindows && Array.isArray(state.pureSubmitWindows[date])) {
    return state.pureSubmitWindows[date].map((v) => parsePlanIso(v, date)).filter(Boolean)
  }
  try {
    const pureWorkspace = process.env.CARLOS_FLYWHEEL_PURE_WORKSPACE
    if (!pureWorkspace) return []
    const pureStateFile = path.resolve(pureWorkspace, 'state.json')
    const pure = JSON.parse(fs.readFileSync(pureStateFile, 'utf8'))
    const jitter = pure.submitJitter
    if (!jitter || jitter.date !== date) return []
    const windows = Array.isArray(jitter.windows) ? jitter.windows : []
    return windows
      .map((w) => w.targetAt)
      .filter(Boolean)
      .map((v) => shanghaiParts(new Date(v)))
      .filter((p) => p.date === date)
      .map((p) => p.iso)
  } catch {
    return []
  }
}

export function buildTodayPlan({ date, state, now = new Date() } = {}) {
  const nowIso = shanghaiParts(now).iso
  const deadline = `${date}T22:00:00+08:00`
  const slots = []
  slots.push({
    id: 'research-0930', kind: 'research', title: '09:30 研究节点',
    startAt: `${date}T09:30:00+08:00`, endAt: `${date}T10:00:00+08:00`,
    baselineIso: `${date}T09:30:00+08:00`, estimatedMinutes: 30,
    priority: 3, movable: true, fixed: false, deadline, status: 'planned',
    movedFrom: [], reason: null, deferredTo: null, source: 'mechanism',
  })
  const jitter = state?.releaseJitter?.date === date ? state.releaseJitter.windows || {} : {}
  const windowKeys = Object.keys(jitter).sort()
  for (const key of windowKeys) {
    const w = jitter[key]
    if (!w?.targetIso) continue
    const targetIso = parsePlanIso(w.targetIso, date)
    if (!targetIso) continue
    const startMs = Date.parse(targetIso)
    slots.push({
      id: `release-${key}`, kind: 'release', windowKey: key, title: `${w.base || key} 发版窗口`,
      startAt: targetIso, endAt: shanghaiParts(new Date(startMs + 30 * 60000)).iso,
      baselineIso: targetIso, estimatedMinutes: 30,
      priority: 2, movable: true, fixed: false, deadline, status: 'planned',
      movedFrom: [], reason: null, deferredTo: null, source: 'releaseJitter',
    })
  }
  slots.push({
    id: 'summary-2200', kind: 'summary', title: '22:00 当日收尾',
    startAt: `${date}T22:00:00+08:00`, endAt: `${date}T22:30:00+08:00`,
    baselineIso: `${date}T22:00:00+08:00`, estimatedMinutes: 30,
    priority: 1, movable: false, fixed: true, deadline, status: 'planned',
    movedFrom: [], reason: null, deferredTo: null, source: 'mechanism',
  })
  return {
    date, revision: 1, createdAt: nowIso, updatedAt: nowIso,
    dailyTarget: state?.daily_target || 2,
    slots,
    events: [{ at: nowIso, type: 'init', note: '按 releaseJitter 与固定节点生成今日计划' }],
  }
}

export function rescheduleTodayPlan(plan, { now = new Date(), pureWindows = [], dailyTarget } = {}) {
  if (!plan || !plan.date) return { plan, changes: [] }
  const next = JSON.parse(JSON.stringify(plan))
  const nowIso = shanghaiParts(now).iso
  const nowMs = now.getTime()
  const date = next.date
  const cutoffMs = Date.parse(isoFromShanghai(date, PLAN_CUTOFF_MINUTES))
  const bufferMs = PLAN_BUFFER_MINUTES * 60000
  const sepMs = PURE_SEPARATION_MINUTES * 60000
  const pureMs = pureWindows.map((v) => Date.parse(parsePlanIso(v, date) || v)).filter((v) => Number.isFinite(v))
  const target = Number(dailyTarget || next.dailyTarget || 2)
  const changes = []

  // 1. 配额硬约束：超过每日发版上限的多余 release 延后（保留最早的 N 个）。
  const liveReleases = next.slots.filter((s) => s.kind === 'release' && !['deferred', 'cancelled'].includes(s.status))
  if (liveReleases.length > target) {
    const keep = new Set(liveReleases.slice().sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt)).slice(0, target).map((s) => s.id))
    for (const s of liveReleases) {
      if (keep.has(s.id)) continue
      s.status = 'deferred'; s.deferredTo = tomorrow(date); s.reason = 'quota'
      changes.push({ at: nowIso, type: 'deferred', slotId: s.id, reason: 'quota', to: s.deferredTo })
    }
  }

  // 2. 冻结已完成/进行中/已延后/取消以及 fixed 时段；它们不参与移动但占用时间。
  const occupied = []
  for (const s of next.slots) {
    if (['deferred', 'cancelled'].includes(s.status)) continue
    if (!s.startAt || !s.endAt) continue
    const st = Date.parse(s.startAt), en = Date.parse(s.endAt)
    if (!Number.isFinite(st) || !Number.isFinite(en)) continue
    s._baseline = Date.parse(s.baselineIso || s.startAt)
    if (!Number.isFinite(s._baseline)) s._baseline = st
    if (PLAN_FROZEN_STATUS.has(s.status) || s.fixed || s.movable === false) {
      occupied.push({ start: st, end: en, id: s.id })
    }
  }

  // 3. 可移动时段按优先级（数字越小越优先）与原顺序重排。
  const movable = next.slots.filter((s) => {
    if (['deferred', 'cancelled'].includes(s.status)) return false
    if (PLAN_FROZEN_STATUS.has(s.status) || s.fixed || s.movable === false) return false
    return Boolean(s.startAt && s.endAt)
  }).sort((a, b) => (a.priority || 5) - (b.priority || 5) || Date.parse(a.startAt) - Date.parse(b.startAt))

  for (const s of movable) {
    const originalStart = Date.parse(s.startAt)
    const originalEnd = Date.parse(s.endAt)
    const duration = Math.max(5 * 60000, originalEnd - originalStart)
    const baseline = s._baseline
    let earliest = Math.max(baseline, s.kind === 'release' || s.kind === 'user-request' ? nowMs : nowMs)
    // 已完成/进行中之外，计划时段不得早于 baseline 或当前时间（避免重排到过去）。
    if (s.kind === 'release' && !Number.isFinite(baseline)) earliest = nowMs
    let candidate = earliest
    let placed = false
    for (let guard = 0; guard < 200; guard++) {
      let shiftTo = candidate
      for (const o of occupied) {
        if (candidate < o.end + bufferMs && candidate + duration + bufferMs > o.start) {
          shiftTo = Math.max(shiftTo, o.end + bufferMs)
        }
      }
      if (s.kind === 'release') {
        for (const p of pureMs) {
          if (candidate < p + sepMs && candidate + duration + sepMs > p) {
            shiftTo = Math.max(shiftTo, p + sepMs)
          }
        }
      }
      if (shiftTo === candidate) { placed = true; break }
      candidate = shiftTo
    }
    if (!placed) candidate = cutoffMs + 1

    const end = candidate + duration
    const deadlineMs = s.deadline ? Date.parse(s.deadline) : NaN
    let deferReason = null
    if (s.kind === 'release' && (candidate >= cutoffMs || end > cutoffMs)) deferReason = 'cutoff'
    else if (s.kind !== 'summary' && end > cutoffMs) deferReason = 'cutoff'
    else if (Number.isFinite(deadlineMs) && end > deadlineMs) deferReason = 'deadline'
    if (deferReason) {
      s.status = 'deferred'; s.deferredTo = tomorrow(date); s.reason = deferReason
      changes.push({ at: nowIso, type: 'deferred', slotId: s.id, from: s.startAt, reason: deferReason, to: s.deferredTo })
      continue
    }

    if (candidate !== originalStart) {
      const fromIso = shanghaiParts(new Date(originalStart)).iso
      s.movedFrom = Array.isArray(s.movedFrom) ? s.movedFrom : []
      if (s.movedFrom[s.movedFrom.length - 1] !== fromIso) s.movedFrom.push(fromIso)
      s.startAt = shanghaiParts(new Date(candidate)).iso
      s.endAt = shanghaiParts(new Date(end)).iso
      s.reason = s.reason || 'rescheduled'
      changes.push({ at: nowIso, type: 'moved', slotId: s.id, from: fromIso, to: s.startAt, reason: s.reason })
    }
    occupied.push({ start: candidate, end, id: s.id })
  }

  for (const s of next.slots) delete s._baseline
  if (changes.length) {
    next.revision = (next.revision || 1) + 1
    next.updatedAt = nowIso
    next.events = [...(next.events || []), ...changes].slice(-300)
  }
  return { plan: next, changes }
}

export function addPlanSlot(plan, slot, { now = new Date(), pureWindows = [], dailyTarget } = {}) {
  const next = JSON.parse(JSON.stringify(plan))
  const nowIso = shanghaiParts(now).iso
  const date = next.date
  const id = slot.id || `${slot.kind || 'temp'}-${Date.now()}`
  if (next.slots.some((s) => s.id === id)) throw new Error(`计划时段 id 已存在：${id}`)
  const startAt = parsePlanIso(slot.startAt, date)
  if (!startAt) throw new Error('缺少有效的开始时间 startAt')
  const minutes = Math.max(5, Number(slot.estimatedMinutes || slot.minutes || 30))
  const endAt = slot.endAt ? parsePlanIso(slot.endAt, date) : shanghaiParts(new Date(Date.parse(startAt) + minutes * 60000)).iso
  const fixed = slot.fixed !== undefined ? Boolean(slot.fixed) : ['temp', 'busy', 'summary'].includes(slot.kind)
  const newSlot = {
    id, kind: slot.kind || 'temp', title: slot.title || id,
    startAt, endAt, baselineIso: startAt, estimatedMinutes: minutes,
    priority: Number(slot.priority || (fixed ? 1 : 3)), movable: slot.movable !== undefined ? Boolean(slot.movable) : !fixed,
    fixed, deadline: slot.deadline ? parsePlanIso(slot.deadline, date) : null,
    status: slot.status || 'planned', movedFrom: [], reason: null, deferredTo: null,
    source: slot.source || 'manual',
  }
  next.slots.push(newSlot)
  next.revision = (next.revision || 1) + 1
  next.updatedAt = nowIso
  next.events = [...(next.events || []), { at: nowIso, type: 'added', slotId: id, kind: newSlot.kind, startAt, endAt }].slice(-300)
  const out = rescheduleTodayPlan(next, { now, pureWindows, dailyTarget })
  return out
}
