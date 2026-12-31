#!/usr/bin/env node
/**
 * 自动开发｜独立复核记录（P1，写的不审、审的不写）
 * 用法：
 *   node scripts/review-precheck.mjs record --version <v> --reviewer <name/model> --implementer <name/model> --verdict PASS|FAIL [--notes <text>] [--workspace DIR]
 *   node scripts/review-precheck.mjs check --version <v> [--workspace DIR]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomic, writeTextAtomic, shanghaiDate, redactText, nowIso, readJsonSafe } from './state-io.mjs';
import { addCase } from './auto-dev-casebook.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
function parse(argv) {
  const o = { _: [], workspace: DEFAULT_WS, repo: process.env.CARLOS_FLYWHEEL_REPO || null, version: null, reviewer: null, implementer: null, reviewerModel: null, implementerModel: null, verdict: null, notes: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { o._.push(a); continue; }
    if (a === '--workspace') o.workspace = argv[++i];
    else if (a === '--repo') o.repo = argv[++i];
    else if (a === '--version') o.version = argv[++i];
    else if (a === '--reviewer-model') o.reviewerModel = argv[++i];
    else if (a === '--implementer-model') o.implementerModel = argv[++i];
    else if (a === '--reviewer') o.reviewer = argv[++i];
    else if (a === '--implementer') o.implementer = argv[++i];
    else if (a === '--verdict') o.verdict = argv[++i];
    else if (a === '--notes') o.notes = argv[++i];
  }
  return o;
}
const args = parse(process.argv.slice(2));
const cmd = args._[0];
const reviewJson = (v) => path.join(args.workspace, 'reviews', `${v}-review.json`);
const reviewMd = (v) => path.join(args.workspace, 'reviews', `${v}-review.md`);

if (cmd === 'record') {
  if (!args.version || !args.reviewer || !args.implementer || !['PASS', 'FAIL'].includes(args.verdict)) { console.error('record requires --version --reviewer --implementer --verdict PASS|FAIL'); process.exit(2); }
  if (String(args.reviewer).toLowerCase() === String(args.implementer).toLowerCase()) { console.error('reviewer 不能与 implementer 相同（写的不审、审的不写）'); process.exit(2); }
  if (args.reviewerModel && args.implementerModel && String(args.reviewerModel).toLowerCase() === String(args.implementerModel).toLowerCase()) { console.error('reviewerModel 不能与 implementerModel 相同（独立上下文/模型）'); process.exit(2); }
  const rec = { schema: 1, version: args.version, reviewer: args.reviewer, implementer: args.implementer, reviewerModel: args.reviewerModel || null, implementerModel: args.implementerModel || null, verdict: args.verdict, notes: redactText(args.notes || '', 400), at: nowIso(), date: shanghaiDate() };
  writeJsonAtomic(reviewJson(args.version), rec);
  writeTextAtomic(reviewMd(args.version), [`# 独立复核记录 ${args.version}`, '', `- 时间：${rec.at}`, `- 复核者：${rec.reviewer}`, `- 实现者：${rec.implementer}`, `- 结论：${rec.verdict}`, '', '## 备注', '', rec.notes || '（无）', ''].join('\n'));
  let casebook = null;
  let casebookWarning = null;
  if (args.verdict === 'FAIL') {
    const rel = `reviews/${args.version}-review.json`;
    try {
      const caseRes = addCase({
        category: 'review-failure',
        source: 'review-precheck:FAIL',
        phenomenon: `review FAIL ${args.version}: ${rec.notes || ''}`,
        signature: `review-failure:${args.version}`,
        context: { version: args.version, date: rec.date, reportFile: rel, reviewer: rec.reviewer, implementer: rec.implementer },
        evidence: rel,
      }, { workspace: args.workspace });
      if (caseRes && caseRes.ok) {
        casebook = { id: caseRes.case.id, created: caseRes.created === true, updated: caseRes.updated === true };
      } else {
        casebookWarning = `${(caseRes && caseRes.code) || 'CASEBOOK_ERROR'}: ${(caseRes && caseRes.reason) || '案例记录失败'}`;
      }
    } catch (e) {
      casebookWarning = 'CASEBOOK_ERROR: ' + (e && e.message ? e.message : String(e));
    }
  }
  const out = { ok: true, review: rec, file: `reviews/${args.version}-review.json` };
  if (casebook) out.casebook = casebook;
  else if (casebookWarning) out.casebook_warning = redactText(casebookWarning, 240);
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'check') {
  if (!args.version) { console.error('check requires --version'); process.exit(2); }
  const rec = readJsonSafe(reviewJson(args.version), null);
  if (!rec) { console.log(JSON.stringify({ ok: false, code: 'REVIEW_MISSING', version: args.version }, null, 2)); process.exit(1); }
  const ok = rec.verdict === 'PASS' && String(rec.reviewer).toLowerCase() !== String(rec.implementer).toLowerCase();
  console.log(JSON.stringify({ ok, version: args.version, review: rec }, null, 2));
  process.exit(ok ? 0 : 1);
} else if (cmd === 'packet') {
  if (!args.version) { console.error('packet requires --version'); process.exit(2); }
  if (!args.repo) { console.error('packet requires --repo or CARLOS_FLYWHEEL_REPO'); process.exit(2); }
  const git = (a) => { try { return execFileSync('git', a, { cwd: args.repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return '(git failed: ' + String(e.message).slice(0, 80) + ')'; } };
  const st = readJsonSafe(path.join(args.workspace, 'state.json'), null);
  const prepared = st && st.prepared && String(st.prepared.version) === String(args.version) ? st.prepared : null;
  const commits = prepared && Array.isArray(prepared.commits) ? prepared.commits.filter(Boolean).map(String) : [];
  let base = commits.length ? `${commits[0]}^` : 'HEAD~1';
  const baseResolved = git(['rev-parse', '--verify', base]);
  if (!/^[0-9a-f]{7,40}$/i.test(baseResolved)) base = 'HEAD~1';
  const range = `${base}..HEAD`;
  const stat = git(['diff', '--stat', range]);
  const files = git(['diff', '--name-only', range]);
  const log = git(['log', range, '--oneline']);
  const testLog = path.join(args.workspace, 'reviews', `${args.version}-full-test.log`);
  let testEvidence = '（未找到 reviews/' + args.version + '-full-test.log）';
  try {
    const stLog = fs.statSync(testLog);
    if (stLog.isFile()) testEvidence = `reviews/${args.version}-full-test.log（${stLog.size} 字节）`;
  } catch { /* no full-test log yet */ }
  const md = [`# 独立复核材料包 ${args.version}`, '', `- 生成时间：${nowIso()}`, `- 仓库：${args.repo}`, `- HEAD：${git(['rev-parse', '--short', 'HEAD'])}`, `- 复核范围：${range}`, `- prepared.commits：${commits.join(', ') || '未记录'}`, `- 全量测试证据：${testEvidence}`, '', '## 复核范围提交', '', '```', log, '```', '', '## 改动文件', '', '```', files, '```', '', '## Diff 统计', '', '```', stat, '```', '', '## 复核清单（逐项确认）', '', '- [ ] 改动只在授权范围，无越界/无公版改动', '- [ ] 无新增联网/遥测/权限（或已获用户批准）', '- [ ] 定向测试 + 全量回归通过，负对照 meaningful', '- [ ] 构建 BLOCK=0/WARN=0，安装一致性核对通过', '- [ ] releaseNotes 直接陈述改动，无旧版本对比套话', '- [ ] 规格文件与 expectedEffect 已记录', '', '> 复核者需与实现者上下文/模型不同（写的不审、审的不写），结论用 `review-precheck.mjs record` 记录。', ''].join('\n');
  writeTextAtomic(path.join(args.workspace, 'reviews', `${args.version}-review-packet.md`), md);
  console.log(JSON.stringify({ ok: true, version: args.version, file: `reviews/${args.version}-review-packet.md` }, null, 2));
} else {
  console.error('Unknown command. Use packet|record|check'); process.exit(2);
}
