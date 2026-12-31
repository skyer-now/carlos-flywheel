#!/usr/bin/env node
// Carlos Flywheel: migrate a Hub-style project workspace to the separated Flywheel data home.
// Default is dry-run; --apply copies workspace, rewrites RUNBOOK paths/commands/env names, and writes project config.
// Does not delete the old workspace/project; backups dest if it already exists and --force is passed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
      console.log('Usage: node scripts/migrate-to-flywheel.mjs --from <oldHubRoot> [--project <id>] [--data-home <dir>] [--schedule-export <schedules.json>] [--prompt-out <file>] [--apply] [--force] [--json]');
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
if (destExists && !args.force) {
  console.log(JSON.stringify({ ...result, ok: false, code: 'DEST_EXISTS' }, null, 2));
  process.exit(4);
}
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backupDir = path.join(dataHome, 'backups', `pre-migrate-${stamp}`);
let backedUp = false;
if (destExists) {
  fs.mkdirSync(backupDir, { recursive: true });
  if (fs.existsSync(newWorkspace)) fs.cpSync(newWorkspace, path.join(backupDir, 'workspaces', args.project), { recursive: true });
  if (fs.existsSync(newProjectFile)) {
    fs.mkdirSync(path.join(backupDir, 'projects'), { recursive: true });
    fs.copyFileSync(newProjectFile, path.join(backupDir, 'projects', `${args.project}.json`));
  }
  backedUp = true;
}
fs.mkdirSync(path.dirname(newProjectFile), { recursive: true });
fs.mkdirSync(path.dirname(newWorkspace), { recursive: true });
fs.cpSync(oldWorkspace, newWorkspace, { recursive: true, force: true });
if (fs.existsSync(runbookPath)) {
  const { out } = rewriteText(fs.readFileSync(runbookPath, 'utf8'));
  fs.writeFileSync(path.join(newWorkspace, 'RUNBOOK.md'), out, 'utf8');
}
const newCfg = { ...oldCfg, workspace: toFwd(newWorkspace) };
fs.writeFileSync(newProjectFile, JSON.stringify(newCfg, null, 2) + '\n', 'utf8');
let stateOk = false;
try { const st = JSON.parse(fs.readFileSync(path.join(newWorkspace, 'state.json'), 'utf8')); stateOk = !!st && typeof st === 'object'; } catch {}
const migrationDir = path.join(dataHome, 'migrations');
fs.mkdirSync(migrationDir, { recursive: true });
const reportFile = path.join(migrationDir, `flywheel-migration-${stamp}.json`);
const report = {
  ...result,
  applied: true,
  backupDir: backedUp ? backupDir : null,
  stateJsonParseable: stateOk,
  nextSteps: [
    'Update the 4 scheduler prompts: replace old workspace path with destination.workspace, scripts/hub.mjs with destination.newCli, CARLOS_HUB_ with CARLOS_FLYWHEEL_',
    'Verify with the new CLI: node ' + toFwd(NEW_CLI) + ' verify --project ' + args.project,
    'Keep old workspace as read-only backup until verification passes',
  ],
};
let promptOutputFile = null;
if (promptUpdates.length) {
  promptOutputFile = path.resolve(args.promptOut || path.join(dataHome, 'migrations', `flywheel-schedule-prompts-${stamp}.json`));
  fs.mkdirSync(path.dirname(promptOutputFile), { recursive: true });
  fs.writeFileSync(promptOutputFile, JSON.stringify({
    generatedAt: new Date().toISOString(),
    projectId: args.project,
    applyVia: 'scheduler update API (only id + prompt; keep name/cron/timezone/targetSessionId/agentKind/notify unchanged)',
    note: 'Use prompt field as schedule_update.prompt; do not alter other fields; verify with schedule_get afterward.',
    updates: promptUpdates,
  }, null, 2) + '\n', 'utf8');
  report.promptOutputFile = promptOutputFile;
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
}
console.log(JSON.stringify({ ...report, reportFile, promptOutputFile, ok: stateOk }, null, 2));
process.exit(stateOk ? 0 : 1);
