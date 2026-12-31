// 每日日志复盘（每天最多一次）：只读昨天本机三类日志，输出聚合计数与候选提示。
// 只有前一天确实有项目日志记录才复盘；未配置日志源或三类日志均无有效记录则 skipped，不编造日志证据。
// 隐私：不输出用户原文、goal、findings、evidence、reason、命令输出或凭据。
import fs from 'node:fs'
import path from 'node:path'
import {
  parseArgs, shanghaiParts, shanghaiDateOffset, logPath, readJsonl, frictionSignature,
  resolveLogConfig, resolveWorkspace, sourceRel, writeTextAtomic,
} from './runtime.mjs'
import { updateState } from './state-io.mjs'
import { isTestNoiseEvent } from './log-noise.mjs'

const args = parseArgs()
const workspace = resolveWorkspace(args, process.env)
const now = args.now ? new Date(args.now) : new Date()
const today = shanghaiParts(now).date
const targetDate = args.date || shanghaiDateOffset(today, -1)
const logConfig = resolveLogConfig({ args })
const emptyCounts = {
  gateAudit: { total: 0, valid: 0, corrupt: 0, byType: {}, friction: {} },
  judgeEvents: { total: 0, valid: 0, corrupt: 0, byType: {} },
  gateUsage: { total: 0, valid: 0, corrupt: 0, byType: {} },
  auditChainBreaks: 0,
}
if (!logConfig) {
  process.stdout.write(JSON.stringify({
    ok: true, dryRun: Boolean(args.dryRun), today, targetDate, status: 'skipped', skipped: true,
    reason: 'log_source_not_configured', counts: emptyCounts, candidateHints: [],
    autoFile: `research/${today}-logs-auto.md`,
  }, null, 2) + '\n')
  process.exit(0)
}
const home = logConfig.home
const counts = {
  gateAudit: { total: 0, valid: 0, corrupt: 0, byType: {}, friction: {} },
  judgeEvents: { total: 0, valid: 0, corrupt: 0, byType: {} },
  gateUsage: { total: 0, valid: 0, corrupt: 0, byType: {} },
  auditChainBreaks: 0,
}
const frictionEvents = []

function scan(sourceName, rel, onObj) {
  const file = logPath(home, rel, targetDate)
  const parsed = readJsonl(file)
  if (!parsed.exists) return { file, parsed: null }
  let noise = 0
  for (const l of parsed.lines) {
    if (l.obj && isTestNoiseEvent(l.obj)) { noise++; continue }
    if (l.obj) onObj(l.obj)
  }
  return { file, parsed: { ...parsed, noise, total: Math.max(0, parsed.total - noise), valid: Math.max(0, parsed.valid - noise) } }
}

const auditRel = sourceRel(logConfig, 'gate-audit')
const audit = auditRel ? scan('gate-audit', auditRel, (obj) => {
  const t = obj.type || 'unknown'
  counts.gateAudit.byType[t] = (counts.gateAudit.byType[t] || 0) + 1
  const sig = frictionSignature(obj)
  if (sig) {
    counts.gateAudit.friction[sig] = (counts.gateAudit.friction[sig] || 0) + 1
    const ts = Date.parse(obj.ts)
    if (Number.isFinite(ts)) frictionEvents.push({ sig, ts })
  }
}) : { parsed: null }
if (audit.parsed) {
  counts.gateAudit.total = audit.parsed.total
  counts.gateAudit.valid = audit.parsed.valid
  counts.gateAudit.corrupt = audit.parsed.corrupt.length
  // 审计链连续性计数：跳过首条（其锚点在前一日），后续逐条比对 prevHash 与上一条 hash。
  let prevHash = null
  for (const l of audit.parsed.lines) {
    if (!l.obj) continue
    if (!isTestNoiseEvent(l.obj) && prevHash !== null && typeof l.obj.prevHash === 'string' && l.obj.prevHash !== prevHash) counts.auditChainBreaks++
    if (typeof l.obj.hash === 'string') prevHash = l.obj.hash
  }
}

const judgeRel = sourceRel(logConfig, 'judge')
const judge = judgeRel ? scan('judge', judgeRel, (obj) => {
  const t = obj.type || 'unknown'
  counts.judgeEvents.byType[t] = (counts.judgeEvents.byType[t] || 0) + 1
}) : { parsed: null }
if (judge.parsed) {
  counts.judgeEvents.total = judge.parsed.total
  counts.judgeEvents.valid = judge.parsed.valid
  counts.judgeEvents.corrupt = judge.parsed.corrupt.length
}

const usageRel = sourceRel(logConfig, 'gate-usage')
const usage = usageRel ? scan('gate-usage', usageRel, (obj) => {
  const t = obj.type || 'unknown'
  counts.gateUsage.byType[t] = (counts.gateUsage.byType[t] || 0) + 1
}) : { parsed: null }
if (usage.parsed) {
  counts.gateUsage.total = usage.parsed.total
  counts.gateUsage.valid = usage.parsed.valid
  counts.gateUsage.corrupt = usage.parsed.corrupt.length
}

const validTotal = counts.gateAudit.valid + counts.judgeEvents.valid + counts.gateUsage.valid
const status = validTotal > 0 ? 'done' : 'skipped'

// 30 分钟滑动窗口内同签名最大重复次数
const maxIn30 = {}
frictionEvents.sort((a, b) => a.ts - b.ts)
for (const sig of Object.keys(counts.gateAudit.friction)) {
  const evts = frictionEvents.filter(e => e.sig === sig)
  let max = 0
  for (let i = 0; i < evts.length; i++) {
    let j = i
    while (j < evts.length && evts[j].ts - evts[i].ts <= 30 * 60 * 1000) j++
    if (j - i > max) max = j - i
  }
  maxIn30[sig] = max
}

const candidateHints = status === 'done'
  ? Object.entries(counts.gateAudit.friction)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([signal, count]) => ({
      signal,
      count,
      maxIn30Minutes: maxIn30[signal] || 0,
      suggestedSeverity: (maxIn30[signal] || 0) >= 3 ? 'P1' : 'info',
    }))
  : []

const autoFile = path.join(workspace, 'research', `${today}-logs-auto.md`)
const lines = []
lines.push(`# ${today} 日志复盘自动摘要（目标日 ${targetDate}）`)
lines.push('')
if (status === 'skipped') {
  lines.push('日志复盘跳过：目标日未配置日志或三类日志均无有效记录，不编造日志证据。')
} else {
  lines.push(`- 状态：done`)
  lines.push(`- gate-audit：总行 ${counts.gateAudit.total}，有效 ${counts.gateAudit.valid}，损坏 ${counts.gateAudit.corrupt}，审计链断裂 ${counts.auditChainBreaks}`)
  lines.push(`- gate-audit 按类型：${JSON.stringify(counts.gateAudit.byType)}`)
  lines.push(`- judge/events：总行 ${counts.judgeEvents.total}，有效 ${counts.judgeEvents.valid}，损坏 ${counts.judgeEvents.corrupt}，按类型 ${JSON.stringify(counts.judgeEvents.byType)}`)
  lines.push(`- gate-usage：总行 ${counts.gateUsage.total}，有效 ${counts.gateUsage.valid}，损坏 ${counts.gateUsage.corrupt}`)
  lines.push('')
  lines.push('## 候选提示（聚合计数，不含用户原文）')
  lines.push('')
  if (!candidateHints.length) lines.push('- 无重复摩擦签名')
  else {
    lines.push('| 摩擦签名 | 次数 | 30 分钟内最大重复 | 建议级别 |')
    lines.push('|---|---:|---:|---|')
    for (const h of candidateHints) lines.push(`| ${h.signal} | ${h.count} | ${h.maxIn30Minutes} | ${h.suggestedSeverity} |`)
  }
  if (counts.auditChainBreaks > 0) lines.push(`- ⚠️ 审计链断裂计数：${counts.auditChainBreaks}`)
  if (counts.gateAudit.corrupt + counts.judgeEvents.corrupt + counts.gateUsage.corrupt > 0) lines.push(`- ⚠️ 损坏日志行总数：${counts.gateAudit.corrupt + counts.judgeEvents.corrupt + counts.gateUsage.corrupt}`)
}
lines.push('')

const logReview = {
  status,
  targetDate,
  checkedAt: shanghaiParts(now).iso,
  counts,
  candidateHints,
  autoFile: `research/${today}-logs-auto.md`,
}

if (!args.dryRun) {
  writeTextAtomic(autoFile, lines.join('\n'))
  updateState(workspace, (state) => {
    state.daily = state.daily || {}
    state.daily[today] = state.daily[today] || { researchDone: false, releases: [], notes: '' }
    state.daily[today].logReview = logReview
  })
}

process.stdout.write(JSON.stringify({
  ok: true,
  dryRun: Boolean(args.dryRun),
  today,
  targetDate,
  status,
  counts,
  candidateHints,
  autoFile: `research/${today}-logs-auto.md`,
} , null, 2) + '\n')
