#!/usr/bin/env node
/**
 * 自动开发｜周度健康报告（P1，本地 JSONL，无遥测）
 * 用法：node scripts/weekly-health.mjs [--date YYYY-MM-DD] [--days 7] [--workspace DIR] [--repo DIR] [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readState, writeJsonAtomic, writeTextAtomic, shanghaiDate, nowIso } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
function parse(argv) {
  const o = { workspace: DEFAULT_WS, repo: process.env.CARLOS_FLYWHEEL_REPO || null, date: null, days: 7, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace') o.workspace = argv[++i];
    else if (a === '--repo') o.repo = argv[++i];
    else if (a === '--date') o.date = argv[++i];
    else if (a === '--days') o.days = Number(argv[++i]);
    else if (a === '--dry-run') o.dryRun = true;
  }
  return o;
}
const args = parse(process.argv.slice(2));
const today = args.date || shanghaiDate();
const days = Number.isFinite(args.days) && args.days > 0 ? args.days : 7;
const cutoffMs = Date.now() - days * 86400000;

let state = {};
try { state = readState(args.workspace); } catch { /* ignore */ }

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}

// 版本与审核
const versionPolicy = (() => { try { return args.repo ? JSON.parse(fs.readFileSync(path.join(args.repo, 'docs/version-policy.json'), 'utf8')) : { published: [] }; } catch { return { published: [] }; } })();
const published = (versionPolicy.published || []).filter((p) => (Date.parse(p.approvedAt) || 0) >= cutoffMs);
const dailyEntries = Object.entries(state.daily || {}).filter(([d]) => (Date.parse(d + 'T00:00:00+08:00') || 0) >= cutoffMs);
let submitted = 0, approved = 0, rejected = 0;
for (const [, v] of dailyEntries) { submitted += Number(v.submitted || 0); approved += Number(v.approved || 0); rejected += Number(v.rejected || 0); }
const approvalRate = submitted > 0 ? Number((approved / submitted).toFixed(3)) : null;

// 运行耗时（runs.jsonl）
const runs = readJsonl(path.join(args.workspace, 'runs.jsonl')).filter((r) => (Date.parse(r.ts) || 0) >= cutoffMs);
const runStarts = new Map(), runEnds = new Map();
for (const r of runs) {
  if (r.event === 'start') runStarts.set(r.runId, Date.parse(r.ts));
  if (r.event === 'finish') runEnds.set(r.runId, Date.parse(r.ts));
}
const durations = [];
for (const [id, s] of runStarts) { const e = runEnds.get(id); if (Number.isFinite(e) && e >= s) durations.push(e - s); }
const avgRunMinutes = durations.length ? Number((durations.reduce((a, b) => a + b, 0) / durations.length / 60000).toFixed(1)) : null;
const reportsDir = path.join(args.workspace, 'reports');
const testSteps = runs.filter((r) => r.event === 'step' && r.name === 'test' && r.status === 'ok' && Number.isFinite(Number(r.durationMs)));
const testDurations = testSteps.map((r) => Number(r.durationMs));
let fullTestMinutes = testDurations.length ? Number((testDurations.reduce((a, b) => a + b, 0) / testDurations.length / 60000).toFixed(1)) : null;
if (fullTestMinutes == null && fs.existsSync(reportsDir)) {
  const vals = [];
  for (const f of fs.readdirSync(reportsDir).filter((x) => x.endsWith('.md'))) {
    const txt = fs.readFileSync(path.join(reportsDir, f), 'utf8');
    const m = /全量[^\n]*?(\d+(?:\.\d+)?)s/.exec(txt);
    if (m) vals.push(Number(m[1]));
  }
  if (vals.length) fullTestMinutes = Number((vals.reduce((a, b) => a + b, 0) / vals.length / 60).toFixed(1));
}
const costEvents = runs.filter((r) => r.event === 'cost' || (!r.event && (Number.isFinite(Number(r.cost)) || Number.isFinite(Number(r.tokens)))));
const totalCost = costEvents.length ? Number(costEvents.reduce((a, r) => a + (Number(r.cost) || 0), 0).toFixed(4)) : null;
const totalTokens = costEvents.length ? costEvents.reduce((a, r) => a + (Number(r.tokens) || 0), 0) : null;

// 经验库
const learnings = readJsonl(path.join(args.workspace, 'learnings.jsonl')).filter((l) => (Date.parse(l.ts) || 0) >= cutoffMs);
const byType = {};
for (const l of learnings) byType[l.type] = (byType[l.type] || 0) + 1;
const ineffective = learnings.filter((l) => l.type === 'ineffective-change').length;
const rejectReasons = learnings.filter((l) => l.type === 'market-rejection').map((l) => l.summary).slice(-10);
// 候选命中率：窗口内 prepared 版本数 vs 审核通过数（无 prepared 记录时为 null）
let preparedTotal = 0;
for (const [, v] of dailyEntries) preparedTotal += Array.isArray(v.preparedVersions) ? v.preparedVersions.length : 0;
const candidateHitRate = preparedTotal > 0 ? Number((approved / preparedTotal).toFixed(3)) : null;

// 需求队列健康（借鉴社区反馈：自动入队系统易出现队列膨胀、简单项先做导致大需求“饿死”）
const STARVE_DAYS = 7;
const openReqs = (state.requirements && Array.isArray(state.requirements.next) ? state.requirements.next : []).filter((r) => r && r.status !== 'done');
const nowMs = Date.now();
const reqAges = openReqs.map((r) => ({ id: r.id, severity: r.severity || null, ageDays: Number.isFinite(Date.parse(r.addedAt)) ? Number(((nowMs - Date.parse(r.addedAt)) / 86400000).toFixed(1)) : null }));
const starving = reqAges.filter((r) => r.ageDays != null && r.ageDays >= STARVE_DAYS).sort((a, b) => b.ageDays - a.ageDays);
const addedInWindow = openReqs.filter((r) => (Date.parse(r.addedAt) || 0) >= cutoffMs).length;
const doneInWindow = (state.requirements && Array.isArray(state.requirements.history) ? state.requirements.history : []).filter((r) => (Date.parse(r.resolvedAt || r.doneAt || r.updatedAt) || 0) >= cutoffMs).length;
const queue = { open: openReqs.length, addedInWindow, doneInWindow, oldestAgeDays: reqAges.reduce((m, r) => (r.ageDays != null && r.ageDays > m ? r.ageDays : m), 0), starvingThresholdDays: STARVE_DAYS, starving: starving.slice(0, 10) };

// 发布后效果复盘汇总
const postReviews = state.postRelease && state.postRelease.reviews && typeof state.postRelease.reviews === 'object' ? state.postRelease.reviews : {};
const postRelease = { total: 0, effective: 0, ineffective: 0, inconclusive: 0, pending: 0, recent: [] };
for (const [version, r] of Object.entries(postReviews)) {
  postRelease.total++;
  const v = r && r.postReview && r.postReview.verdict;
  if (r && r.status === 'pending' && !v) postRelease.pending++;
  else if (v && postRelease[v] !== undefined) postRelease[v]++;
  else postRelease.inconclusive++;
  if (postRelease.recent.length < 5) postRelease.recent.push({ version, verdict: v || (r && r.status === 'pending' ? 'pending' : 'inconclusive'), reason: r && r.postReview ? r.postReview.reason || null : null });
}

// 报告数
let reportCount = 0;
if (fs.existsSync(reportsDir)) reportCount = fs.readdirSync(reportsDir).filter((f) => f.endsWith('.md')).length;

const summary = {
  ok: true, date: today, windowDays: days, generatedAt: nowIso(),
  versions: { publishedInWindow: published.length, published: published.map((p) => p.version), submitted, approved, rejected, approvalRate },
  runs: { starts: runStarts.size, finished: runEnds.size, avgDurationMinutes: avgRunMinutes, fullTestMinutes, fullTestRuns: testDurations.length },
  candidateHitRate: { preparedTotal, approved, rate: candidateHitRate },
  cost: { totalCost, totalTokens, events: costEvents.length, note: costEvents.length ? '' : 'runs.jsonl 无 cost/tokens 字段时返回 null' },
  learnings: { total: learnings.length, byType, open: learnings.filter((l) => l.status === 'open').length, ineffective, rejectReasons },
  postRelease,
  reports: { total: reportCount },
  queue,
  boundary: '本地聚合；不联网、不上报、不输出用户原文/凭据',
};
const md = [
  `# 自动开发周度健康报告（${today}）`, '',
  `- 统计窗口：最近 ${days} 天`,
  `- 审核通过：${approved} / 提交 ${submitted}（通过率 ${approvalRate == null ? 'N/A' : approvalRate}）`,
  `- 市场已发布记录（窗口内）：${published.length}（${published.map((p) => p.version).join(', ') || '无'}）`,
  `- 驳回：${rejected}；经验库新增 ${learnings.length} 条（${Object.entries(byType).map(([k, v]) => `${k}=${v}`).join('，') || '无'}）`,
  `- 运行平均耗时：${avgRunMinutes == null ? 'N/A' : avgRunMinutes + ' 分钟'}（完成 ${runEnds.size} 次）；全量测试平均：${fullTestMinutes == null ? 'N/A' : fullTestMinutes + ' 分钟'}（${testDurations.length} 次）`,
  `- 候选命中率：${candidateHitRate == null ? 'N/A' : candidateHitRate + '（' + approved + '/' + preparedTotal + '）'}`,
  `- 驳回原因：${rejectReasons.length ? rejectReasons.join('；') : '无 market-rejection 记录'}`,
  `- 成本/token：${totalCost == null ? 'N/A（runs.jsonl 未记录）' : totalCost + ' / ' + totalTokens}`,
  `- 无效改动记录：${ineffective} 条`,
  `- 发布后复盘：${postRelease.total} 条（effective ${postRelease.effective} / ineffective ${postRelease.ineffective} / inconclusive ${postRelease.inconclusive} / pending ${postRelease.pending}）`,
  `- 报告文件：${reportCount} 份`,
  `- 需求队列：未完成 ${queue.open}；窗口内新增 ${addedInWindow} / 完成 ${doneInWindow}；最久等待 ${queue.oldestAgeDays} 天；超过 ${STARVE_DAYS} 天未处理 ${starving.length} 条`,
  '', '## 下一步建议', '',
  starving.length > 0 ? `- 存在 ${starving.length} 条需求等待超过 ${STARVE_DAYS} 天（${starving.slice(0, 3).map((r) => r.id).join(', ')}）：下次 09:30 研究节点优先评估，确认价值后排期或明确关闭，避免被小任务长期挤占。` : '- 无长期积压需求。',
  addedInWindow > doneInWindow * 2 && addedInWindow >= 5 ? `- 新增速度（${addedInWindow}）明显快于完成速度（${doneInWindow}）：检查哨兵/计划扫描的入队去重与准入阈值，防止队列膨胀。` : '- 入队与完成速度基本匹配。',
  ineffective > 0 ? '- 存在 ineffective 改动：优先复盘并降低同类方向 N 分。' : '- 无无效改动记录。',
  rejected > 0 ? '- 存在驳回：检查经验库 market-rejection 并核对熔断口径。' : '- 无驳回记录。',
  '', `> 生成时间：${nowIso()}；仅本地聚合，无遥测。`,
].join('\n') + '\n';
const outFile = path.join(args.workspace, 'reports', `weekly-health-${today}.md`);
const jsonFile = path.join(args.workspace, 'reviews', `weekly-health-${today}.json`);
if (!args.dryRun) {
  writeTextAtomic(outFile, md);
  writeJsonAtomic(jsonFile, summary);
}
console.log(JSON.stringify({ ...summary, file: args.dryRun ? null : outFile, jsonFile: args.dryRun ? null : jsonFile }, null, 2));
