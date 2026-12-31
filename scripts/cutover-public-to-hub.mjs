#!/usr/bin/env node
// 公版 Flywheel 切换前置检查与最终同步：
// - --check-ready：检查 legacy 今晚 22:00 收尾是否已完成（只读）
// - --apply：仅在收尾完成后执行最终 legacy→Flywheel 同步、verify 与只读冒烟；不改任何定时任务
// 定时任务入口切换由主会话在 --apply 成功后通过 cindy_scheduler 完成（见 docs/carlos-flow-public-migration.md）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCE_ROOT = path.resolve(__dirname, '..');
const FLYWHEEL_HOME = process.env.CARLOS_FLYWHEEL_HOME
  ? path.resolve(process.env.CARLOS_FLYWHEEL_HOME)
  : path.join(os.homedir(), '.carlos-flywheel');
const CLI = path.join(RESOURCE_ROOT, 'bin', 'carlos-flywheel.mjs');
const MIGRATE = path.join(__dirname, 'migrate-public-state.mjs');

function parseArgs(argv) {
  const out = { projectId: null, checkReady: false, apply: false, now: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') out.projectId = argv[++i] || null;
    else if (a === '--check-ready') out.checkReady = true;
    else if (a === '--apply') out.apply = true;
    else if (a === '--now') out.now = argv[++i] || null;
    else if (a === '--help' || a === '-h') {
      console.log('用法：node scripts/cutover-public-to-hub.mjs --project carlos-flow-public --check-ready | --apply [--now ISO]');
      process.exit(0);
    } else { console.error('未知参数：' + a); process.exit(2); }
  }
  return out;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function shanghaiParts(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return {
    date: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`,
    time: `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`,
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

const args = parseArgs(process.argv.slice(2));
const projectId = args.projectId || process.env.CARLOS_FLYWHEEL_PROJECT || 'carlos-flow-public';
const projectFile = path.join(FLYWHEEL_HOME, 'projects', `${projectId}.json`);
if (!fs.existsSync(projectFile)) { console.error('项目配置不存在：' + projectFile); process.exit(2); }
const cfg = readJson(projectFile);
const workspace = path.resolve(cfg.workspace);
const legacy = path.resolve(cfg.legacyWorkspace || cfg.legacy || '');
const legacyStateFile = path.join(legacy, 'state.json');
const hubStateFile = path.join(workspace, 'state.json');
if (!fs.existsSync(legacyStateFile)) { console.error('legacy state.json 不存在：' + legacyStateFile); process.exit(2); }

const now = args.now ? new Date(args.now) : new Date();
const parts = shanghaiParts(now);
const legacyState = readJson(legacyStateFile);
const day = legacyState.daily?.[parts.date] || null;
const reportCandidates = [
  path.join(legacy, 'reports', `${parts.date}-2200-report.md`),
  path.join(legacy, 'reports', `${parts.date}-2200.md`),
];
const reportFound = reportCandidates.filter((f) => fs.existsSync(f)).map((f) => path.relative(legacy, f).split(path.sep).join('/'));
// 收尾节点由 AI 写状态，字段名不固定：2026-12-29 起写的是 summary2200.{at,result}，仅在 result 为“完成”时认可。
const closedAt = day?.closedAt || day?.closed_at || (day?.summary2200?.result === '完成' ? day.summary2200.at : null) || null;
const after2200 = parts.minutes >= 22 * 60;
const blockers = [];
if (!after2200) blockers.push('before_22_00');
if (!closedAt) blockers.push('legacy_daily_closedAt_missing');
if (!reportFound.length) blockers.push('legacy_2200_report_missing');
const ready = blockers.length === 0;

const readiness = {
  ok: true,
  ready,
  date: parts.date,
  time: parts.time,
  projectId,
  workspace,
  legacyWorkspace: legacy,
  blockers,
  signals: {
    after2200,
    dailyClosedAt: closedAt,
    reportFound,
    legacyStateUpdatedAt: legacyState.updatedAt || legacyState.daily?.[parts.date]?.closedAt || null,
  },
};

if (args.checkReady && !args.apply) {
  console.log(JSON.stringify(readiness, null, 2));
  process.exit(0);
}

if (!args.apply) {
  console.log(JSON.stringify({ ...readiness, hint: '传入 --check-ready 或 --apply' }, null, 2));
  process.exit(0);
}
if (!ready) {
  console.log(JSON.stringify({ ...readiness, applied: false, reason: 'legacy_2200_not_finished' }, null, 2));
  process.exit(3);
}

function runJson(script, scriptArgs) {
  const r = spawnSync(process.execPath, [script, ...scriptArgs], {
    cwd: FLYWHEEL_HOME,
    encoding: 'utf8',
    env: { ...process.env, CARLOS_FLYWHEEL_HOME: FLYWHEEL_HOME },
    windowsHide: true,
    timeout: 120000,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* 保留原始输出 */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

const checks = [];
const migration = runJson(MIGRATE, ['--project', projectId, '--apply']);
checks.push({ name: 'migrate-state-and-assets', ok: migration.code === 0 && migration.json?.ok === true, code: migration.code });
const hubVerify = runJson(CLI, ['verify', '--project', projectId, '--json']);
checks.push({ name: 'hub-verify', ok: hubVerify.code === 0 && hubVerify.json?.ok === true, code: hubVerify.code });
const hubStatus = runJson(CLI, ['status', '--project', projectId, '--json']);
const hubCurrent = hubStatus.json?.state?.current?.version ?? null;
const hubPrepared = hubStatus.json?.state?.prepared?.status ?? null;
checks.push({
  name: 'hub-status-matches-legacy',
  ok: hubStatus.code === 0 && hubCurrent === (legacyState.current_version ?? null) && hubPrepared === (legacyState.prepared?.status ?? null),
  code: hubStatus.code,
});
const sentinelCheck = runJson(CLI, ['window-preflight', '--project', projectId, '--sentinel-check', '--node', '2200', '--date', parts.date]);
checks.push({ name: 'hub-sentinel-check-2200', ok: sentinelCheck.code === 0 && sentinelCheck.json?.ok === true, code: sentinelCheck.code });
const sentinelDry = runJson(CLI, ['sentinel', '--project', projectId, '--dry-run']);
checks.push({ name: 'hub-sentinel-dry-run', ok: sentinelDry.code === 0 && sentinelDry.json?.ok === true, code: sentinelDry.code });
const logReviewDry = runJson(CLI, ['log-review', '--project', projectId, '--dry-run']);
checks.push({ name: 'hub-log-review-dry-run', ok: logReviewDry.code === 0 && logReviewDry.json?.ok === true, code: logReviewDry.code });

const result = {
  ok: checks.every((c) => c.ok),
  applied: true,
  readiness,
  migration: migration.json ? {
    ok: migration.json.ok,
    backupDir: migration.json.backupDir,
    written: migration.json.written,
    verify: migration.json.verify,
  } : { error: (migration.stderr || migration.stdout || '').slice(0, 500) },
  checks,
  hubStateFile,
};
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
