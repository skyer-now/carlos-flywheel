#!/usr/bin/env node
// Carlos Flywheel: migrate a Hub-style project workspace to the separated Flywheel data home.
// Default is dry-run; --apply copies workspace, rewrites RUNBOOK paths/commands/env names, and writes project config.
// Does not delete the old workspace/project; --force backs up destination then merges source workspace into destination
// (files only in destination remain) and rolls back on failure; report file is always written.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renameWithRetry } from '../core/state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCE_ROOT = path.resolve(__dirname, '..');
const NEW_CLI = path.join(RESOURCE_ROOT, 'bin', 'carlos-flywheel.mjs');

function parseArgs(argv) {
  const out = { project: process.env.CARLOS_FLYWHEEL_PROJECT || null, from: null, dataHome: null, scheduleExport: null, promptOut: null, apply: false, force: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') out.project = argv[++i];
    else if (a === '--from') out.from = argv[++i];
    else if (a === '--data-home') out.dataHome = argv[++i];
    else if (a === '--schedule-export') out.scheduleExport = argv[++i];
    else if (a === '--prompt-out') out.promptOut = argv[++i];
    else if (a === '--apply') out.apply = true;
    else if (a === '--force') out.force = true;
    else if (a === '--json') out.json = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/migrate-to-flywheel.mjs --from <oldHubRoot> --project <id> [--data-home <dir>] [--schedule-export <schedules.json>] [--prompt-out <file>] [--apply] [--force] [--json]');
      console.log('--apply 始终写迁移报告；--force 先备份目标再把源工作区合并复制到目标（目标中源不存在的文件保留），失败自动回滚。');
      process.exit(0);
    } else { console.error('Unknown argument: ' + a); process.exit(2); }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.project) { console.error('缺少 --project <id>（或 CARLOS_FLYWHEEL_PROJECT）'); process.exit(2); }
const oldRoot = path.resolve(args.from || process.cwd());
const dataHome = path.resolve(args.dataHome || process.env.CARLOS_FLYWHEEL_HOME || path.join(os.homedir(), '.carlos-flywheel'));
const oldProjectFile = path.join(oldRoot, 'projects', `${args.project}.json`);
const newProjectFile = path.join(dataHome, 'projects', `${args.project}.json`);
if (!fs.existsSync(oldProjectFile)) {
  console.error(JSON.stringify({ ok: false, code: 'SOURCE_PROJECT_MISSING', oldProjectFile }));
  process.exit(2);
}
let oldCfg;
try { oldCfg = JSON.parse(fs.readFileSync(oldProjectFile, 'utf8')); }
catch (e) { console.error(JSON.stringify({ ok: false, code: 'SOURCE_PROJECT_INVALID', message: e.message })); process.exit(2); }
const oldWorkspace = path.resolve(oldCfg.workspace || path.join(oldRoot, 'workspaces', args.project));
if (!fs.existsSync(oldWorkspace) || !fs.statSync(oldWorkspace).isDirectory()) {
  console.error(JSON.stringify({ ok: false, code: 'SOURCE_WORKSPACE_MISSING', oldWorkspace }));
  process.exit(2);
}
const newWorkspace = path.join(dataHome, 'workspaces', args.project);
const toFwd = (p) => p.replace(/\\/g, '/');
const replacements = [
  [toFwd(oldWorkspace), toFwd(newWorkspace)],
  [oldWorkspace, toFwd(newWorkspace)],
  [toFwd(path.join(oldRoot, 'scripts', 'hub.mjs')), toFwd(NEW_CLI)],
  [path.join(oldRoot, 'scripts', 'hub.mjs'), toFwd(NEW_CLI)],
  ['scripts/hub.mjs', 'bin/carlos-flywheel.mjs'],
  ['CARLOS_HUB_', 'CARLOS_FLYWHEEL_'],
];

function countFiles(dir) {
  let n = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, ent.name);
    if (ent.isDirectory()) n += countFiles(f); else n++;
  }
  return n;
}
function rewriteText(text) {
  let out = text;
  const counts = {};
  for (const [from, to] of replacements) {
    if (!from) continue;
    const parts = out.split(from);
    if (parts.length > 1) counts[from] = parts.length - 1;
    out = parts.join(to);
  }
  return { out, counts };
}
function rewriteDeep(value) {
  const counts = {};
  const walk = (v) => {
    if (typeof v === 'string') {
      const r = rewriteText(v);
      for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] || 0) + n;
      return r.out;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) out[k] = walk(val);
      return out;
    }
    return v;
  };
  return { value: walk(value), counts };
}
function writeJsonFileAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  renameWithRetry(tmp, file);
}

const runbookPath = path.join(oldWorkspace, 'RUNBOOK.md');
let runbookRewrite = { changed: false, counts: {} };
if (fs.existsSync(runbookPath)) {
  const { out, counts } = rewriteText(fs.readFileSync(runbookPath, 'utf8'));
  runbookRewrite = { changed: out !== fs.readFileSync(runbookPath, 'utf8'), counts };
}
function loadScheduleExport(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const arr = Array.isArray(raw) ? raw
    : Array.isArray(raw.data) ? raw.data
    : raw.schedules && Array.isArray(raw.schedules) ? raw.schedules
    : raw.schedules && typeof raw.schedules === 'object' ? Object.values(raw.schedules)
    : Object.values(raw).filter((v) => v && typeof v === 'object' && typeof v.prompt === 'string');
  return arr.filter((x) => x && typeof x === 'object' && typeof x.prompt === 'string');
}
const promptUpdates = [];
if (args.scheduleExport) {
  if (!fs.existsSync(args.scheduleExport)) { console.error(JSON.stringify({ ok: false, code: 'SCHEDULE_EXPORT_MISSING', file: args.scheduleExport })); process.exit(2); }
  for (const sch of loadScheduleExport(args.scheduleExport)) {
    const { out: newPrompt, counts } = rewriteText(sch.prompt);
    promptUpdates.push({
      id: sch.id || null,
      name: sch.name || null,
      changed: newPrompt !== sch.prompt,
      oldPromptLength: sch.prompt.length,
      newPromptLength: newPrompt.length,
      replacementsApplied: counts,
      prompt: newPrompt,
    });
  }
}
const destExists = fs.existsSync(newWorkspace) || fs.existsSync(newProjectFile);
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 17);
const migrationDir = path.join(dataHome, 'migrations');
const reportFile = path.join(migrationDir, `flywheel-migration-${stamp}.json`);
const result = {
  ok: true,
  mode: args.apply ? 'apply' : 'dry-run',
  projectId: args.project,
  source: { root: oldRoot, projectFile: oldProjectFile, workspace: oldWorkspace, files: countFiles(oldWorkspace) },
  destination: { dataHome, projectFile: newProjectFile, workspace: newWorkspace, newCli: NEW_CLI, exists: destExists },
  runbook: runbookRewrite,
  promptRewrite: {
    source: args.scheduleExport || null,
    count: promptUpdates.length,
    changedCount: promptUpdates.filter((x) => x.changed).length,
    updates: promptUpdates,
  },
  replacements,
};
if (!args.apply) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}
function writeReport(report) {
  try {
    fs.mkdirSync(migrationDir, { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify({ ...report, reportFile }, null, 2) + '\n', 'utf8');
    return true;
  } catch { return false; }
}
if (destExists && !args.force) {
  const fail = { ...result, ok: false, code: 'DEST_EXISTS', applied: false, attempted: true };
  writeReport(fail);
  console.log(JSON.stringify({ ...fail, reportFile }, null, 2));
  process.exit(4);
}
const backupDir = path.join(dataHome, 'backups', `pre-migrate-${stamp}`);
let backedUp = false;
let startedModifying = false;
let promptOutputFile = null;
let promptOutputExisted = false;
let promptBackup = null;
let stateRewriteCounts = {};
try {
  if (destExists) {
    fs.mkdirSync(backupDir, { recursive: true });
    if (fs.existsSync(newWorkspace)) fs.cpSync(newWorkspace, path.join(backupDir, 'workspaces', args.project), { recursive: true });
    if (fs.existsSync(newProjectFile)) {
      fs.mkdirSync(path.join(backupDir, 'projects'), { recursive: true });
      fs.copyFileSync(newProjectFile, path.join(backupDir, 'projects', `${args.project}.json`));
    }
    backedUp = true;
  }
  startedModifying = true;
  fs.mkdirSync(path.dirname(newProjectFile), { recursive: true });
  fs.mkdirSync(path.dirname(newWorkspace), { recursive: true });
  fs.cpSync(oldWorkspace, newWorkspace, { recursive: true, force: true });
  const newRunbookPath = path.join(newWorkspace, 'RUNBOOK.md');
  if (fs.existsSync(newRunbookPath)) {
    const { out } = rewriteText(fs.readFileSync(newRunbookPath, 'utf8'));
    fs.writeFileSync(newRunbookPath, out, 'utf8');
  }
  const statePath = path.join(newWorkspace, 'state.json');
  if (!fs.existsSync(statePath)) {
    const err = new Error('source state.json missing after copy');
    err.code = 'STATE_MISSING';
    throw err;
  }
  let stateValue;
  try { stateValue = JSON.parse(fs.readFileSync(statePath, 'utf8')); }
  catch { const err = new Error('source state.json is not valid JSON'); err.code = 'STATE_INVALID'; throw err; }
  if (!stateValue || typeof stateValue !== 'object' || Array.isArray(stateValue)) {
    const err = new Error('source state.json is not an object'); err.code = 'STATE_INVALID'; throw err;
  }
  const rewrittenState = rewriteDeep(stateValue);
  stateRewriteCounts = rewrittenState.counts;
  writeJsonFileAtomic(statePath, rewrittenState.value);
  const rewrittenCfg = rewriteDeep(oldCfg);
  const newCfg = { ...rewrittenCfg.value, workspace: toFwd(newWorkspace) };
  writeJsonFileAtomic(newProjectFile, newCfg);
  if (promptUpdates.length) {
    promptOutputFile = path.resolve(args.promptOut || path.join(dataHome, 'migrations', `flywheel-schedule-prompts-${stamp}.json`));
    promptOutputExisted = fs.existsSync(promptOutputFile);
    if (promptOutputExisted) promptBackup = fs.readFileSync(promptOutputFile, 'utf8');
    writeJsonFileAtomic(promptOutputFile, {
      generatedAt: new Date().toISOString(),
      projectId: args.project,
      applyVia: 'scheduler update API (only id + prompt; keep name/cron/timezone/targetSessionId/agentKind/notify unchanged)',
      note: 'Use prompt field as schedule_update.prompt; do not alter other fields; verify with schedule_get afterward.',
      updates: promptUpdates,
    });
  }
  const report = {
    ...result,
    applied: true,
    backupDir: backedUp ? backupDir : null,
    stateJsonParseable: true,
    stateRewrite: { changed: Object.values(stateRewriteCounts).some((n) => n > 0), counts: stateRewriteCounts },
    ...(promptOutputFile ? { promptOutputFile } : {}),
    nextSteps: [
      'Update the 4 scheduler prompts: replace old workspace path with destination.workspace, scripts/hub.mjs with destination.newCli, CARLOS_HUB_ with CARLOS_FLYWHEEL_',
      'Verify with the new CLI: node ' + toFwd(NEW_CLI) + ' verify --project ' + args.project,
      'Keep old workspace as read-only backup until verification passes',
    ],
  };
  if (!writeReport(report)) {
    const err = new Error('migration report could not be written');
    err.code = 'REPORT_WRITE_FAILED';
    throw err;
  }
  console.log(JSON.stringify({ ...report, reportFile, promptOutputFile, ok: true }, null, 2));
  process.exit(0);
} catch (e) {
  let rolledBack = false;
  let rollbackError = null;
  try {
    if (startedModifying) {
      if (destExists) {
        if (fs.existsSync(newWorkspace)) fs.rmSync(newWorkspace, { recursive: true, force: true });
        const bw = path.join(backupDir, 'workspaces', args.project);
        if (fs.existsSync(bw)) { fs.mkdirSync(path.dirname(newWorkspace), { recursive: true }); fs.cpSync(bw, newWorkspace, { recursive: true, force: true }); }
        if (fs.existsSync(newProjectFile)) fs.rmSync(newProjectFile, { force: true });
        const bp = path.join(backupDir, 'projects', `${args.project}.json`);
        if (fs.existsSync(bp)) { fs.mkdirSync(path.dirname(newProjectFile), { recursive: true }); fs.copyFileSync(bp, newProjectFile); }
        rolledBack = true;
      } else {
        if (fs.existsSync(newWorkspace)) fs.rmSync(newWorkspace, { recursive: true, force: true });
        if (fs.existsSync(newProjectFile)) fs.rmSync(newProjectFile, { force: true });
        rolledBack = true;
      }
      if (promptOutputFile) {
        if (promptOutputExisted && promptBackup !== null) fs.writeFileSync(promptOutputFile, promptBackup, 'utf8');
        else if (fs.existsSync(promptOutputFile)) fs.rmSync(promptOutputFile, { force: true });
      }
    } else {
      rolledBack = true;
    }
  } catch (re) {
    rollbackError = String(re && re.message ? re.message : re).slice(0, 160);
    rolledBack = false;
  }
  const failure = {
    ...result, ok: false, code: e.code || 'MIGRATION_FAILED', message: String(e.message || e).slice(0, 200),
    applied: false, attempted: true, rolledBack, rollbackError,
    backupDir: backedUp ? backupDir : null, stateJsonParseable: false,
    stateRewrite: { changed: false, counts: stateRewriteCounts },
  };
  const reportSaved = writeReport(failure);
  console.log(JSON.stringify({ ...failure, reportFile: reportSaved ? reportFile : null, promptOutputFile: null }, null, 2));
  process.exit(1);
}
