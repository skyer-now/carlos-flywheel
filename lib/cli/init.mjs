// `carlos-flywheel init`：一键创建项目配置、工作区、state.json v2 与通用 RUNBOOK 模板。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { writeState, writeJsonAtomic, writeTextAtomic } from '../../core/state-io.mjs';
import { WORKFLOWS } from './commands.mjs';
import { t } from '../i18n.mjs';

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isGitRepo(repo) {
  const r = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return r.status === 0 && String(r.stdout || '').trim() === 'true';
}

function parseInitArgs(rest) {
  const out = { repo: null, id: null, workspace: null, workflow: 'generic', dryRun: false, name: null, timezone: 'Asia/Shanghai' };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--repo') out.repo = rest[++i];
    else if (a === '--id') out.id = rest[++i];
    else if (a === '--workspace') out.workspace = rest[++i];
    else if (a === '--workflow') out.workflow = rest[++i];
    else if (a === '--name') out.name = rest[++i];
    else if (a === '--timezone') out.timezone = rest[++i];
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error('init 未知参数：' + a);
  }
  return out;
}

function writeRunbook(resourceRoot, workspace, values, lang) {
  const suffix = lang === 'zh' ? 'zh-CN' : lang;
  const candidates = [path.join(resourceRoot, 'templates', `generic-RUNBOOK.${suffix}.md`), path.join(resourceRoot, 'templates', 'generic-RUNBOOK.md')];
  const tplFile = candidates.find((p) => fs.existsSync(p));
  if (!tplFile) throw new Error(t(lang, 'init.err_template_missing', { path: candidates[1] }));
  let tpl = fs.readFileSync(tplFile, 'utf8');
  for (const [k, v] of Object.entries(values)) tpl = tpl.split(`{{${k}}}`).join(String(v));
  const runbookFile = path.join(workspace, 'RUNBOOK.md');
  writeTextAtomic(runbookFile, tpl);
  return runbookFile;
}

export function runInit({ rest, json = false, flywheelHome, projectsDir, resourceRoot, jsonOut = console.log, lang = 'en' }) {
  const args = parseInitArgs(rest);
  if (args.help) {
    console.log(`${t(lang, 'common.usage')}: carlos-flywheel init --repo <git-repo> [--id <id>] [--workspace <dir>] [--workflow generic|public-release] [--timezone <IANA>] [--dry-run] [--json] [--lang en|zh|ja|ru]`);
    process.exit(0);
  }
  if (!args.repo) throw new Error(t(lang, 'init.err_missing_repo'));
  const repo = path.resolve(args.repo);
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new Error(t(lang, 'init.err_repo_missing', { path: repo }));
  if (!isGitRepo(repo)) throw new Error(t(lang, 'init.err_not_git', { path: repo }));
  const id = args.id || slugify(path.basename(repo));
  if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id) || id.length > 64) throw new Error(t(lang, 'init.err_bad_id', { id: id || '(empty)' }));
  const workflow = args.workflow || 'generic';
  if (!WORKFLOWS.has(workflow)) throw new Error(t(lang, 'init.err_workflow', { workflow, available: [...WORKFLOWS].join(', ') }));
  const timezone = args.timezone || 'Asia/Shanghai';
  try { new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()); } catch { throw new Error(t(lang, 'init.err_timezone', { tz: timezone })); }
  const workspace = path.resolve(args.workspace || path.join(flywheelHome, 'workspaces', id));
  const repoNorm = process.platform === 'win32' ? repo.toLowerCase() : repo;
  const wsNorm = process.platform === 'win32' ? workspace.toLowerCase() : workspace;
  if (repoNorm === wsNorm) throw new Error(t(lang, 'init.err_repo_ws', { path: workspace }));
  const workspaceExists = fs.existsSync(workspace);
  const projectFile = path.join(projectsDir, `${id}.json`);
  const projectExists = fs.existsSync(projectFile);
  if (projectExists) throw new Error(t(lang, 'init.err_project_exists', { path: projectFile }));
  if (workspaceExists) throw new Error(t(lang, 'init.err_workspace_exists', { path: workspace }));

  const now = new Date().toISOString();
  let version = '0.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) version = pkg.version.trim();
  } catch { /* 无 package.json 时用 0.0.0 */ }
  const name = args.name || id;
  const toFwd = (p) => p.replace(/\\/g, '/');
  const projectConfig = {
    id,
    name,
    repo: toFwd(repo),
    workspace: toFwd(workspace),
    workflow,
    language: lang,
    timezone,
    status: 'active',
    notes: `由 carlos-flywheel init 于 ${now} 创建；参数 --repo --id --workspace --workflow。`,
  };
  const state = {
    schema: 2,
    rev: 0,
    projectId: id,
    workflow,
    language: lang,
    status: 'active',
    timezone,
    repo: toFwd(repo),
    workdir: toFwd(workspace),
    current_version: version,
    daily_target: 2,
    dailyTarget: 2,
    current: { version, status: 'unknown' },
    prepared: { status: 'none', version: null },
    daily: {},
    requirements: { next: [], history: [] },
    sentinel: { cursors: {}, cooldowns: {} },
    learnings: { version: 1, updatedAt: now },
    runs: {},
    postRelease: { reviews: {} },
    createdAt: now,
    updatedAt: now,
  };
  const runbookValues = {
    PROJECT_ID: id,
    PROJECT_NAME: name,
    REPO: toFwd(repo),
    WORKSPACE: toFwd(workspace),
    WORKFLOW: workflow,
    CREATED_AT: now,
  };

  if (args.dryRun) {
    const result = {
      ok: true,
      dryRun: true,
      project: projectConfig,
      projectFile: toFwd(projectFile),
      workspace: toFwd(workspace),
      state: { schema: 2, rev: 1, version },
      runbook: toFwd(path.join(workspace, 'RUNBOOK.md')),
      workflow,
      id,
    };
    if (json) jsonOut(JSON.stringify(result, null, 2));
    else {
      jsonOut(t(lang, 'init.dry_header', { id, workflow }));
      jsonOut(`  ${t(lang, 'init.config')} ${toFwd(projectFile)}`);
      jsonOut(`  ${t(lang, 'init.workspace')} ${toFwd(workspace)}`);
      jsonOut(`  ${t(lang, 'init.will_create')}`);
      jsonOut('    RUNBOOK.md');
      jsonOut('    state.json');
      jsonOut('    state.v1.bak.json');
      for (const sub of ['runs/', 'reports/', 'requirements/', 'research/', 'reviews/', 'specs/', 'tasks/']) {
        jsonOut(`    ${sub}`);
      }
      jsonOut(`  ${t(lang, 'init.next', { id })}`);
    }
    return result;
  }

  let createdWorkspace = false;
  try {
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(workspace, { recursive: true });
    createdWorkspace = true;
    for (const sub of ['runs', 'reports', 'research', 'tasks', 'reviews', 'specs', 'requirements']) {
      fs.mkdirSync(path.join(workspace, sub), { recursive: true });
    }
    const written = writeState(workspace, state);
    writeJsonAtomic(path.join(workspace, 'state.v1.bak.json'), written);
    writeRunbook(resourceRoot, workspace, runbookValues, lang);
    writeJsonAtomic(projectFile, projectConfig);
    const result = {
      ok: true,
      dryRun: false,
      project: projectConfig,
      projectFile: toFwd(projectFile),
      workspace: toFwd(workspace),
      state: { schema: written.schema, rev: written.rev, version },
      runbook: toFwd(path.join(workspace, 'RUNBOOK.md')),
      workflow,
      id,
    };
    if (json) jsonOut(JSON.stringify(result, null, 2));
    else {
      jsonOut(`✅ ${t(lang, 'init.done', { id, workflow })}`);
      jsonOut(`  ${t(lang, 'init.config')} ${toFwd(projectFile)}`);
      jsonOut(`  ${t(lang, 'init.workspace')} ${toFwd(workspace)}`);
      jsonOut(`  ${t(lang, 'init.done_next', { id })}`);
    }
    return result;
  } catch (e) {
    try { if (fs.existsSync(projectFile)) fs.rmSync(projectFile, { force: true }); } catch { /* ignore */ }
    try { if (createdWorkspace && fs.existsSync(workspace)) fs.rmSync(workspace, { recursive: true, force: true }); } catch { /* ignore */ }
    throw e;
  }
}
