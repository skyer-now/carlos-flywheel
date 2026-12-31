// 公版自动开发工作区公共工具：路径、上海时区、状态读写、日志解析与摩擦签名分类。
// 只读本机日志；所有输出仅含聚合计数、事件类型/代码与时间，不回显用户原文、goal、reason 或凭据。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { writeState as writeHubState, readState as readHubState, withStateLock, writeJsonAtomic, writeTextAtomic } from '../../core/state-io.mjs'

export { writeTextAtomic }

export const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))

function resolveWorkspace() {
  if (process.env.CARLOS_FLYWHEEL_WORKSPACE) return path.resolve(process.env.CARLOS_FLYWHEEL_WORKSPACE)
  const argv = process.argv.slice(2)
  const i = argv.indexOf('--workspace')
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return path.resolve(argv[i + 1])
  const eq = argv.find((a) => a.startsWith('--workspace='))
  if (eq) return path.resolve(eq.slice('--workspace='.length))
  return path.resolve(SCRIPTS_DIR, '..')
}

export const WORKSPACE = resolveWorkspace()
export const STATE_FILE = path.join(WORKSPACE, 'state.json')
export const BACKLOG_FILE = path.join(WORKSPACE, 'backlog.md')
export const RESEARCH_DIR = path.join(WORKSPACE, 'research')
export const REPORTS_DIR = path.join(WORKSPACE, 'reports')
export const TASKS_DIR = path.join(WORKSPACE, 'tasks')
export const LOG_HOME = process.env.CARLOS_FLOW_HOME || path.join(os.homedir(), '.carlos-flow')

export const LOG_SOURCES = [
  { name: 'gate-audit', rel: 'gate-audit' },
  { name: 'judge', rel: 'judge/events' },
  { name: 'gate-usage', rel: 'gate-usage' },
]

export const SENTINEL_START = '<!-- SENTINEL-AUTO-QUEUE:START -->'
export const SENTINEL_END = '<!-- SENTINEL-AUTO-QUEUE:END -->'
export const P1_POOL_START = '<!-- SENTINEL-P1-POOL:START -->'
export const P1_POOL_END = '<!-- SENTINEL-P1-POOL:END -->'

export function pad2(n) { return String(n).padStart(2, '0') }

// Asia/Shanghai = UTC+8，无夏令时。
export function shanghaiParts(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input)
  const t = new Date(d.getTime() + 8 * 3600 * 1000)
  const date = `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`
  const time = `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`
  const iso = `${date}T${time}:${pad2(t.getUTCSeconds())}+08:00`
  const minutes = t.getUTCHours() * 60 + t.getUTCMinutes()
  return { date, time, iso, minutes }
}

export function shanghaiDateOffset(baseDate, days) {
  const [y, m, d] = baseDate.split('-').map(Number)
  const ms = Date.UTC(y, m - 1, d) + days * 86400000
  const t = new Date(ms)
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`
}

export function isoFromShanghai(date, minutes) {
  const hh = pad2(Math.floor(minutes / 60)), mm = pad2(minutes % 60)
  return `${date}T${hh}:${mm}:00+08:00`
}

export function parseArgs(argv = process.argv.slice(2)) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') args.dryRun = true
    else if (a === '--record') args.record = true
    else if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) args[key] = true
      else { args[key] = next; i++ }
    } else args._.push(a)
  }
  return args
}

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

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

export function logPath(home, sourceRel, date) {
  return path.join(home, sourceRel, `${date}.jsonl`)
}

export function readJsonl(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return { exists: false, lines: [], total: 0, valid: 0, corrupt: [] } }
  const raw = text.split(/\r?\n/)
  if (raw.length && raw[raw.length - 1] === '') raw.pop()
  const lines = []
  const corrupt = []
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i]
    if (!line.trim()) { lines.push({ line: i + 1, obj: null, empty: true }); continue }
    try {
      const obj = JSON.parse(line)
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) lines.push({ line: i + 1, obj })
      else { corrupt.push({ line: i + 1 }); lines.push({ line: i + 1, obj: null, corrupt: true }) }
    } catch {
      corrupt.push({ line: i + 1 }); lines.push({ line: i + 1, obj: null, corrupt: true })
    }
  }
  const valid = lines.filter(l => l.obj).length
  return { exists: true, lines, total: lines.length, valid, corrupt }
}

export function readLineAt(file, lineNo) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    const raw = text.split(/\r?\n/)
    if (lineNo < 1 || lineNo > raw.length) return { exists: false }
    return { exists: true, text: raw[lineNo - 1] }
  } catch { return { exists: false } }
}

// 摩擦签名：仅由固定枚举构成，不含用户文本。
export function frictionSignature(obj) {
  if (!obj || typeof obj !== 'object') return null
  if (obj.type === 'decision') {
    if (obj.kind === 'blocked') return 'decision:blocked'
    if (obj.kind === 'card_cancelled') return 'decision:card_cancelled'
    if (obj.kind === 'verdict_denied') return 'decision:verdict_denied'
    if (obj.kind === 'advisory_submit' && obj.verdict === 'FAIL') return 'decision:advisory_submit:FAIL'
    if (obj.kind === 'audit_axis_submitted' && obj.verdict === 'FAIL') return 'decision:audit_axis_submitted:FAIL'
    return null
  }
  if (obj.type === 'run') {
    if (obj.kind === 'falsify_denied') return 'run:falsify_denied'
    if (obj.kind === 'falsify' && typeof obj.verdict === 'string' && obj.verdict !== 'meaningful') return `run:falsify:${obj.verdict}`
    if (obj.kind === 'verify_result' && (obj.ok === false || (typeof obj.exitCode === 'number' && obj.exitCode !== 0))) return 'run:verify_result:FAIL'
    return null
  }
  return null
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
}

export function sentinelBlock(requirements) {
  const items = (requirements || []).filter(r => r.status !== 'done')
  if (!items.length) return `${SENTINEL_START}\n（暂无哨兵自动入队项）\n${SENTINEL_END}`
  const rows = items
    .slice()
    .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || (b.occurrences || 0) - (a.occurrences || 0))
    .map(r => `- [ ] **${r.severity} · ${r.code}**：${r.title}（key: \`${r.key}\`，出现 ${r.occurrences || 1} 次，状态 ${r.status}${r.taskFile ? `，任务卡 \`${r.taskFile}\`` : ''}）`)
  return `${SENTINEL_START}\n${rows.join('\n')}\n${SENTINEL_END}`
}

export function updateBacklogSentinel(requirements) {
  return withStateLock(WORKSPACE, () => {
    let text = ''
    try { text = fs.readFileSync(BACKLOG_FILE, 'utf8') } catch { text = '# Carlos Flow 互联网公版需求候选与技术积压池 (Backlog)\n' }
    const block = sentinelBlock(requirements)
    const start = text.indexOf(SENTINEL_START)
    if (start >= 0) {
      const end = text.indexOf(SENTINEL_END, start)
      if (end >= 0) {
        const updated = text.slice(0, start) + block + text.slice(end + SENTINEL_END.length)
        writeTextAtomic(BACKLOG_FILE, updated)
        return
      }
    }
    const sep = text.endsWith('\n') ? '\n' : '\n\n'
    writeTextAtomic(BACKLOG_FILE, text + sep + '## 哨兵自动入队\n\n' + block + '\n')
  })
}

export function bumpPatchVersion(version) {
  const m = String(version || '0.0.0').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return null
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`
}

// 下一版自动开发目标：暂停或已有待发布版本时从下一自然日 09:30 开始；否则取当天最近一个开发节点。
export function nextAutoDevTarget(state, now = new Date()) {
  const parts = shanghaiParts(now)
  const date = parts.date
  const paused = Boolean(state?.pause?.active)
  const preparedReady = state?.prepared?.status === 'ready' && Boolean(state.prepared.version)
  if (paused || preparedReady) {
    return { date: tomorrow(date), node: '0930', reason: paused ? 'pause_active' : 'prepared_ready' }
  }
  const nodes = [
    { node: '0930', minutes: 9 * 60 + 30 },
    { node: '1100', minutes: 11 * 60 },
    { node: '1700', minutes: 17 * 60 },
  ]
  for (const n of nodes) {
    if (parts.minutes < n.minutes) return { date, node: n.node, reason: 'next_node' }
  }
  return { date: tomorrow(date), node: '0930', reason: 'day_rollover' }
}

export function releaseWindowForTarget(target) {
  if (!target) return null
  if (target.node === '0930') return { date: target.date, windowKey: '1100' }
  if (target.node === '1100') return { date: target.date, windowKey: '1700' }
  return { date: tomorrow(target.date), windowKey: '1100' }
}

export function updatePoolSentinel(requirements, nextVersionPlan, date) {
  return withStateLock(WORKSPACE, () => {
    ensureDir(RESEARCH_DIR)
    const file = path.join(RESEARCH_DIR, `${date}-pool.md`)
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { text = `# ${date} 候选池\n` }
    const items = (requirements || []).filter(r => r.severity === 'P1' && r.status !== 'done')
    const plan = nextVersionPlan || {}
    const lines = [P1_POOL_START, `## 哨兵 P1 自动候选（下一版 ${plan.version || '待定'}）`]
    if (!items.length) {
      lines.push('（暂无待处理 P1 候选）')
    } else {
      const target = `${plan.targetDate || date} ${plan.targetNode || '0930'}`
      const win = plan.releaseWindow ? `${plan.releaseWindow.date} ${plan.releaseWindow.windowKey}` : '待定'
      lines.push(`- 目标开发节点：${target}；目标发版窗口：${win}`)
      for (const r of items) {
        lines.push(`- [ ] **P1 · ${r.code}**：${r.title}（id: \`${r.id}\`，出现 ${r.occurrences || 1} 次，mustFixNext=${r.mustFixNext === true}${r.taskFile ? `，任务卡 \`${r.taskFile}\`` : ''}）`)
      }
    }
    lines.push(P1_POOL_END)
    const block = lines.join('\n')
    const start = text.indexOf(P1_POOL_START)
    if (start >= 0) {
      const end = text.indexOf(P1_POOL_END, start)
      if (end >= 0) {
        writeTextAtomic(file, text.slice(0, start) + block + text.slice(end + P1_POOL_END.length))
        return file
      }
    }
    const sep = text.endsWith('\n') ? '\n' : '\n\n'
    writeTextAtomic(file, text + sep + '## 哨兵 P1 自动候选\n\n' + block + '\n')
    return file
  })
}

export function tomorrow(date) {
  return shanghaiDateOffset(date, 1)
}

// ── 今日计划表与重排器 ─────────────────────────────────────────────
// 固定唤醒（4 个 cron 不变）+ 今日计划表 + 重排器：临时调度/额外要求只改计划时段，
// 不突破硬约束（22:00 截止、每日 2 版、发版不早于原 jitter 目标、已完成/进行中不重排、
// 与专版提交窗口至少间隔 1 小时）。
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
    const pureWorkspace = process.env.CARLOS_PURE_WORKSPACE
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
