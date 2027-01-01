// 节点前待实施计划扫描：只读显式配置的本地会话库，收集项目相关会话中
// “已经形成方案但尚未实施/尚未提交”的候选，供人工研判后纳入候选池与 backlog。
// 输出与 state 只记录会话/消息定位、固定信号与评分，不写入用户原文、标题、凭据或本机私有路径。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
function loadSqliteDatabase() {
  try { return require('node:sqlite').DatabaseSync }
  catch {
    const err = new Error('node_sqlite_unavailable：scan-pending-plans 为可选适配器，需要 Node.js >=22.5（node:sqlite）；核心 CLI 不依赖 sqlite')
    err.code = 'NODE_SQLITE_UNAVAILABLE'
    throw err
  }
}
import {
  parseArgs, readState, writeState, shanghaiParts, shanghaiDateOffset, ensureDir, RESEARCH_DIR, writeTextAtomic,
} from './_lib.mjs'

const args = parseArgs()
const now = args.now ? new Date(args.now) : new Date()
const parts = shanghaiParts(now)
const today = args.date || parts.date
const node = String(args.node || 'manual')
const dryRun = Boolean(args.dryRun)
const days = Math.max(1, Math.min(365, Number(args.days || 14)))
const limit = Math.max(1, Math.min(100, Number(args.limit || 30)))
const workspaceState = readState()
const stateFile = path.join(workspaceState.workdir || path.resolve(RESEARCH_DIR, '..'), 'state.json')
const repoRoot = normPath(workspaceState.repo)
const workdirRoot = normPath(workspaceState.workdir)
const legacyWorkdirRoot = normPath(workspaceState.legacyWorkdir || workspaceState.legacyWorkspace)

const PLAN_TERMS = [
  ['方案', /方案/],
  ['实施', /实施/],
  ['建议', /建议/],
  ['下一步', /下一步/],
  ['优先级', /优先级/],
  ['计划', /计划/],
  ['顺序', /顺序/],
  ['步骤', /步骤/],
  ['清单', /清单/],
  ['路线', /路线/],
  ['优化点', /优化点/],
  ['改进项', /改进项/],
  ['待办', /待办|TODO/i],
  ['P0', /\bP0\b/],
  ['P1', /\bP1\b/],
  ['修复', /修复/],
  ['改造', /改造/],
  ['暂缓', /暂缓/],
  ['后续', /后续/],
  ['落地', /落地/],
  ['排期', /排期/],
]
const STRONG_PLAN_TERMS = new Set(['方案', '实施', '建议', '下一步', '优先级', '计划', '清单', '路线', '优化点', '修复', '排期'])
const STRONG_PENDING_RE = /(未实施|尚未实施|没有实施|没实施|未完成|尚未完成|未落地|尚未落地|待实施|待落地|待实现|待补|待完善|未提交|没有提交|没提交|未推送|没有推送|没推送|未发版|没发版|还没提交|还没推送|还没发版|还没发布|还没做|没落地|未动手|没有动手|尚未开始|还没有做|没有做|暂缓|暂不做|先不做|先别提交|先别发布|先不要提交|先不提交|不要提交|不要推送|本轮只列计划|只列计划|待处理|待确认|待补齐|待验证)/g
const WEAK_PENDING_RE = /(只读|未改|没有改|未修改|没有修改|未开卡|没有开卡|尚未修改|尚未提交|暂未|还没改|未动工)/g
const IMPLEMENTED_RE = /(已完成|已实现|已修复|已提交|已推送|已发布|已上线|已合并|已按|已落地|已重写|完成重写|完成实现|已闭环|已解决|已全部|已通过|测试通过|全部通过|全部门禁|全绿|CI 全平台通过|npm 已|tag 已|已落盘|已记录|已遵照|commit [0-9a-f]{7})/g
const FOLLOWUP_RE = /(按你|照你|就按|按这个|按建议|按方案|先按|开始|去做|实施|执行|落地|同意|可以|好的|行|改吧|做吧|提交|推送|修复|优化|继续)/
const CARLOS_CONTEXT_RE = /(carlos|门禁|gate|审计|audit|遥测|telemetry|doctor|体检|任务卡|verdict|scope|MCP|插件|plugin|钩子|hook)/i
const SIGNAL_CODES = {
  strong_pending: 'strong_pending',
  weak_pending: 'weak_pending',
  plan_proposal: 'plan_proposal',
  structured: 'structured',
  user_followup: 'user_followup',
  implemented_hint: 'implemented_hint',
  carlos_context: 'carlos_context',
}

function normPath(p) {
  if (!p) return ''
  return String(p).replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase()
}

function isWithin(root, p) {
  const n = normPath(p)
  if (!root || !n) return false
  return n === root || n.startsWith(root + '/')
}

function isExcludedPath(p) {
  const n = normPath(p)
  if (!n) return false
  const markers = [...(process.env.CARLOS_FLYWHEEL_EXCLUDE_PATH_MARKERS || '').split(';')]
    .map(normPath).filter(Boolean)
  return markers.some((m) => n === m || n.startsWith(m + '/'))
}

function resolveDbPath() {
  if (args.db) return String(args.db)
  if (process.env.CARLOS_FLYWHEEL_SESSION_DB) return process.env.CARLOS_FLYWHEEL_SESSION_DB
  return null
}

function extractText(role, content) {
  let s = String(content ?? '')
  if (role === 'user') {
    if (s.trim().startsWith('{')) {
      try {
        const o = JSON.parse(s)
        if (o && typeof o === 'object') {
          if (o.orcaSource) return { text: '', skip: true, reason: 'worker_report' }
          if (typeof o.text === 'string') s = o.text
          else if (typeof o.content === 'string') s = o.content
          else return { text: '', skip: true, reason: 'user_non_text' }
        }
      } catch {}
    }
    // 去掉插件追加的指令段，避免把系统模板当作方案内容
    s = s.replace(/\n\s*\[插件指令\][\s\S]*$/i, '')
    return { text: s.trim(), skip: false }
  }
  if (s.trim().startsWith('{')) {
    try {
      const o = JSON.parse(s)
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        if (typeof o.text === 'string') s = o.text
        else if (typeof o.content === 'string') s = o.content
        else if ('version' in o || 'turnId' in o || 'ownerInstanceId' in o) return { text: '', skip: true, reason: 'turn_envelope' }
      }
    } catch {}
  }
  return { text: s.trim(), skip: false }
}

function isoFromMs(ms) {
  const d = new Date(Number(ms) || 0)
  const p = shanghaiParts(d)
  return p.iso
}

function countMatches(text, re) {
  const m = text.match(re)
  return m ? m.length : 0
}

function structureScore(text) {
  let n = 0
  if (/^#{1,3}\s+/m.test(text)) n++
  if (/^\s*\d+[.、)]\s+/m.test(text)) n++
  if (/^\s*[-*]\s+/m.test(text)) n++
  if (/\|.+\|/.test(text) && /\n\s*\|?\s*:?-{2,}/.test(text)) n++
  if (/```/.test(text)) n++
  return Math.min(n, 3)
}

function scoreMessage({ role, text, followUp }) {
  const planTerms = []
  for (const [label, re] of PLAN_TERMS) {
    if (re.test(text)) planTerms.push(label)
  }
  const strongPlanTerms = planTerms.filter(t => STRONG_PLAN_TERMS.has(t))
  const strongPending = countMatches(text, STRONG_PENDING_RE) > 0
  const weakPending = countMatches(text, WEAK_PENDING_RE) > 0
  const implementedHint = countMatches(text, IMPLEMENTED_RE) > 0
  const structure = structureScore(text)
  const carlosContext = CARLOS_CONTEXT_RE.test(text)
  const proposalLanguage = /(建议(先|只|把|在|用|改|新增|删除|拆分|合并|保留|补|加|做|不)|建议方案|建议如下|实施顺序|优先级|下一步|优化点|改进项|待办|实施计划|修复方向|分阶段|验收清单|路线图|方案如下|需要解决的问题|需要改|可以改|可以加|应该改)/.test(text)
  let score = 0
  if (strongPending) score += 6
  else if (weakPending) score += 2
  score += Math.min(planTerms.length, 5)
  if (strongPlanTerms.length) score += 2
  if (proposalLanguage) score += 2
  score += structure
  if (followUp) score += 2
  if (implementedHint && !strongPending) score -= 6
  if (text.length >= 200) score += 1
  if (text.length >= 800) score += 1

  // 完成报告（以完成态开头，或明确“已闭环/已全部解决”）且没有强未完成信号：不当作待实施方案。
  // 方案基线里提到历史版本“已发布/已提交”不应误判为完成报告。
  const strippedStart = text.replace(/```[a-z0-9-]+-ui[\s\S]*?```/g, '').trim()
  const startsCompletion = /^(已按|已遵照|当前进度：|老实说：|两项工作|本轮|本次|已完成|已实现|已修复|已提交|已推送|已发布|已落地|已全部)/.test(strippedStart)
  const closedLoop = /(已闭环|已全部解决|已全部落地|代码已改好|全部高质量落地|已取得.*裁定|已按.*完成)/.test(text)
  const completionReport = !strongPending && ((implementedHint && startsCompletion) || closedLoop)
  const actionablePlan = strongPlanTerms.length >= 2 && (structure >= 1 || proposalLanguage)
  const eligible = !completionReport && (
    (strongPending && actionablePlan) ||
    (proposalLanguage && actionablePlan && (structure >= 1 || strongPlanTerms.length >= 3)) ||
    (weakPending && actionablePlan && (followUp || (structure >= 1 && text.length >= 1200)))
  )
  const signals = []
  if (strongPending) signals.push(SIGNAL_CODES.strong_pending)
  else if (weakPending) signals.push(SIGNAL_CODES.weak_pending)
  if (planTerms.length) signals.push(SIGNAL_CODES.plan_proposal)
  if (structure > 0) signals.push(SIGNAL_CODES.structured)
  if (followUp) signals.push(SIGNAL_CODES.user_followup)
  if (implementedHint) signals.push(SIGNAL_CODES.implemented_hint)
  if (carlosContext) signals.push(SIGNAL_CODES.carlos_context)
  return {
    eligible,
    score,
    signals,
    planTerms,
    structure,
    strongPending,
    weakPending,
    implementedHint,
    carlosContext,
    strongPlan: strongPlanTerms.length > 0,
    charLen: text.length,
  }
}

function sanitizeNote(note) {
  return String(note || '')
    .replace(/[A-Za-z]:[\\/][^\s]+/g, '<path>')
    .replace(/\\\\[^\s]+/g, '<path>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

function pruneNodes(nodes) {
  const dates = Object.keys(nodes || {}).sort()
  while (dates.length > 14) delete nodes[dates.shift()]
}

function writeNodeRecord(record) {
  const state = readState()
  state.pendingPlanScan = state.pendingPlanScan || { enabled: true, days, nodes: {}, ledger: {} }
  const pps = state.pendingPlanScan
  pps.enabled = true
  pps.days = days
  pps.lastRunAt = record.at
  pps.lastNode = record.node
  pps.nodes = pps.nodes || {}
  pps.nodes[record.date] = pps.nodes[record.date] || {}
  pps.nodes[record.date][record.node] = {
    at: record.at,
    ok: record.ok,
    scannedSessions: record.scannedSessions || 0,
    mainSessions: record.mainSessions || 0,
    sideSessions: record.sideSessions || 0,
    scannedMessages: record.scannedMessages || 0,
    analyzedMessages: record.analyzedMessages || 0,
    eligibleCandidates: record.eligibleCandidates || 0,
    candidateCount: record.candidateCount || 0,
    newCandidateCount: record.newCandidateCount || 0,
    reportFile: record.reportFile || null,
    ...(record.error ? { error: record.error } : {}),
  }
  pruneNodes(pps.nodes)
  pps.ledger = pps.ledger || {}
  state.daily = state.daily || {}
  state.daily[record.date] = state.daily[record.date] || {}
  const scans = Array.isArray(state.daily[record.date].pendingPlanScans) ? state.daily[record.date].pendingPlanScans : []
  scans.push({
    at: record.at,
    node: record.node,
    ok: record.ok,
    candidateCount: record.candidateCount || 0,
    newCandidateCount: record.newCandidateCount || 0,
    reportFile: record.reportFile || null,
  })
  state.daily[record.date].pendingPlanScans = scans.slice(-12)
  writeState(state)
}

function renderReport({ date, node, at, scope, counts, candidates, triaged, error }) {
  const lines = [
    `# 待实施计划扫描（${date} · 节点 ${node}）`,
    '',
    `- 扫描时间：${at}`,
    `- 扫描范围：项目相关主会话 + 侧边追问会话（只读显式配置的本地会话库）`,
    `- 时间窗：最近 ${days} 天`,
    `- 会话数：${scope.mainSessions} 主 / ${scope.sideSessions} 侧聊（排除 ${scope.excludedSessions}）`,
    `- 消息数：读取 ${counts.scannedMessages} / 解析 ${counts.analyzedMessages} / 合格候选 ${counts.eligibleCandidates} / 输出 ${counts.candidateCount} / 新候选 ${counts.newCandidateCount} / 已研判排除 ${counts.triagedExcluded}`,
    `- 说明：本报告只记录会话与消息定位、固定信号和评分，不包含用户原文、标题、凭据或本机私有路径。研判时用 \`carlos-flywheel scan-pending-plans --project <id> --show <messageId>\` 只读查看原文，结论写入节点报告与 state 台账，不要粘贴原文。`,
    '',
  ]
  if (error) {
    lines.push(`- 扫描未完成：\`${error}\`（节点继续执行时请在报告中记录原因）。`, '')
  }
  if (!candidates.length) {
    lines.push('## 候选列表', '', '（本次无新增待研判候选）', '')
  } else {
    lines.push(
      '## 候选列表',
      '',
      '| # | 会话 | 类型 | 父会话 | 消息 ID | 消息时间 | 信号 | 评分 | 用户后续确认 |',
      '|---:|---|---|---|---|---|---|---:|---|',
    )
    candidates.forEach((c, i) => {
      lines.push(`| ${i + 1} | \`${c.sessionId}\` | ${c.kind} | ${c.parentSessionId ? `\`${c.parentSessionId}\`` : '—'} | \`${c.messageId}\` | ${c.messageTime} | ${c.signals.join(', ')} | ${c.score} | ${c.userFollowup ? 'yes' : 'no'} |`)
    })
    lines.push('')
  }
  if (triaged && triaged.length) {
    lines.push('## 已研判候选', '', '| # | 会话 | 消息 ID | 消息时间 | 评分 | 状态 | 研判摘要 |', '|---:|---|---|---|---:|---|---|')
    triaged.forEach((c, i) => {
      lines.push(`| ${i + 1} | \`${c.sessionId}\` | \`${c.messageId}\` | ${c.messageTime} | ${c.score} | ${c.status} | ${(c.note || '—').replace(/\|/g, '/')} |`)
    })
    lines.push('')
  }
  lines.push('## 研判记录', '', '（由执行节点在报告中补充自有摘要；禁止复制用户原文或凭据。）', '')
  return lines.join('\n')
}

function openDb() {
  const dbPath = resolveDbPath()
  if (!dbPath) throw new Error('session_db_not_configured')
  if (!fs.existsSync(dbPath)) throw new Error('db_not_found')
  const DatabaseSync = loadSqliteDatabase()
  try {
    return new DatabaseSync(dbPath, { readOnly: true })
  } catch (e) {
    const msg = String(e?.message || e)
    if (/no such table|unable to open|SQLITE_CANTOPEN|SQLITE_READONLY|not a database/i.test(msg)) {
      throw new Error(/no such table|not a database/i.test(msg) ? 'db_schema_invalid' : 'db_unreadable')
    }
    throw new Error('db_unreadable')
  }
}

function showMessage(messageId) {
  let db
  try {
    db = openDb()
    const row = db.prepare('SELECT id, session_id, role, content, created_at FROM messages WHERE id = ? LIMIT 1').get(String(messageId))
    if (!row) return { ok: false, error: 'message_not_found' }
    const { text, skip, reason } = extractText(row.role, row.content)
    return {
      ok: true,
      sessionId: row.session_id,
      messageId: row.id,
      role: row.role,
      messageTime: isoFromMs(row.created_at),
      skipped: Boolean(skip),
      skipReason: reason || null,
      text,
    }
  } finally {
    try { db?.close() } catch {}
  }
}

function markCandidate(messageId, status, note) {
  const allowed = new Set(['implemented', 'queued', 'rejected', 'deferred'])
  if (!allowed.has(status)) return { ok: false, error: 'invalid_status' }
  let db
  try {
    db = openDb()
    const row = db.prepare('SELECT id FROM messages WHERE id = ? LIMIT 1').get(String(messageId))
    if (!row) return { ok: false, error: 'message_not_found' }
  } finally {
    try { db?.close() } catch {}
  }
  const state = readState()
  state.pendingPlanScan = state.pendingPlanScan || { enabled: true, days, nodes: {}, ledger: {} }
  state.pendingPlanScan.ledger = state.pendingPlanScan.ledger || {}
  state.pendingPlanScan.ledger[String(messageId)] = {
    status,
    markedAt: shanghaiParts(now).iso,
    ...(note ? { note: sanitizeNote(note) } : {}),
  }
  writeState(state)
  return { ok: true, messageId: String(messageId), status }
}

function main() {
  if (args.show) {
    try {
      const result = showMessage(args.show)
      process.stdout.write(JSON.stringify(result, null, 2) + '\n')
      if (!result.ok) process.exitCode = 1
    } catch (e) {
      process.stdout.write(JSON.stringify({ ok: false, error: e.message || 'show_failed' }, null, 2) + '\n')
      process.exitCode = 1
    }
    return
  }
  if (args.mark) {
    const status = String(args._[0] || '')
    try {
      const result = markCandidate(args.mark, status, args.note)
      process.stdout.write(JSON.stringify(result, null, 2) + '\n')
      if (!result.ok) process.exitCode = 1
    } catch (e) {
      process.stdout.write(JSON.stringify({ ok: false, error: e.message || 'mark_failed' }, null, 2) + '\n')
      process.exitCode = 1
    }
    return
  }

  const at = shanghaiParts(now).iso
  if (!resolveDbPath()) {
    process.stdout.write(JSON.stringify({ ok: true, skipped: true, reason: 'session_db_not_configured', dryRun, date: today, node, scannedAt: at, reportFile: null }, null, 2) + '\n')
    return
  }
  const reportRel = `research/${dateFileSafe(today)}-pending-plans.md`
  const reportPath = path.join(RESEARCH_DIR, `${dateFileSafe(today)}-pending-plans.md`)
  const scope = { mainSessions: 0, sideSessions: 0, excludedSessions: 0 }
  const counts = { scannedMessages: 0, analyzedMessages: 0, eligibleCandidates: 0, candidateCount: 0, newCandidateCount: 0, triagedExcluded: 0 }
  let candidates = []
  let triaged = []
  let error = null
  let errorCode = null
  let db
  try {
    db = openDb()
    const state = readState()
    const leadId = state.session_id || ''
    const excludeIds = new Set(state.pendingPlanScan?.excludeSessionIds || [])
    const allSessions = db.prepare(
      'SELECT id, title, source, status, working_dir, project_dir, parent_session_id, updated_at FROM sessions WHERE status != \'deleted\'',
    ).all()
    const mainById = new Map()
    for (const s of allSessions) {
      if (excludeIds.has(s.id)) continue
      if (s.parent_session_id || s.source === 'side-chat') continue
      if (isExcludedPath(s.working_dir) || isExcludedPath(s.project_dir)) continue
      const pathInRepo = isWithin(repoRoot, s.working_dir) || isWithin(repoRoot, s.project_dir)
      const pathInWorkdir = isWithin(workdirRoot, s.working_dir) || isWithin(workdirRoot, s.project_dir)
        || (Boolean(legacyWorkdirRoot) && (isWithin(legacyWorkdirRoot, s.working_dir) || isWithin(legacyWorkdirRoot, s.project_dir)))
      if (s.id === leadId || pathInRepo || pathInWorkdir) mainById.set(s.id, s)
    }
    const sideSessions = allSessions.filter(s => s.parent_session_id && mainById.has(s.parent_session_id) && s.source === 'side-chat')
    const included = [...mainById.values(), ...sideSessions]
    scope.mainSessions = mainById.size
    scope.sideSessions = sideSessions.length
    scope.excludedSessions = allSessions.length - included.length

    const cutoffMs = now.getTime() - days * 86400000
    const ids = included.map(s => s.id)
    if (ids.length) {
      const ph = ids.map(() => '?').join(',')
      const keywordCond = [
        "content LIKE '%方案%'", "content LIKE '%实施%'", "content LIKE '%建议%'", "content LIKE '%未完成%'",
        "content LIKE '%未实施%'", "content LIKE '%只读%'", "content LIKE '%下一步%'", "content LIKE '%优化点%'",
        "content LIKE '%优先级%'", "content LIKE '%计划%'", "content LIKE '%待办%'", "content LIKE '%P0%'",
        "content LIKE '%P1%'", "content LIKE '%尚未%'", "content LIKE '%没有提交%'", "content LIKE '%未提交%'",
        "content LIKE '%未改%'", "content LIKE '%没有改%'", "content LIKE '%先按%'", "content LIKE '%按你%'",
        "content LIKE '%落地%'", "content LIKE '%修复%'", "content LIKE '%优化%'",
      ].join(' OR ')
      const rows = db.prepare(
        `SELECT id, session_id, role, content, created_at FROM messages
         WHERE session_id IN (${ph}) AND role IN ('assistant','user') AND created_at >= ? AND (${keywordCond})
         ORDER BY created_at ASC`,
      ).all(...ids, cutoffMs)
      counts.scannedMessages = rows.length

      const usersBySession = new Map()
      for (const row of rows) {
        if (row.role !== 'user') continue
        const ex = extractText('user', row.content)
        if (ex.skip || ex.text.length < 8) continue
        const arr = usersBySession.get(row.session_id) || []
        arr.push({ createdAt: Number(row.created_at), text: ex.text })
        usersBySession.set(row.session_id, arr)
      }

      const eligible = []
      const analyzedIds = new Set()
      for (const row of rows) {
        if (row.role !== 'assistant') continue
        analyzedIds.add(row.id)
        const ex = extractText('assistant', row.content)
        if (ex.skip || ex.text.length < 120) continue
        const session = mainById.get(row.session_id) || sideSessions.find(s => s.id === row.session_id)
        const kind = mainById.has(row.session_id) ? 'main' : 'side'
        const isRepoSession = isWithin(repoRoot, session?.working_dir) || isWithin(repoRoot, session?.project_dir)
        if (!isRepoSession && !CARLOS_CONTEXT_RE.test(ex.text)) continue
        const users = usersBySession.get(row.session_id) || []
        const nextUser = users.find(u => u.createdAt > Number(row.created_at) && u.createdAt - Number(row.created_at) <= 72 * 3600000)
        const followUp = Boolean(nextUser && FOLLOWUP_RE.test(nextUser.text))
        const scored = scoreMessage({ role: 'assistant', text: ex.text, followUp })
        if (!scored.eligible) continue
        eligible.push({
          sessionId: row.session_id,
          messageId: row.id,
          kind,
          parentSessionId: kind === 'side' ? session.parent_session_id : null,
          messageTime: isoFromMs(row.created_at),
          createdAt: Number(row.created_at),
          score: scored.score,
          signals: scored.signals,
          userFollowup: followUp,
          charLen: scored.charLen,
        })
      }
      counts.analyzedMessages = analyzedIds.size
      counts.eligibleCandidates = eligible.length

      // 每个会话最多保留 8 条：最新两条 + 得分最高两条 + 最长方案文档三条（去重），
      // 兼顾“最新未完成事项”和“历史已形成但未实施的完整方案”，避免只看到最近闲聊。
      const bySession = new Map()
      for (const c of eligible) {
        const arr = bySession.get(c.sessionId) || []
        arr.push(c)
        bySession.set(c.sessionId, arr)
      }
      const selected = []
      for (const arr of bySession.values()) {
        const byTime = arr.slice().sort((a, b) => b.createdAt - a.createdAt)
        const byScore = arr.slice().sort((a, b) => b.score - a.score || b.createdAt - a.createdAt)
        const byLen = arr.slice().sort((a, b) => b.charLen - a.charLen || b.createdAt - a.createdAt)
        const pick = [...byTime.slice(0, 2), ...byScore.slice(0, 2), ...byLen.slice(0, 3)].filter(Boolean)
        for (const c of pick) if (!selected.includes(c)) selected.push(c)
      }
      selected.sort((a, b) => {
        const aStrong = a.signals.includes(SIGNAL_CODES.strong_pending) ? 1 : 0
        const bStrong = b.signals.includes(SIGNAL_CODES.strong_pending) ? 1 : 0
        return bStrong - aStrong || b.createdAt - a.createdAt || b.score - a.score
      })
      const ledger = state.pendingPlanScan?.ledger || {}
      const freshAll = selected.filter(c => !ledger[c.messageId])
      counts.triagedExcluded = selected.filter(c => ledger[c.messageId]).length
      const fresh = freshAll.slice(0, limit)
      triaged = selected.filter(c => ledger[c.messageId]).map(c => {
        const entry = ledger[c.messageId]
        return {
          sessionId: c.sessionId, messageId: c.messageId, messageTime: c.messageTime,
          score: c.score, status: entry.status || 'unknown', note: entry.note || '',
        }
      })
      counts.candidateCount = fresh.length
      counts.newCandidateCount = fresh.length
      candidates = fresh.map(c => {
        const { createdAt, charLen, ...rest } = c
        return rest
      })
    }
  } catch (e) {
    error = String(e?.message || 'scan_failed')
    if (e?.code === 'NODE_SQLITE_UNAVAILABLE') {
      errorCode = 'NODE_SQLITE_UNAVAILABLE'
      error = `${e.message}；请升级 Node.js 到 >=22.5 后重试，或改用 generic 核心命令（init/verify/doctor/overview/journal 不受影响）`
    }
    counts.candidateCount = 0
    counts.newCandidateCount = 0
    candidates = []
  } finally {
    try { db?.close() } catch {}
  }

  const result = {
    ok: !error,
    dryRun,
    date: today,
    node,
    scannedAt: at,
    scope,
    counts,
    ...(error ? { error } : {}),
    ...(errorCode ? { code: errorCode } : {}),
    candidates,
    reportFile: reportRel,
  }

  if (!dryRun) {
    ensureDir(RESEARCH_DIR)
    const reportContent = renderReport({ date: today, node, at, scope, counts, candidates, triaged, error })
    writeNodeRecord({
      at, date: today, node, ok: !error, ...scope, scannedSessions: scope.mainSessions + scope.sideSessions, ...counts, reportFile: reportRel, error,
    })
    writeTextAtomic(reportPath, reportContent)
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (errorCode === 'NODE_SQLITE_UNAVAILABLE') process.exitCode = 1
}

function dateFileSafe(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s) : shanghaiDateOffset(shanghaiParts(now).date, 0)
}

main()
