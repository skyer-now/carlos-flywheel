// 窗口前实时日志哨兵：只读当天新增日志行，发现 P0/P1 告警自动入队（不阻断当前发版）。
// 隐私：只输出聚合计数、事件类型/代码与时间；不输出 goal、findings、evidence、reason、用户原文或凭据。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  parseArgs, shanghaiParts, shanghaiDateOffset, logPath, readJsonl,
  frictionSignature, ALERT_CATALOG, ensureDir, updateBacklogSentinel,
  bumpPatchVersion, nextAutoDevTarget, releaseWindowForTarget, updatePoolSentinel,
  resolveLogConfig, resolveWorkspace, sourceRel, writeTextAtomic,
} from './runtime.mjs'
import { readState, writeState } from './state-io.mjs'
import { isTestNoiseEvent } from './log-noise.mjs'

const args = parseArgs()
const workspace = resolveWorkspace(args, process.env)
const now = args.now ? new Date(args.now) : new Date()
const today = args.date || shanghaiParts(now).date
const node = typeof args.node === 'string' ? args.node : 'manual'
const dryRun = Boolean(args.dryRun)
const logConfig = resolveLogConfig({ args })
if (!logConfig) {
  process.stdout.write(JSON.stringify({
    ok: true, dryRun, date: today, node, runAt: shanghaiParts(now).iso, status: 'skipped', skipped: true,
    reason: 'log_source_not_configured', newLines: 0, alertCount: 0, p0Count: 0, p1Count: 0,
    alerts: [], reportFile: null, silent: true, requirements: { next: 0, history: 0 }, nextVersionPlan: null,
  }, null, 2) + '\n')
  process.exit(0)
}
const home = logConfig.home
const state = readState(workspace)
state.sentinel = state.sentinel || {}
const sentinel = state.sentinel
sentinel.cursors = sentinel.cursors || {}
sentinel.cooldowns = sentinel.cooldowns || {}
state.requirements = state.requirements || { next: [], history: [] }
state.requirements.next = state.requirements.next || []
state.requirements.history = state.requirements.history || []

// 已 done 的条目移入 history
const stillNext = []
for (const r of state.requirements.next) {
  if (r.status === 'done') {
    state.requirements.history.push({ ...r, archivedAt: shanghaiParts(now).iso })
  } else stillNext.push(r)
}
state.requirements.next = stillNext
state.requirements.history = state.requirements.history.slice(-100)

const rawAlerts = []
let newLines = 0
const COOLDOWN_MS = 60 * 60 * 1000

function cooled(key) {
  const last = sentinel.cooldowns[key] ? Date.parse(sentinel.cooldowns[key]) : NaN
  return Number.isFinite(last) && now.getTime() - last < COOLDOWN_MS
}

function addAlert(code, key, extra = {}) {
  const cat = ALERT_CATALOG[code]
  if (!cat) return
  if (cooled(key)) return
  rawAlerts.push({ code, key, ...cat, ...extra })
}

// —— gate-audit：损坏行、审计链断裂、负对照恢复失败、重复摩擦 ——
const gateRel = sourceRel(logConfig, 'gate-audit')
const auditRel = gateRel ? `${gateRel}/${today}.jsonl` : null
const audit = gateRel ? readJsonl(logPath(home, gateRel, today)) : { exists: false, lines: [], total: 0, valid: 0, corrupt: [] }
const auditCursorKey = `gate-audit:${today}`
let cursor = sentinel.cursors[auditCursorKey] || { lines: 0, lastHash: null }
if (audit.exists && audit.total < cursor.lines) cursor = { lines: 0, lastHash: null }
const startLine = cursor.lines || 0

// 跨天链锚点：增量续扫用游标中的 lastHash；从头扫描时用前一日最后一条可解析记录的 hash。
let anchorHash = cursor.lines > 0 ? (cursor.lastHash || null) : null
if (cursor.lines === 0 && audit.exists) {
  const prevRel = sourceRel(logConfig, 'gate-audit')
  const prev = prevRel ? readJsonl(logPath(home, prevRel, shanghaiDateOffset(today, -1))) : { exists: false, lines: [] }
  if (prev.exists) {
    for (let i = prev.lines.length - 1; i >= 0; i--) {
      const o = prev.lines[i].obj
      if (o && typeof o.hash === 'string') { anchorHash = o.hash; break }
    }
  }
}

const frictionEvents = []
if (audit.exists) {
  for (let idx = 0; idx < audit.lines.length; idx++) {
    const l = audit.lines[idx]
    const lineNo = idx + 1
    if (l.obj && !isTestNoiseEvent(l.obj)) {
      const sig = frictionSignature(l.obj)
      if (sig) {
        const ts = Date.parse(l.obj.ts)
        if (Number.isFinite(ts)) frictionEvents.push({ sig, ts, line: lineNo, kind: l.obj.kind || l.obj.type })
      }
    }
    if (idx < startLine) continue
    newLines++
    if (l.corrupt) {
      addAlert('AUDIT_JSON_CORRUPT', `AUDIT_JSON_CORRUPT:${today}:${lineNo}`, {
        evidence: { code: 'AUDIT_JSON_CORRUPT', signature: 'corrupt_json', count: 1, eventTs: null, date: today, logRefs: [{ file: auditRel, line: lineNo, kind: 'corrupt', eventTs: null }] },
      })
      continue
    }
    if (!l.obj) continue
    const obj = l.obj
    if (isTestNoiseEvent(obj)) {
      if (typeof obj.hash === 'string') anchorHash = obj.hash
      continue
    }
    if (anchorHash !== null && typeof obj.prevHash === 'string' && obj.prevHash !== anchorHash) {
      addAlert('AUDIT_CHAIN_BREAK', `AUDIT_CHAIN_BREAK:${today}:${lineNo}`, {
        evidence: { code: 'AUDIT_CHAIN_BREAK', signature: 'hash_chain', count: 1, eventTs: obj.ts || null, date: today, logRefs: [{ file: auditRel, line: lineNo, kind: obj.kind || obj.type || 'audit', eventTs: obj.ts || null }] },
      })
    }
    if (typeof obj.hash === 'string') anchorHash = obj.hash
    if (obj.type === 'run' && obj.kind === 'falsify' && (obj.restore_ok === false || (Array.isArray(obj.restore_mismatched) && obj.restore_mismatched.length > 0))) {
      addAlert('RESTORE_FAILED', `RESTORE_FAILED:${today}:${lineNo}`, {
        evidence: { code: 'RESTORE_FAILED', signature: 'falsify_restore', count: 1, eventTs: obj.ts || null, date: today, logRefs: [{ file: auditRel, line: lineNo, kind: 'falsify', eventTs: obj.ts || null }] },
      })
    }
  }
  // 重复摩擦：同签名在任意 30 分钟窗口内 ≥3 次，且窗口最后一条属于本次新增行
  const bySig = new Map()
  for (const e of frictionEvents) {
    if (!bySig.has(e.sig)) bySig.set(e.sig, [])
    bySig.get(e.sig).push(e)
  }
  for (const [sig, evts] of bySig) {
    evts.sort((a, b) => a.ts - b.ts)
    let i = 0
    while (i < evts.length) {
      let j = i
      while (j < evts.length && evts[j].ts - evts[i].ts <= 30 * 60 * 1000) j++
      const windowEvents = evts.slice(i, j)
      if (windowEvents.length >= 3 && windowEvents.some(e => e.line > startLine)) {
        const refs = windowEvents.slice(-30).map(e => ({ file: auditRel, line: e.line, kind: e.kind, eventTs: new Date(e.ts).toISOString() }))
        addAlert('REPEATED_FRICTION', `REPEATED_FRICTION:${sig}`, {
          title: `30 分钟内摩擦签名 ${sig} 重复 ${windowEvents.length} 次`,
          evidence: { code: 'REPEATED_FRICTION', signature: sig, count: windowEvents.length, eventTs: new Date(windowEvents[windowEvents.length - 1].ts).toISOString(), date: today, logRefs: refs },
        })
        break
      }
      i++
    }
  }
  cursor = { lines: audit.total, lastHash: anchorHash }
} else {
  cursor = { lines: 0, lastHash: null }
}
if (!dryRun) sentinel.cursors[auditCursorKey] = cursor

// —— judge/events 与 gate-usage：损坏 JSON 行（P1）——
for (const src of [{ name: 'judge' }, { name: 'gate-usage' }]) {
  const configuredRel = sourceRel(logConfig, src.name)
  if (!configuredRel) continue
  const rel = `${configuredRel}/${today}.jsonl`
  const file = logPath(home, configuredRel, today)
  const parsed = readJsonl(file)
  const ck = `${src.name}:${today}`
  let c = sentinel.cursors[ck] || { lines: 0 }
  if (parsed.exists && parsed.total < c.lines) c = { lines: 0 }
  const from = c.lines || 0
  if (parsed.exists) {
    for (let idx = from; idx < parsed.lines.length; idx++) {
      newLines++
      const l = parsed.lines[idx]
      if (l.corrupt) {
        addAlert('LOG_JSON_CORRUPT', `LOG_JSON_CORRUPT:${src.name}:${today}:${idx + 1}`, {
          title: `${src.name} 日志出现损坏 JSON 行`,
          evidence: { code: 'LOG_JSON_CORRUPT', signature: `${src.name}:corrupt_json`, count: 1, eventTs: null, date: today, logRefs: [{ file: rel, line: idx + 1, kind: 'corrupt', eventTs: null }] },
        })
      }
    }
    if (!dryRun) sentinel.cursors[ck] = { lines: parsed.total }
  } else if (!dryRun) sentinel.cursors[ck] = { lines: 0 }
}

// —— 入队（按 key 去重合并）——
const nowIso = shanghaiParts(now).iso
const queuedSummary = []
for (const a of rawAlerts) {
  let req = state.requirements.next.find(r => r.key === a.key && r.status !== 'done')
  if (req) {
    req.occurrences = (req.occurrences || 1) + 1
    req.updatedAt = nowIso
    req.lastSeenAt = nowIso
    req.evidence = { ...req.evidence, ...a.evidence, count: Math.max(req.evidence?.count || 0, a.evidence.count), logRefs: [...(req.evidence?.logRefs || []), ...a.evidence.logRefs].slice(-30) }
    queuedSummary.push({ key: req.key, severity: req.severity, code: a.code, occurrences: req.occurrences, updated: true })
  } else {
    const id = 'req-' + crypto.createHash('sha1').update(a.key).digest('hex').slice(0, 8)
    req = {
      id, key: a.key, code: a.code, source: 'sentinel', severity: a.severity, rank: a.rank, title: a.title, direction: a.direction,
      mustFixNext: Boolean(a.mustFixNext), target: a.target, suggestedL: a.suggestedL, status: 'queued',
      occurrences: 1, addedAt: nowIso, updatedAt: nowIso, lastSeenAt: nowIso,
      evidence: { ...a.evidence, reportFile: null },
      resolvedBy: null,
    }
    state.requirements.next.push(req)
    queuedSummary.push({ key: req.key, severity: req.severity, code: a.code, occurrences: 1, updated: false })
  }
  sentinel.cooldowns[a.key] = nowIso
}

// 清理 24 小时前的冷却记录
for (const [k, v] of Object.entries(sentinel.cooldowns)) {
  if (!Number.isFinite(Date.parse(v)) || now.getTime() - Date.parse(v) > 24 * 3600 * 1000) delete sentinel.cooldowns[k]
}

// —— P1 自动进入下一版候选池与发版计划（到点即开发）——
const p1Requirements = state.requirements.next.filter(r => r.severity === 'P1' && r.status !== 'done')
let nextVersionPlan = state.nextVersionPlan || null
if (p1Requirements.length || nextVersionPlan) {
  let nextVersion
  if (state.prepared?.status === 'ready' && state.prepared.version) nextVersion = bumpPatchVersion(state.prepared.version)
  else if (state.prepared?.status === 'paused' && state.prepared.version) nextVersion = state.prepared.version
  else nextVersion = bumpPatchVersion(state.current_version || '0.0.0')
  const target = nextAutoDevTarget(state, now)
  const releaseWindow = releaseWindowForTarget(target)
  const prev = new Map((nextVersionPlan?.candidates || []).map(c => [c.requirementId, c]))
  const candidates = p1Requirements.map(req => {
    const old = prev.get(req.id)
    req.mustFixNext = true
    req.target = 'next-version-candidate'
    req.nextVersion = nextVersion
    req.nextVersionTarget = { date: target.date, node: target.node }
    req.releaseWindow = releaseWindow
    return {
      requirementId: req.id, key: req.key, code: req.code, severity: req.severity,
      title: req.title, direction: req.direction, taskFile: req.taskFile || null,
      source: 'sentinel-p1', addedAt: old?.addedAt || nowIso,
      targetNode: target.node, targetDate: target.date, releaseWindow,
      status: 'queued', updatedAt: nowIso,
    }
  })
  nextVersionPlan = {
    version: nextVersion,
    targetNode: target.node,
    targetDate: target.date,
    targetReason: target.reason,
    releaseWindow,
    candidates,
    createdAt: nextVersionPlan?.createdAt || nowIso,
    updatedAt: nowIso,
  }
  state.nextVersionPlan = nextVersionPlan
}

let reportFile = null
let reportContent = null
if (rawAlerts.length && !dryRun) {
  const reportsDir = path.join(workspace, 'reports')
  ensureDir(reportsDir)
  const stamp = shanghaiParts(now).time.replace(':', '')
  reportFile = path.join(reportsDir, `sentinel-${today}-${stamp}.md`)
  const rows = queuedSummary.map(q => `- **${q.severity} · ${q.code}**（key: \`${q.key}\`，出现 ${q.occurrences} 次${q.updated ? '，更新已有条目' : '，新入队'}）`)
  const refs = rawAlerts.flatMap(a => a.evidence.logRefs.map(r => `| ${a.code} | ${r.file} | ${r.line} | ${r.kind} | ${r.eventTs || '—'} |`))
  const content = [
    `# ${today} 窗口前哨兵告警报告`,
    '',
    `- 运行时间：${nowIso}`,
    `- 扫描新增行：${newLines}`,
    `- 告警数：${rawAlerts.length}`,
    `- 非阻断：当前已准备的版本仍按原规则提交；本报告不含用户原文、goal、reason 或凭据。`,
    '',
    '## 告警与自动入队',
    ...rows,
    '',
    '## 脱敏日志定位（file/line/kind/eventTs）',
    '',
    '| 代码 | 文件 | 行 | 类型 | 事件时间 |',
    '|---|---|---:|---|---|',
    ...refs,
    '',
  ].join('\n')
  reportContent = content
  for (const q of queuedSummary) {
    const r = state.requirements.next.find(x => x.key === q.key)
    if (r) r.evidence.reportFile = `reports/${path.basename(reportFile)}`
  }
}

const output = {
  ok: true,
  dryRun,
  date: today,
  node,
  runAt: nowIso,
  newLines,
  alertCount: rawAlerts.length,
  p0Count: rawAlerts.filter(a => a.severity === 'P0').length,
  p1Count: rawAlerts.filter(a => a.severity === 'P1').length,
  alerts: queuedSummary,
  reportFile: reportFile ? `reports/${path.basename(reportFile)}` : null,
  silent: rawAlerts.length === 0,
  requirements: { next: state.requirements.next.length, history: state.requirements.history.length },
  nextVersionPlan: nextVersionPlan ? {
    version: nextVersionPlan.version,
    targetDate: nextVersionPlan.targetDate,
    targetNode: nextVersionPlan.targetNode,
    releaseWindow: nextVersionPlan.releaseWindow,
    candidates: nextVersionPlan.candidates.length,
  } : null,
}

if (!dryRun) {
  sentinel.lastRun = nowIso
  sentinel.lastAlerts = queuedSummary
  sentinel.lastReport = output.reportFile
  sentinel.nodeRuns = sentinel.nodeRuns || {}
  sentinel.nodeRuns[today] = sentinel.nodeRuns[today] || {}
  sentinel.nodeRuns[today][node] = {
    at: nowIso, node, newLines, alertCount: rawAlerts.length,
    p0Count: output.p0Count, p1Count: output.p1Count, reportFile: output.reportFile,
  }
  state.daily = state.daily || {}
  state.daily[today] = state.daily[today] || { researchDone: false, releases: [], notes: '' }
  state.daily[today].sentinelRuns = state.daily[today].sentinelRuns || []
  state.daily[today].sentinelRuns.push({ at: nowIso, node, newLines, alertCount: rawAlerts.length, p0Count: output.p0Count, p1Count: output.p1Count, reportFile: output.reportFile })
  try {
    // 先提交状态（带 CAS）；成功后再写报告与 backlog/P1 池，避免半套副作用。
    writeState(workspace, state, { expectRev: typeof state.rev === 'number' ? state.rev : undefined })
  } catch (err) {
    process.stdout.write(JSON.stringify({ ok: false, code: err.code || 'STATE_WRITE_FAILED', message: err.message }, null, 2) + '\n')
    process.exit(1)
  }
  if (reportFile && reportContent !== null) writeTextAtomic(reportFile, reportContent)
  updateBacklogSentinel(workspace, state.requirements.next)
  updatePoolSentinel(workspace, state.requirements.next, nextVersionPlan, today)
}

process.stdout.write(JSON.stringify(output, null, 2) + '\n')
