#!/usr/bin/env node
// 把公版旧工作区（legacy）的当前状态与运行资产同步到 Carlos Flywheel 公版工作区。
// 默认只读检查（dry-run）；--apply 才写入，写入前完整备份 Flywheel 工作区。
// 安全边界：不修改 legacy 目录、不修改仓库、不改定时任务、不调用网络。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeState as writeHubState, withStateLock, schedulesDigest } from '../core/state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCE_ROOT = path.resolve(__dirname, '..');
const FLYWHEEL_HOME = process.env.CARLOS_FLYWHEEL_HOME
  ? path.resolve(process.env.CARLOS_FLYWHEEL_HOME)
  : path.join(os.homedir(), '.carlos-flywheel');
const HUB_CLI = path.join(RESOURCE_ROOT, 'bin', 'carlos-flywheel.mjs');
const HUB_CLI_DISPLAY = HUB_CLI.replace(/\\/g, '/');

function parseArgs(argv) {
  const out = { projectId: null, apply: false, assets: true, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') out.projectId = argv[++i] || null;
    else if (a === '--apply') out.apply = true;
    else if (a === '--no-assets') out.assets = false;
    else if (a === '--json') out.json = true;
    else if (a === '--force-from-legacy') out.force = true;
    else if (a === '--help' || a === '-h') {
      console.log('用法：node scripts/migrate-public-state.mjs --project carlos-flow-public [--apply] [--no-assets] [--json]');
      console.log('默认 dry-run 只输出差异；--apply 先备份再同步 state.json 与运行资产。');
      process.exit(0);
    } else {
      console.error('未知参数：' + a);
      process.exit(2);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const projectId = args.projectId || process.env.CARLOS_FLYWHEEL_PROJECT || 'carlos-flow-public';
const projectFile = path.join(FLYWHEEL_HOME, 'projects', `${projectId}.json`);
if (!fs.existsSync(projectFile)) {
  console.error(`项目配置不存在：${projectFile}`);
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
const workspace = path.resolve(cfg.workspace).replace(/\\/g, '/');
const legacy = path.resolve(cfg.legacyWorkspace || cfg.legacy || '').replace(/\\/g, '/');
const repo = path.resolve(cfg.repo).replace(/\\/g, '/');
const legacyStateFile = path.join(legacy, 'state.json');
const hubStateFile = path.join(workspace, 'state.json');
if (!fs.existsSync(legacyStateFile)) {
  console.error(`legacy state.json 不存在：${legacyStateFile}`);
  process.exit(2);
}
if (!path.isAbsolute(workspace) || workspace === legacy) {
  console.error('workspace 配置无效或与 legacy 相同');
  process.exit(2);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}
function sha256File(file) {
  return sha256(fs.readFileSync(file));
}
function nowSlug() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
}
function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function listFiles(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) listFiles(full, base, out);
    else if (st.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}
function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const st = fs.lstatSync(s);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) copyDirRecursive(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}
function backupWorkspace(backupDir) {
  fs.mkdirSync(backupDir, { recursive: true });
  for (const name of fs.readdirSync(workspace)) {
    if (name === 'backups') continue;
    const s = path.join(workspace, name);
    const d = path.join(backupDir, name);
    const st = fs.lstatSync(s);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) copyDirRecursive(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}

const legacyRaw = fs.readFileSync(legacyStateFile, 'utf8');
const legacyState = JSON.parse(legacyRaw);
const prevHubState = fs.existsSync(hubStateFile) ? readJson(hubStateFile) : {};
const nowIso = new Date().toISOString();

const version = legacyState.current_version || legacyState.current?.version || prevHubState.current_version || prevHubState.current?.version || null;
const dailyTarget = legacyState.daily_target ?? prevHubState.daily_target ?? prevHubState.dailyTarget ?? 2;
const schedules = prevHubState.schedules || legacyState.schedules || null;
if (schedules && legacyState.schedules && !deepEqual(schedules, legacyState.schedules)) {
  console.error('WARN: Flywheel 与 legacy 的 schedules 不一致；保留 Flywheel 当前 schedules，不改写调度映射。');
}
const currentStatus = legacyState.last_release?.verified === true
  ? 'published'
  : (prevHubState.current?.status || (legacyState.current_version ? 'published' : 'unknown'));

// legacy 新增而下方未显式映射的字段（如 windowPolicy）也要带过来，否则同步会静默丢规则；Flywheel 自有字段除外。
const HUB_OWNED = new Set(['schema', 'rev', 'schedules', 'schedulesLock', 'learnings', 'runs', 'postRelease', 'circuitPolicy', 'migration']);
const legacyCarried = Object.fromEntries(Object.entries(legacyState).filter(([k]) => !HUB_OWNED.has(k)));

const nextState = {
  ...prevHubState,
  ...legacyCarried,
  schema: 2,
  updatedAt: nowIso,
  projectId,
  workflow: cfg.workflow,
  timezone: cfg.timezone || prevHubState.timezone || 'Asia/Shanghai',
  status: legacyState.status || prevHubState.status || 'active',
  repo,
  workdir: workspace,
  legacyWorkdir: legacy,
  legacyWorkspace: legacy,
  product: legacyState.product ?? prevHubState.product,
  version: legacyState.version ?? prevHubState.version,
  session_id: legacyState.session_id ?? prevHubState.session_id ?? null,
  daily_target: dailyTarget,
  dailyTarget,
  release_windows: legacyState.release_windows || prevHubState.releaseWindows || null,
  releaseWindows: legacyState.release_windows || prevHubState.releaseWindows || null,
  cutoff_time: legacyState.cutoff_time || prevHubState.cutoffTime || null,
  cutoffTime: legacyState.cutoff_time || prevHubState.cutoffTime || null,
  slots: prevHubState.slots || legacyState.slots,
  schedules,
  current_version: version,
  current: { ...(prevHubState.current && typeof prevHubState.current === 'object' ? prevHubState.current : {}), version, status: currentStatus },
  last_release: legacyState.last_release ?? prevHubState.last_release ?? null,
  prepared: legacyState.prepared ?? prevHubState.prepared ?? null,
  daily: legacyState.daily || {},
  requirements: legacyState.requirements || { next: [], history: [] },
  sentinel: legacyState.sentinel || {},
  releaseJitter: legacyState.releaseJitter ?? prevHubState.releaseJitter ?? null,
  releaseJitterHistory: legacyState.releaseJitterHistory || [],
  todayPlan: legacyState.todayPlan ?? prevHubState.todayPlan ?? null,
  pendingPlanScan: legacyState.pendingPlanScan ?? prevHubState.pendingPlanScan ?? null,
  nextVersionPlan: legacyState.nextVersionPlan ?? prevHubState.nextVersionPlan ?? null,
  pause: legacyState.pause ?? prevHubState.pause ?? null,
  releaseHistory: legacyState.releaseHistory || [],
  releaseMechanisms: legacyState.releaseMechanisms ?? prevHubState.releaseMechanisms,
  mechanism: legacyState.mechanism ?? prevHubState.mechanism,
  autonomyPolicy: legacyState.autonomyPolicy ?? prevHubState.autonomyPolicy,
  autonomyDecisions: legacyState.autonomyDecisions ?? prevHubState.autonomyDecisions,
  next_actions: legacyState.next_actions ?? prevHubState.next_actions,
  learnings: prevHubState.learnings || { version: 1, updatedAt: nowIso },
  runs: prevHubState.runs || [],
  postRelease: prevHubState.postRelease || { reviews: {} },
  circuitPolicy: prevHubState.circuitPolicy,
  migration: {
    ...(prevHubState.migration && typeof prevHubState.migration === 'object' ? prevHubState.migration : {}),
    from: legacy,
    importedFromLegacy: true,
    lastSyncedAt: nowIso,
    lastSourceStateHash: sha256(legacyRaw),
    lastSourceStateMtime: fs.statSync(legacyStateFile).mtime.toISOString(),
  },
};

// 关键字段对比（用于 dry-run 与 apply 后校验）
const critical = {
  current_version: [legacyState.current_version ?? null, prevHubState.current_version ?? prevHubState.current?.version ?? null],
  current_hub_version: [legacyState.current_version ?? null, prevHubState.current?.version ?? null],
  prepared_version: [legacyState.prepared?.version ?? null, prevHubState.prepared?.version ?? null],
  prepared_status: [legacyState.prepared?.status ?? null, prevHubState.prepared?.status ?? null],
  prepared_commit: [legacyState.prepared?.commit ?? null, prevHubState.prepared?.commit ?? null],
  requirements_next_ids: [
    (legacyState.requirements?.next || []).map((r) => r.id).join(','),
    (prevHubState.requirements?.next || []).map((r) => r.id).join(','),
  ],
  daily_dates: [Object.keys(legacyState.daily || {}).sort().join(','), Object.keys(prevHubState.daily || {}).sort().join(',')],
  sentinel_cursor_today: (() => {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    const pick = (st) => JSON.stringify({ a: st.sentinel?.cursors?.[`gate-audit:${d}`] ?? null, j: st.sentinel?.cursors?.[`judge:${d}`] ?? null, u: st.sentinel?.cursors?.[`gate-usage:${d}`] ?? null });
    return [pick(legacyState), pick(prevHubState)];
  })(),
  schedules: [JSON.stringify(legacyState.schedules ?? null), JSON.stringify(prevHubState.schedules ?? null)],
  last_release_version: [legacyState.last_release?.version ?? null, prevHubState.last_release?.version ?? null],
};
const drift = {};
for (const [k, [a, b]] of Object.entries(critical)) {
  if (JSON.stringify(a) !== JSON.stringify(b)) drift[k] = { legacy: a, hub: b };
}

// 资产差异
const ASSET_FILES = ['backlog.md', 'papers-seen.jsonl'];
const ASSET_DIRS = ['reports', 'research', 'tasks'];
const assetChanges = { copy: [], update: [] };
function planAssetFile(rel, source, transform = null) {
  const srcHash = sha256(transform ? transform(fs.readFileSync(source, 'utf8')) : fs.readFileSync(source));
  const dest = path.join(workspace, rel);
  if (!fs.existsSync(dest)) {
    assetChanges.copy.push(rel);
    return;
  }
  const destHash = sha256File(dest);
  if (destHash !== srcHash) assetChanges.update.push(rel);
}
for (const rel of ASSET_FILES) {
  const source = path.join(legacy, rel);
  if (fs.existsSync(source)) planAssetFile(rel, source);
}
for (const dir of ASSET_DIRS) {
  const sourceDir = path.join(legacy, dir);
  for (const rel of listFiles(sourceDir)) planAssetFile(`${dir}/${rel}`, path.join(sourceDir, rel));
}
if (fs.existsSync(path.join(legacy, 'RUNBOOK.md'))) {
  planAssetFile('RUNBOOK.md', path.join(legacy, 'RUNBOOK.md'), transformRunbook);
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function transformRunbook(raw) {
  let out = raw;
  const legacyFwd = legacy.replace(/\\/g, '/');
  if (legacyFwd) {
    out = out.replace(new RegExp(escapeRegExp(legacyFwd), 'g'), workspace);
    out = out.replace(new RegExp(escapeRegExp(legacyFwd.replace(/\//g, '\\')), 'g'), workspace);
  }
  const cmdMap = {
    'scan-pending-plans.mjs': 'scan-pending-plans',
    'release-jitter.mjs': 'release-jitter',
    'score-pool.mjs': 'score-pool',
    'window-preflight.mjs': 'window-preflight',
    'verify-release.mjs': 'verify-release',
    'realtime-log-sentinel.mjs': 'sentinel',
    'daily-log-review.mjs': 'log-review',
    'generate-repair-tasks.mjs': 'repair-tasks',
    'verify-alert-evidence.mjs': 'verify-alert',
  };
  for (const [file, cmd] of Object.entries(cmdMap)) {
    out = out.split(`node scripts/${file}`).join(`node ${HUB_CLI_DISPLAY} ${cmd} --project ${projectId}`);
  }
  // 行内反引号里的旧脚本写法（如 `realtime-log-sentinel.mjs --node <节点>`、`scripts/window-preflight.mjs`）
  // 也改写为 Flywheel 绝对入口，避免定时任务照抄旧写法回落到 legacy 目录执行、造成状态分叉。
  const fileAlt = Object.keys(cmdMap).map((f) => f.replace(/[.]/g, '\\.')).join('|');
  const inlineRe = new RegExp('^(?:node\\s+)?(?:scripts/)?(' + fileAlt + ')(\\s[^`]*)?$');
  out = out.replace(/`([^`\n]+)`/g, (whole, inner) => {
    const m = inlineRe.exec(inner.trim());
    if (!m) return whole;
    return '`node ' + HUB_CLI_DISPLAY + ' ' + cmdMap[m[1]] + ' --project ' + projectId + (m[2] || '') + '`';
  });
  const legacyScriptBullet = '  - 脚本：`scripts/*.mjs`';
  if (out.includes(legacyScriptBullet)) {
    out = out.split(legacyScriptBullet).join(`  - 脚本入口：\`${HUB_CLI_DISPLAY}\`（共享内核 \`${RESOURCE_ROOT.replace(/\\/g, '/')}/core\`、公版适配 \`${RESOURCE_ROOT.replace(/\\/g, '/')}/adapters/public-release\`；旧目录脚本仅作只读回滚备份）`);
  }
  const repoLine = `- **公版仓库**：\`${repo}\`（只改这里；不得修改其他无关项目或只读工作区）`;
  if (out.includes(repoLine)) {
    out = out.split(repoLine).join(`${repoLine}\n- **命令工作目录**：仓库内命令（\`node --test ...\`、\`npm run ...\`、\`node test/package-e2e.mjs\`、\`node scripts/sync-version.mjs ...\`、\`node scripts/check-repo-parity.mjs\`、\`node scripts/check-private-data.mjs\` 等）先进入仓库目录 \`${repo}\` 执行；自动化脚本一律用绝对路径 \`node ${HUB_CLI_DISPLAY} <命令> --project ${projectId}\` 调用，不依赖当前目录。`);
  }
  const header = [
    '> **Carlos Flywheel 适配说明（由 `scripts/migrate-public-state.mjs` 自动生成，请勿在 Flywheel 工作区手工改写本行以上内容）**',
    `> - Flywheel 工作区：\`${workspace}\`（由旧工作区 \`${legacy}\` 同步；旧目录保留但切换后不再作为定时任务入口）。`,
    `> - 自动化脚本统一入口：\`node ${HUB_CLI_DISPLAY} <命令> --project ${projectId}\`；下文原自动化脚本命令已替换为该形式。`,
    '> - 命令对照：`scan-pending-plans` / `release-jitter` / `score-pool` / `window-preflight` / `verify-release` / `sentinel`（原 realtime-log-sentinel）/ `log-review`（原 daily-log-review）/ `repair-tasks`（原 generate-repair-tasks）/ `verify-alert`（原 verify-alert-evidence）。',
    `> - 自动化命令均用绝对路径，无需切换目录；仓库内命令（\`node --test ...\`、\`npm run ...\`、\`node test/package-e2e.mjs\`、\`node scripts/sync-version.mjs\`、\`node scripts/check-repo-parity.mjs\`、\`node scripts/check-private-data.mjs\` 等）先进入公版仓库 \`${repo}\` 目录再执行。`,
    '> - `state.json` 同时保存 Flywheel 字段与公版兼容字段：修改版本时同步 `current_version` 与 `current.version`；每日配额同步 `daily_target` 与 `dailyTarget`；不要手改 `schedules` 与 `schedulesLock`。',
    '',
    '',
  ].join('\n');
  const m = /^(#[^\n]*\n)/.exec(out);
  if (m) return m[1] + '\n' + header + out.slice(m[1].length);
  return header + out;
}

const result = {
  ok: true,
  mode: args.apply ? 'apply' : 'dry-run',
  projectId,
  workspace,
  legacyWorkspace: legacy,
  state: {
    changed: drift && !deepEqual(nextState, prevHubState),
    drift,
    nextSummary: {
      current_version: nextState.current_version,
      current: nextState.current,
      prepared: nextState.prepared ? { version: nextState.prepared.version, status: nextState.prepared.status, commit: nextState.prepared.commit } : null,
      requirementsNext: (nextState.requirements?.next || []).length,
      dailyToday: nextState.daily?.[new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())] ? 'present' : 'missing',
      sentinelTodayCursor: Object.keys(nextState.sentinel?.cursors || {}).filter((k) => k.includes(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()))),
      schedulesDigest: schedulesDigest(schedules),
    },
  },
  assets: assetChanges,
};

if (!args.apply) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

// 切换后 Flywheel 才是最新状态，再从 legacy 同步会用旧状态覆盖它。切换任务改调度前会写下该快照文件，以此为准。
const cutoverMarker = path.join(workspace, 'cutover-rollback-schedules.json');
if (fs.existsSync(cutoverMarker) && !args.force) {
  console.error('拒绝同步：已存在 cutover-rollback-schedules.json，Flywheel 可能已切换，legacy 状态会覆盖较新的 Flywheel 状态。确认 4 条调度仍指向旧入口后，才可加 --force-from-legacy。');
  process.exit(4);
}

fs.mkdirSync(workspace, { recursive: true });
const backupDir = path.join(workspace, 'backups', `pre-migrate-${nowSlug()}`);
backupWorkspace(backupDir);

if (args.assets) {
  for (const rel of ASSET_FILES) {
    const source = path.join(legacy, rel);
    if (!fs.existsSync(source)) continue;
    fs.mkdirSync(path.dirname(path.join(workspace, rel)), { recursive: true });
    fs.copyFileSync(source, path.join(workspace, rel));
  }
  for (const dir of ASSET_DIRS) {
    const sourceDir = path.join(legacy, dir);
    if (!fs.existsSync(sourceDir)) continue;
    copyDirRecursive(sourceDir, path.join(workspace, dir));
  }
  const runbookSource = path.join(legacy, 'RUNBOOK.md');
  if (fs.existsSync(runbookSource)) {
    fs.writeFileSync(path.join(workspace, 'RUNBOOK.md'), transformRunbook(fs.readFileSync(runbookSource, 'utf8')), 'utf8');
  }
}

// 用核心 state-io 写入（状态锁 + rev CAS + 原子写 + schedulesLock 校验）
const written = withStateLock(workspace, () => writeHubState(workspace, nextState, { expectRev: typeof prevHubState.rev === 'number' ? prevHubState.rev : undefined }));
const readBack = readJson(hubStateFile);
const verifyChecks = [
  ['schema=2', readBack.schema === 2],
  ['projectId', readBack.projectId === projectId],
  ['current_version matches legacy', readBack.current_version === (legacyState.current_version ?? null)],
  ['current.version matches', readBack.current?.version === (legacyState.current_version ?? null)],
  ['prepared.status matches', readBack.prepared?.status === (legacyState.prepared?.status ?? null)],
  ['requirements count matches', (readBack.requirements?.next || []).length === (legacyState.requirements?.next || []).length],
  ['daily keys match', deepEqual(Object.keys(readBack.daily || {}).sort(), Object.keys(legacyState.daily || {}).sort())],
  ['schedules unchanged', deepEqual(readBack.schedules, prevHubState.schedules || legacyState.schedules)],
  ['schedulesLock valid', readBack.schedulesLock?.digest === schedulesDigest(readBack.schedules)],
];
result.backupDir = backupDir;
result.written = { rev: readBack.rev, updatedAt: readBack.updatedAt };
result.verify = verifyChecks.map(([name, ok]) => ({ name, ok }));
result.ok = verifyChecks.every(([, ok]) => ok);
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
