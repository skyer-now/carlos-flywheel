#!/usr/bin/env node
/**
 * 自动开发｜失败自愈分诊（P1，借鉴 aiheal/Self-HealOps：内部可逆失败自动分诊并下发，市场驳回等对外不可逆事项保留一次确认并给推荐默认）
 * 用法：node scripts/failure-triage.mjs --source reject|test|gate|env --text <text> | --file <path> [--workspace DIR]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic, writeTextAtomic, shanghaiDate, redactText, nowIso } from './state-io.mjs';
import { addCase } from './auto-dev-casebook.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
let ws = DEFAULT_WS, source = 'reject', text = '', file = null, latest = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--workspace') ws = argv[++i];
  else if (argv[i] === '--source') source = argv[++i];
  else if (argv[i] === '--text') text = argv[++i] || '';
  else if (argv[i] === '--file') file = argv[++i];
  else if (argv[i] === '--latest') latest = true;
}
if (latest) {
  const dir = path.join(ws, 'reports');
  if (fs.existsSync(dir)) {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    if (files.length) file = path.join(dir, files[0].f);
  }
}
if (file) { try { text = fs.readFileSync(file, 'utf8'); } catch { console.log(JSON.stringify({ ok: false, code: 'FILE_UNREADABLE' })); process.exit(1); } }
const clean = redactText(text, 800);
const full = redactText(text, 20000);
const probe = full.replace(/0\s*失败/g, '').replace(/BLOCK=0|WARN=0/g, '');
const approvedOnly = /审核通过|approved|reviewStatus\s*=\s*approved/i.test(full) && !/驳回原因|失败原因|AssertionError|审核不通过/.test(full);
const categories = [
  { id: 'no-failure', re: /$^/, next: '未检测到失败信号，无需分诊' },
  { id: 'market-rejection', re: /驳回|拒绝|reject|违规|审核不通过|not approved/i, next: '读取驳回原因，写入经验库 market-rejection；单次驳回即熔断，保留一次用户确认并给推荐默认做法' },
  { id: 'test-failure', re: /AssertionError|fail|失败|not ok|exitCode\s*=\s*[1-9]/i, next: '按失败用例定位；先补回归/负对照，再修实现；不要跳过测试' },
  { id: 'gate-failure', re: /BLOCK\s*=\s*[1-9]|presubmit.*(fail|blocked)|blockers\s*=\s*\[[^\]]+\]/i, next: '先修复提审门禁阻断项，复跑 presubmit-gate 与 check' },
  { id: 'env-failure', re: /ENOENT|ECONN|timeout|权限|permission|not found|找不到/i, next: '先确认环境/路径/权限，不当作代码缺陷；自动记录并下一窗口重试' },
];
const hit = approvedOnly ? categories[0] : (categories.slice(1).find((c) => c.re.test(probe)) || { id: 'unknown', next: '自动收集补充证据并安排诊断/交叉复核，先不重复原方法、不直接提交；只有确认是外部或方向性变化才问用户' });
const id = 'TR-' + crypto.createHash('sha1').update(source + '|' + clean.slice(0, 200)).digest('hex').slice(0, 8);
const fixes = {
  'market-rejection': ['读取驳回原因并写入经验库 market-rejection', '保留现场与证据，不立即重提同版本；先做根因修复并升版本', '由用户确认是否重置熔断及下一窗口提审（同时提供推荐默认做法）'],
  'test-failure': ['运行受影响测试定位失败断言', '补负对照证明测试可失败', '修复实现后重跑定向 + 全量回归'],
  'gate-failure': ['运行 node scripts/presubmit-gate.mjs .plugin-build/carlos-flow', '修复 BLOCK 项后重跑 build-plugin'],
  'env-failure': ['检查路径/权限/环境依赖', '自动记录并下一窗口重试；只有确认是外部不可逆变化才问用户'],
  'no-failure': [],
  unknown: ['补充日志/报告证据并定位根因', '安排一次独立诊断或交叉复核，换一种验证/排查方法，不重复原失败操作', '修复后先定向回归、再负对照与全量回归，最后由审查记录证据'],
};
const autoApproved = ['test-failure', 'gate-failure', 'env-failure', 'no-failure', 'unknown'].includes(hit.id);
const recommendedDefault = hit.id === 'market-rejection'
  ? '保留当前现场与证据，先读取驳回原因并写入经验库；不立即重提同版本，先做根因修复并升版本；推荐先修复并完成独立复评，再由用户决定是否重置熔断及下一可用窗口提审'
  : null;
const record = {
  id, ts: nowIso(), date: shanghaiDate(), source, category: hit.id, next: hit.next,
  suggestedFix: fixes[hit.id] || fixes.unknown, summary: clean.slice(0, 200),
  evidence: file ? path.basename(file) : 'inline',
  autoApproved,
  approvalMode: autoApproved ? 'auto' : 'human',
  dispatch: hit.id === 'market-rejection' ? 'hold-for-user' : (hit.id === 'unknown' ? 'auto-diagnostic-queue' : (autoApproved ? 'auto-repair-queue' : 'hold-for-user')),
  requiresHumanConfirmation: !autoApproved,
  ...(recommendedDefault ? { recommendedDefault } : {}),
};
const fileOut = path.join(ws, 'reviews', `triage-${record.date}-${id}.json`);
writeJsonAtomic(fileOut, record);
const taskLines = [
  `# 失败分诊 ${id}`, '',
  `- 来源：${source}`,
  `- 分类：${hit.id}`,
  `- 建议下一步：${hit.next}`,
  `- 审批方式：${autoApproved ? (hit.id === 'unknown' ? '自动审批并下发诊断/交叉复核队列（内部可逆，不直接提交）' : '自动审批并下发修复队列') : '需人工确认后提交（对外不可逆/方向性红线）'}`,
  `- 需人工确认后提交：${autoApproved ? '否' : '是'}`,
  ...(recommendedDefault ? [`- 推荐默认做法：${recommendedDefault}`] : []),
  '', '## 建议修复方案', '',
  ...(record.suggestedFix.length ? record.suggestedFix.map((x, i) => `${i + 1}. ${x}`) : ['无需修复']),
  '', '## 脱敏摘要', '', clean.slice(0, 400), '',
];
writeTextAtomic(path.join(ws, 'tasks', `triage-${id}.md`), taskLines.join('\n'));
if (autoApproved) {
  const backlogFile = path.join(ws, 'backlog.md');
  let b = fs.existsSync(backlogFile) ? fs.readFileSync(backlogFile, 'utf8') : '';
  if (!b.includes(record.id)) {
    const section = '## 自动审批失败分诊（自动下发）';
    if (!b.includes(section)) b = b.trimEnd() + '\n\n' + section + '\n';
    b += `- [ ] **${hit.id}** \`${record.id}\`（${source}，${record.date}）：${hit.next}；任务卡 \`tasks/triage-${record.id}.md\`，${hit.id === 'unknown' ? '自动审批并进入诊断/交叉复核队列' : '自动审批并进入修复队列'}。\n`;
    fs.writeFileSync(backlogFile, b);
  }
}
const triageRel = `reviews/triage-${record.date}-${id}.json`;
let casebook = null;
let casebookWarning = null;
try {
  const caseRes = addCase({
    category: hit.id,
    source: `failure-triage:${source}`,
    phenomenon: clean.slice(0, 400),
    signature: `failure-triage:${hit.id}:${id}`,
    context: { date: record.date, reportFile: triageRel },
    evidence: triageRel,
  }, { workspace: ws });
  if (caseRes && caseRes.ok) {
    casebook = { id: caseRes.case.id, created: caseRes.created === true, updated: caseRes.updated === true };
  } else {
    casebookWarning = `${(caseRes && caseRes.code) || 'CASEBOOK_ERROR'}: ${(caseRes && caseRes.reason) || '案例记录失败'}`;
  }
} catch (e) {
  casebookWarning = 'CASEBOOK_ERROR: ' + (e && e.message ? e.message : String(e));
}
const output = { ok: true, record, file: triageRel };
if (casebook) output.casebook = casebook;
else if (casebookWarning) output.casebook_warning = redactText(casebookWarning, 240);
console.log(JSON.stringify(output, null, 2));
