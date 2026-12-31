// 修复任务生成器：仅在“下一个迭代准备”阶段运行。
// 自动核验需求队列证据，生成/刷新 tasks/repair-<id>.md 与 tasks/index.md。
// 只使用哨兵已采集的 evidence/logRefs；不回显 goal、findings、evidence、reason、用户原文或凭据。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  parseArgs, readState, writeState, WORKSPACE, LOG_HOME, TASKS_DIR, shanghaiParts, shanghaiDateOffset,
  ALERT_CATALOG, ensureDir, tomorrow,
} from '../adapters/public-release/_lib.mjs'
import { verifyRequirement } from '../adapters/public-release/_evidence.mjs'
import { updateState as updateHubState } from './state-io.mjs'

const TRIAGE_CATEGORIES = [
  { id: 'no-failure', re: /$^/, next: '未检测到失败信号，无需分诊' },
  { id: 'market-rejection', re: /驳回|拒绝|reject|违规|审核不通过|not approved/i, next: '读取驳回原因，写入经验库 market-rejection；单次驳回即熔断等待用户决定' },
  { id: 'test-failure', re: /AssertionError|fail|失败|not ok|exitCode\s*=\s*[1-9]/i, next: '先复现并定位根因与责任层（代码/环境/断言过期），补负对照与回归后最小修复；同类同批收口，不得跳过测试或弱化断言' },
  { id: 'gate-failure', re: /BLOCK\s*=\s*[1-9]|presubmit.*(fail|blocked)|blockers\s*=\s*\[[^\]]+\]/i, next: '先定位门禁阻断根因，最小修复后复跑门禁与检查；不放宽断言/隐私/授权，同类问题同批收口' },
  { id: 'env-failure', re: /ENOENT|ECONN|timeout|权限|permission|not found|找不到/i, next: '先确认真实环境/路径/权限根因，不直接当作代码缺陷；可自愈则最小修复并复测，否则记录证据顺延' },
]
const TRIAGE_FIXES = {
  'market-rejection': ['读取驳回原因并写入经验库 market-rejection', '修复后升版本号再提审（单次驳回已熔断，等待用户确认）'],
  'test-failure': ['复现失败并查看原始输出/退出码，定位根因与责任层（代码/环境/断言过期）', '补负对照证明修复前可失败、修复后通过', '最小充分修复，同类问题同批收口', '重跑定向测试 + 全量回归；重复摩擦同步补机制/回归'],
  'gate-failure': ['运行门禁/预检定位 BLOCK 项责任层与根因', '最小修复，不放宽断言/隐私/授权语义', '复跑门禁与检查；同类问题同批收口并补回归'],
  'env-failure': ['核对路径/权限/环境依赖与真实错误输出，确认是否环境根因', '可自愈则最小修复并复测；否则记录证据顺延', '不改写为代码缺陷，不跳过验证'],
  'no-failure': [],
  unknown: ['补充日志证据并复现，人工判断根因后再行动'],
}
const TRIAGE_AUTO_APPROVED = new Set(['test-failure', 'gate-failure', 'env-failure', 'no-failure'])

function triageRedact(text, maxLen = 800) {
  let s = String(text || '')
  s = s.replace(/((?:api[_-]?key|token|secret|password|authorization)\s*[:=]\s*)\S+/gi, '$1<redacted>')
  s = s.replace(/[A-Za-z]:\\Users\\[^\\\s]+/gi, '<HOME>')
  s = s.replace(/\/(?:Users|home)\/[^/\s]+/g, '<HOME>')
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<EMAIL>')
  return s.length > maxLen ? s.slice(0, maxLen) + '…' : s
}

function triageWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, file)
}

function classifyTriage(source, rawText) {
  const clean = triageRedact(rawText, 800)
  const full = triageRedact(rawText, 20000)
  const probe = full.replace(/0\s*失败/g, '').replace(/BLOCK=0|WARN=0/g, '')
  const approvedOnly = /审核通过|approved|reviewStatus\s*=\s*approved/i.test(full) && !/驳回原因|失败原因|AssertionError|审核不通过/.test(full)
  const hit = approvedOnly ? TRIAGE_CATEGORIES[0] : (TRIAGE_CATEGORIES.slice(1).find((c) => c.re.test(probe)) || { id: 'unknown', next: '补充日志证据后人工判断' })
  const autoApproved = TRIAGE_AUTO_APPROVED.has(hit.id)
  const id = 'TR-' + crypto.createHash('sha1').update(String(source) + '|' + clean.slice(0, 200)).digest('hex').slice(0, 8)
  return { id, hit, clean, autoApproved }
}

function runFailureTriage({ source = 'reject', text = '', file = null, workspace = WORKSPACE, now = new Date(), date = null } = {}) {
  if (file) {
    try { text = fs.readFileSync(file, 'utf8') } catch { throw Object.assign(new Error('FILE_UNREADABLE'), { code: 'FILE_UNREADABLE' }) }
  }
  const day = date || shanghaiParts(now).date
  const iso = shanghaiParts(now).iso
  const { id, hit, clean, autoApproved } = classifyTriage(source, text)
  const record = {
    id, ts: iso, date: day, source, category: hit.id, next: hit.next,
    suggestedFix: TRIAGE_FIXES[hit.id] || TRIAGE_FIXES.unknown,
    verificationRule: '只列必要的可执行检查项；优先复用现有测试/门禁/命令，不重复造检查；无必要新增时写明复用项或“无需新增检查”及理由',
    summary: clean.slice(0, 200), evidence: file ? path.basename(file) : 'inline',
    autoApproved,
    approvalMode: autoApproved ? 'auto' : 'human',
    dispatch: autoApproved ? 'auto-repair-queue' : 'hold-for-user',
    requiresHumanConfirmation: !autoApproved,
  }
  const reviewRel = `reviews/triage-${day}-${id}.json`
  triageWrite(path.join(workspace, reviewRel), JSON.stringify(record, null, 2) + '\n')
  triageWrite(path.join(workspace, 'tasks', `triage-${id}.md`), [
    `# 失败分诊 ${id}`, '',
    `- 来源：${source}`,
    `- 分类：${hit.id}`,
    `- 建议下一步：${hit.next}`,
    `- 审批方式：${autoApproved ? '自动审批并下发修复队列' : '需人工确认后提交（红线）'}`,
    `- 需人工确认后提交：${autoApproved ? '否' : '是'}`, '',
    '## 建议修复方案', '',
    ...(record.suggestedFix.length ? record.suggestedFix.map((x, i) => `${i + 1}. ${x}`) : ['无需修复']), '',
    ...(hit.id === 'no-failure' ? [] : [
      '## 可执行验收检查项（只列必要的，优先复用现有检查）', '',
      '- 检查命令/测试名：<必要项；已有检查能覆盖直接写命令；无必要新增写“无需新增检查”+理由>',
      '- 预期结果：<修复前失败或告警的退出码/输出；修复后通过>',
      '- 实际执行记录（必填）：<命令 → 结果摘要/退出码/通过数；没跑过的不算验证，未执行不得勾选完成>',
      '',
    ]),
    '## 脱敏摘要', '', clean.slice(0, 400), '',
  ].join('\n'))
  if (autoApproved) {
    const backlogFile = path.join(workspace, 'backlog.md')
    let b = fs.existsSync(backlogFile) ? fs.readFileSync(backlogFile, 'utf8') : ''
    if (!b.includes(record.id)) {
      const section = '## 自动审批失败分诊（自动下发）'
      if (!b.includes(section)) b = b.trimEnd() + '\n\n' + section + '\n'
      b += `- [ ] **${hit.id}** \`${record.id}\`（${source}，${day}）：${hit.next}；任务卡 \`tasks/triage-${record.id}.md\`，自动审批并进入修复队列。\n`
      triageWrite(backlogFile, b)
    }
  }
  const stateFile = path.join(workspace, 'state.json')
  if (fs.existsSync(stateFile)) {
    try {
      updateHubState(workspace, (st) => {
        st.autonomyDecisions = Array.isArray(st.autonomyDecisions) ? st.autonomyDecisions : []
        if (!st.autonomyDecisions.some((d) => d && d.evidence === `triage-${id}`)) {
          st.autonomyDecisions.push({
            date: day, node: 'failure-triage', problem: `失败分诊 ${hit.id}`,
            decision: autoApproved ? '自动审批并进入修复队列' : '红线保留人工确认',
            reason: hit.next, evidence: `triage-${id}`,
            followUp: autoApproved ? '纳入下一迭代修复队列' : '等待用户确认（不弹窗）',
          })
          if (st.autonomyDecisions.length > 300) st.autonomyDecisions = st.autonomyDecisions.slice(-300)
        }
      })
    } catch { /* state 不可读/锁冲突时不影响分诊落盘 */ }
  }
  return { ok: true, record, file: reviewRel }
}

function runTriageSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-triage-'))
  try {
    triageWrite(path.join(tmp, 'state.json'), JSON.stringify({ autonomyDecisions: [] }, null, 2) + '\n')
    const okRes = runFailureTriage({ source: 'test', text: 'AssertionError: expected 1 to equal 2\nexitCode=1', workspace: tmp, date: '2026-12-27' })
    if (!okRes.record.autoApproved || okRes.record.approvalMode !== 'auto' || okRes.record.requiresHumanConfirmation) throw new Error('例行失败应自动审批')
    if (!fs.existsSync(path.join(tmp, okRes.file))) throw new Error('分诊记录未落盘')
    if (!fs.existsSync(path.join(tmp, 'tasks', `triage-${okRes.record.id}.md`))) throw new Error('任务卡未落盘')
    if (!String(okRes.record.verificationRule || '').includes('只列必要')) throw new Error('分诊记录缺少必要性检查规则')
    const triageCard = fs.readFileSync(path.join(tmp, 'tasks', `triage-${okRes.record.id}.md`), 'utf8')
    if (!triageCard.includes('可执行验收检查项（只列必要的') || !triageCard.includes('无需新增检查')) throw new Error('分诊任务卡缺少必要性检查提示')
    if (!triageCard.includes('实际执行记录（必填）') || !triageCard.includes('没跑过的不算验证')) throw new Error('分诊任务卡缺少真实执行要求')
    const backlog = fs.readFileSync(path.join(tmp, 'backlog.md'), 'utf8')
    if (!backlog.includes(okRes.record.id)) throw new Error('自动审批项未进入 backlog')
    const redRes = runFailureTriage({ source: 'reject', text: '审核不通过：驳回原因 违规', workspace: tmp, date: '2026-12-27' })
    if (redRes.record.category !== 'market-rejection' || redRes.record.autoApproved || redRes.record.approvalMode !== 'human' || !redRes.record.requiresHumanConfirmation) throw new Error('市场驳回必须保留人工确认')
    if (fs.readFileSync(path.join(tmp, 'backlog.md'), 'utf8').includes(redRes.record.id)) throw new Error('红线项不应自动进入修复队列')
    const st = JSON.parse(fs.readFileSync(path.join(tmp, 'state.json'), 'utf8'))
    if (!Array.isArray(st.autonomyDecisions) || st.autonomyDecisions.length !== 2) throw new Error('自主决策记录未写入')
    process.stdout.write('TRIAGE_SELF_TEST_OK\n')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

const args = parseArgs()
const now = args.now ? new Date(args.now) : new Date()
const workspace = args.workspace || WORKSPACE
const home = args.home || LOG_HOME
const today = args.date || shanghaiParts(now).date
const dryRun = Boolean(args.dryRun)
if (args['triage-self-test']) { runTriageSelfTest(); process.exit(0) }
if (args.triage) {
  const file = args.file || null
  const text = args.text || ''
  try {
    const out = runFailureTriage({ source: args.source || 'reject', text, file, workspace, now, date: args.date || null })
    process.stdout.write(JSON.stringify(out, null, 2) + '\n')
    process.exit(0)
  } catch (err) {
    process.stdout.write(JSON.stringify({ ok: false, code: err.code || 'TRIAGE_FAILED', message: err.message }) + '\n')
    process.exit(1)
  }
}
const stateFile = path.join(workspace, 'state.json')
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const tasksDir = path.join(workspace, 'tasks')
const indexFile = path.join(tasksDir, 'index.md')

state.requirements = state.requirements || { next: [], history: [] }
const pendingAll = (state.requirements.next || []).filter(r => r.status !== 'done')
const active = pendingAll.filter(r => !(r.status === 'pending_confirmation' && r.deferredUntil && r.deferredUntil > today))

const generatedAt = shanghaiParts(now).iso
const nextVersion = []
const deferred = []
const tasks = []
let changed = 0
let unchanged = 0
let stateChanged = false

function codeAdvice(code) {
  switch (code) {
    case 'AUDIT_JSON_CORRUPT': return '检查 gate-audit 追加写入是否被截断或并发写入，确认损坏行来源并增加写入保护与回归。'
    case 'AUDIT_CHAIN_BREAK': return '检查 prevHash/hash 计算与快照回滚路径，确认链断裂发生于哪次写入并补充链完整性回归。'
    case 'RESTORE_FAILED': return '检查 falsify 备份与恢复逻辑，排查恢复期间工作区并发改动，确保负对照后文件逐字节恢复。'
    case 'LOG_JSON_CORRUPT': return '检查日志写入是否原子追加，补充截断行隔离或损坏行降级处理。'
    case 'REPEATED_FRICTION': return '按摩擦签名定位高频阻断/失败根因，确认是产品缺陷还是提示不清，修复后补充定向回归。'
    default: return '按引用日志位置只读复核后定位根因。'
  }
}

function renderTask(req, verification) {
  const refs = req.evidence?.logRefs || []
  const checkRows = verification.checks.map(c => `| ${c.file} | ${c.line ?? '—'} | ${c.kind} | ${c.inspectable} | ${c.parsed} | ${c.matches} | ${c.reason} |`)
  const refRows = refs.map(r => `| ${r.file} | ${r.line} | ${r.kind} | ${r.eventTs || '—'} |`)
  return [
    `# 修复任务卡：${req.id}`,
    '',
    '## 基本信息',
    '',
    `- 需求编号：${req.id}`,
    `- 紧急度：${req.severity}（rank ${req.rank}）`,
    `- 优先级/建议 L：${req.suggestedL}`,
    `- 范围决定：${req.scopeDecision || '未定'}`,
    `- 目标迭代：${req.target}`,
    `- 状态：${req.status}`,
    `- 顺延日期：${req.deferredUntil || '—'}`,
    `- 入队时间：${req.addedAt}`,
    `- 最近触发时间：${req.lastSeenAt}`,
    `- 出现次数：${req.occurrences || 1}`,
    `- 关联告警报告：${req.evidence?.reportFile || '—'}`,
    `- 任务卡修订：${req.taskRevision || 1}（生成于 ${req.taskGeneratedAt || generatedAt}）`,
    '',
    '## 自动核验结论',
    '',
    `- confirmed：${verification.confirmed}`,
    `- confirmable：${verification.confirmable}`,
    `- verdict：${verification.verdict}`,
    `- reason：${verification.reason}`,
    `- 核验时间：${req.taskVerifiedAt || verification.checkedAt}`,
    '',
    '| 文件 | 行 | 类型 | 可检查 | 可解析 | 命中 | 说明 |',
    '|---|---:|---|---|---|---|---|',
    ...checkRows,
    '',
    '## 可复现排查步骤',
    '',
    `1. 运行只读核验：\`node scripts/verify-alert-evidence.mjs --id ${req.id}\``,
    '2. 按上方脱敏定位表只读查看对应日志行的结构字段（不要复制用户原文或凭据到仓库、报告或任务卡）。',
    `3. 预期结论：confirmed=${verification.confirmed}，verdict=${verification.verdict}。`,
    '',
    '## 修复方向与排查建议',
    '',
    `- 方向：${req.direction}`,
    `- 代码建议：${codeAdvice(req.evidence?.code || req.code)}`,
    '',
    '## 脱敏日志证据',
    '',
    `- 告警代码：${req.evidence?.code || req.code}`,
    `- 签名：${req.evidence?.signature || '—'}`,
    `- 聚合计数：${req.evidence?.count ?? '—'}`,
    `- 最近事件时间：${req.evidence?.eventTs || '—'}`,
    `- 日期：${req.evidence?.date || today}`,
    '',
    '| 文件 | 行 | 类型 | 事件时间 |',
    '|---|---:|---|---|',
    ...refRows,
    '',
    '## 验收清单（可执行、可验证）',
    '',
    '- [ ] 仅保留必要的可执行检查项：优先复用现有测试/门禁/命令，无必要新增时写明复用项或理由，不重复造检查',
    '- [ ] 全部列出的检查项均已实际运行并留有真实输出/退出码/通过数；没跑过的不算验证，未运行项不得勾选完成',
    '- [ ] 根因已定位并有可复现证据（修复前失败/告警的原始输出或退出码）',
    '- [ ] 负对照：基线失败 → 修复后通过（verdict=meaningful）',
    '- [ ] 定向测试、全量 `npm run test:all`、`npm run check:all`、`node test/package-e2e.mjs`、`node scripts/check-private-data.mjs` 全部通过',
    '- [ ] 版本说明直接陈述改动，四语 README 对齐，无旧版本对比套话',
    '- [ ] 未引入用户原文、凭据或本机路径',
    '',
    '## 完成记录',
    '',
    '- 修复版本：待填写',
    '- 提交：待填写',
    '- 检查项实际执行结果（命令/输出摘要/退出码）：待填写（未运行=未验证）',
    '- 完成时间：待填写',
    '- resolvedBy：待填写',
    '',
  ].join('\n')
}

for (const req of active) {
  const verification = verifyRequirement(req, { home, now })
  const before = JSON.stringify(req)
  if (verification.confirmed) {
    req.scopeDecision = 'next-version'
    req.confirmed = true
    req.deferReason = null
    nextVersion.push({ id: req.id, key: req.key, severity: req.severity, code: req.evidence?.code || req.code, occurrences: req.occurrences || 1, taskFile: `tasks/repair-${req.id}.md` })
  } else {
    req.scopeDecision = 'pending_confirmation'
    req.status = 'pending_confirmation'
    req.confirmed = false
    req.deferredUntil = tomorrow(today)
    req.deferReason = verification.verdict
    deferred.push({ id: req.id, key: req.key, severity: req.severity, code: req.evidence?.code || req.code, verdict: verification.verdict, deferredUntil: req.deferredUntil, taskFile: `tasks/repair-${req.id}.md` })
  }
  req.lastVerifiedAt = verification.checkedAt
  const taskRel = `tasks/repair-${req.id}.md`
  const taskFile = path.join(workspace, taskRel)
  let previous = null
  try { previous = fs.readFileSync(taskFile, 'utf8') } catch { previous = null }
  const content = renderTask(req, verification)
  if (previous !== content) {
    req.taskFile = taskRel
    req.taskRevision = (req.taskRevision || 0) + 1
    req.taskGeneratedAt = generatedAt
    req.taskVerifiedAt = verification.checkedAt
    // 修订号变化后重新渲染，保证任务卡内修订号与 state 一致
    const finalContent = renderTask(req, verification)
    if (!dryRun) { ensureDir(tasksDir); fs.writeFileSync(taskFile, finalContent) }
    changed++
  } else {
    unchanged++
  }
  if (JSON.stringify(req) !== before) stateChanged = true
  tasks.push({ id: req.id, scopeDecision: req.scopeDecision, taskFile: taskRel, verdict: verification.verdict, confirmed: verification.confirmed })
}

let indexWritten = false
if (pendingAll.length && !dryRun) {
  ensureDir(tasksDir)
  const confirmedList = (state.requirements.next || []).filter(r => r.status !== 'done' && r.scopeDecision === 'next-version')
  const pendingList = (state.requirements.next || []).filter(r => r.status !== 'done' && r.scopeDecision === 'pending_confirmation')
  const lineFor = (r) => `- [${r.severity}] ${r.id}：${r.title}（key: \`${r.key}\`，出现 ${r.occurrences || 1} 次，任务卡 \`tasks/repair-${r.id}.md\`${r.deferredUntil ? `，顺延至 ${r.deferredUntil}` : ''}）`
  const indexContent = [
    `# 修复任务索引（${today}）`,
    '',
    '## 下一版本优化范围（已确认）',
    '',
    ...(confirmedList.length ? confirmedList.map(lineFor) : ['（无）']),
    '',
    '## 待确认（次日再核验）',
    '',
    ...(pendingList.length ? pendingList.map(lineFor) : ['（无）']),
    '',
    `生成时间：${generatedAt}`,
    '',
  ].join('\n')
  fs.writeFileSync(indexFile, indexContent)
  indexWritten = true
}

if (stateChanged && !dryRun) writeState(state)

const output = {
  ok: true,
  dryRun,
  date: today,
  generatedAt,
  pending: pendingAll.length,
  nextVersion,
  deferred,
  tasks,
  changed,
  unchanged,
  indexFile: indexWritten ? 'tasks/index.md' : null,
}
process.stdout.write(JSON.stringify(output, null, 2) + '\n')
