#!/usr/bin/env node
/**
 * Carlos Flywheel｜发布后效果复盘
 *
 * 复用次日 state.daily[date].logReview（不重读日志、不动 sentinel 游标）。
 * 归因：按 installedAt 区间；排除 test:true；比较速率/计数并给 verdict：
 *   effective | ineffective | inconclusive
 *
 * 用法：
 *   node core/post-release-review.mjs [--date YYYY-MM-DD] [--workspace DIR] [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readState, updateState, writeJsonAtomic, writeTextAtomic, shanghaiDate, nowIso, redactText, readJsonSafe } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { workspace: DEFAULT_WORKSPACE, date: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workspace') out.workspace = argv[++i];
    else if (a === '--date') out.date = argv[++i];
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--help' || a === '-h') { console.log('运行 carlos-flywheel --help 查看全局命令，或 carlos-flywheel <命令> --help 查看子命令用法'); process.exit(0); }
    else { console.error('Unknown argument: ' + a); process.exit(2); }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const today = args.date || shanghaiDate();
let state;
try { state = readState(args.workspace); } catch (e) { console.error('state.json invalid: ' + e.message); process.exit(1); }

const reviews = { ...((state.postRelease && state.postRelease.reviews) || {}) };
const results = [];
const updates = {};

// 自动登记：已批准但尚未登记复盘的版本（补全 expectedEffect/installedAt/dueDate）
for (const [d, day] of Object.entries(state.daily || {})) {
  for (const v of (Array.isArray(day.approvedVersions) ? day.approvedVersions : [])) {
    if (reviews[String(v)]) continue;
    const prep = day.prepared && day.prepared.version === String(v) ? day.prepared : (state.prepared && state.prepared.version === String(v) ? state.prepared : null);
    if (!prep || !prep.expectedEffect) continue; // 无 expectedEffect 的历史版本不自动补登，避免虚假结论
    const installedAt = prep.installedAt || new Date().toISOString();
    const dueDate = shanghaiDate(new Date(Date.parse(installedAt) + 86400000));
    reviews[String(v)] = { status: 'pending', installedAt, dueDate, expectedEffect: (prep && prep.expectedEffect) || null, registeredAt: nowIso(), autoRegistered: true };
    updates[String(v)] = reviews[String(v)];
  }
}

function signalCountFromLogReview(logReview, signal) {
  if (!logReview || logReview.used === false || logReview.status === 'skipped') return null;
  const hints = Array.isArray(logReview.candidateHints) ? logReview.candidateHints : [];
  const hit = hints.find((h) => h && (h.signal === signal || h.code === signal));
  if (hit && Number.isFinite(Number(hit.count))) return Number(hit.count);
  // 兼容 counts 聚合
  const counts = logReview.counts || {};
  if (Number.isFinite(Number(counts[signal]))) return Number(counts[signal]);
  return null;
}

for (const [version, r] of Object.entries(reviews)) {
  if (!r || r.postReview && r.postReview.status === 'done') continue;
  const exp = r.expectedEffect || null;
  const dueDate = r.dueDate || (r.installedAt ? shanghaiDate(new Date(Date.parse(r.installedAt) + 86400000)) : null);
  if (dueDate && dueDate > today) { results.push({ version, status: 'pending', verdict: 'inconclusive', reason: 'dueDate 未到' }); continue; }
  if (!exp || !exp.signal) { results.push({ version, status: 'done', verdict: 'inconclusive', reason: '缺少 expectedEffect' }); updates[version] = { ...r, postReview: { status: 'done', checkedAt: nowIso(), verdict: 'inconclusive', reason: '缺少 expectedEffect' } }; continue; }
  const lr = (state.daily && state.daily[today] && state.daily[today].logReview) || null;
  const afterCount = signalCountFromLogReview(lr, exp.signal);
  const baseline = Number(exp.baselineCount);
  let verdict = 'inconclusive';
  let reason = '';
  if (!lr || lr.used === false || lr.status === 'skipped') { reason = '当日日志复盘缺失或未使用'; }
  else if (!Number.isFinite(baseline) || baseline < 5) { reason = '基线样本不足（<5）'; }
  else if (afterCount == null) { reason = '信号未在 logReview 中出现'; }
  else {
    const guard = lr.counts && lr.counts.blocked != null ? Number(lr.counts.blocked) : null;
    const guardUp = guard != null && baseline != null && guard > baseline * 1.5;
    if (afterCount < baseline && !guardUp) { verdict = 'effective'; reason = `信号 ${exp.signal} 从 ${baseline} 降至 ${afterCount}`; }
    else if (afterCount >= baseline) { verdict = 'ineffective'; reason = `信号 ${exp.signal} 未下降（${baseline} → ${afterCount}）`; }
    else { verdict = 'inconclusive'; reason = '护栏信号上升，无法确认净收益'; }
  }
  const postReview = { status: 'done', checkedAt: nowIso(), signal: exp.signal, baselineCount: Number.isFinite(baseline) ? baseline : null, afterCount, verdict, reason: redactText(reason, 160), evidenceDate: today };
  results.push({ version, ...postReview });
  updates[version] = { ...r, postReview };
}

const outFile = path.join(args.workspace, 'reviews', `${today}-post-release.json`);
const mdFile = path.join(args.workspace, 'reviews', `${today}-post-release.md`);
const learningErrors = [];
if (!args.dryRun) {
  for (const r of results) {
    if (r.verdict === 'ineffective' && r.version) {
      try {
        execFileSync(process.execPath, [path.join(__dirname, 'learnings.mjs'), 'add', '--type', 'ineffective-change', '--version', String(r.version), '--summary', `发布后复盘 ineffective：${r.reason || ''}`.slice(0, 200), '--evidence', `reviews/${today}-post-release.json`, '--workspace', args.workspace], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
      } catch (e) {
        learningErrors.push({ version: String(r.version), code: 'LEARNINGS_ADD_FAILED', message: redactText(String(e.stderr || e.message || e).trim(), 200), exitCode: typeof e.status === 'number' ? e.status : null });
      }
    }
  }
}
const out = { ok: learningErrors.length === 0, date: today, generatedAt: nowIso(), results, ...(learningErrors.length ? { learningErrors } : {}) };
if (!args.dryRun) {
  writeJsonAtomic(outFile, out);
  const md = [`# 发布后效果复盘 ${today}`, '', `- 生成时间：${nowIso()}`, `- 条目数：${results.length}`, '', '| 版本 | 状态 | 结论 | 说明 |', '|---|---|---|---|', ...results.map((r) => `| ${r.version} | ${r.status || '-'} | ${r.verdict || '-'} | ${String(r.reason || '').replace(/\|/g, '\\|')} |`), '', '> ineffective 已自动写入经验库；pending/inconclusive 次日 07:00 重试；结论供候选池 N 分与周报使用。', ''].join('\n');
  writeTextAtomic(mdFile, md);
  try {
    updateState(args.workspace, (s) => {
      s.postRelease = s.postRelease || { lastRunAt: null, reviews: {}, lastConclusions: [] };
      s.postRelease.lastRunAt = nowIso();
      s.postRelease.reviews = { ...(s.postRelease.reviews || {}), ...updates };
      s.postRelease.lastConclusions = results;
      if (learningErrors.length) s.postRelease.lastLearningErrors = learningErrors;
    });
  } catch (e) {
    out.stateUpdateError = { code: 'POST_RELEASE_STATE_FAILED', message: redactText(String(e.message || e), 160) };
    out.ok = false;
  }
}
if (learningErrors.length) process.exitCode = 1;
console.log(JSON.stringify({ ...out, file: args.dryRun ? null : outFile, mdFile: args.dryRun ? null : mdFile }, null, 2));
