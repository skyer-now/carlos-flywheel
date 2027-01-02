#!/usr/bin/env node
// Carlos Flywheel：本地自动学习、自动开发与自动发布编排平台入口。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgv, loadProjects, requireProject, verifyProject, statusProject } from '../lib/cli/projects.mjs';
import { FORWARD, printHelp } from '../lib/cli/commands.mjs';
import { runInit } from '../lib/cli/init.mjs';
import { runDoctor } from '../lib/cli/doctor.mjs';
import { buildOverview, printOverview } from '../lib/cli/overview.mjs';
import { formatCommandHelp } from '../lib/cli/help.mjs';
import { renderForward } from '../lib/cli/render.mjs';
import { resolveLanguage, t } from '../lib/i18n.mjs';
import { SPECIAL_HELP_I18N } from '../lib/cli/help-i18n.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCE_ROOT = path.resolve(__dirname, '..');
const FLYWHEEL_HOME = process.env.CARLOS_FLYWHEEL_HOME
  ? path.resolve(process.env.CARLOS_FLYWHEEL_HOME)
  : path.join(os.homedir(), '.carlos-flywheel');
const KERNEL_DIR = path.resolve(RESOURCE_ROOT, 'core');
const PROJECTS_DIR = path.join(FLYWHEEL_HOME, 'projects');
const VERSION = JSON.parse(fs.readFileSync(path.join(RESOURCE_ROOT, 'package.json'), 'utf8')).version;

function commandHelp(cmd, lang = 'en') {
  if (Object.prototype.hasOwnProperty.call(FORWARD, cmd)) return formatCommandHelp(cmd, lang);
  const sp = SPECIAL_HELP_I18N[lang]?.[cmd] || SPECIAL_HELP_I18N.en?.[cmd];
  if (sp) { const sep = lang === 'zh' ? '：' : ':'; return `carlos-flywheel ${cmd} — ${sp.summary}\n\n${t(lang, 'common.usage')}${sep}\n  carlos-flywheel ${sp.usage}\n\n${t(lang, 'common.examples')}${sep}\n  ${sp.example}`; }
  return null;
}

const TOP_LEVEL_ALLOWED = {
  init: new Set(['--repo', '--id', '--workspace', '--workflow', '--name', '--timezone', '--dry-run', '--help', '-h']),
  project: new Set(['--dry-run', '--help', '-h']),
  verify: new Set(['--dry-run', '--help', '-h']),
  status: new Set(['--dry-run', '--help', '-h']),
  doctor: new Set(['--dry-run', '--help', '-h']),
  overview: new Set(['--dry-run', '--help', '-h']),
};
function assertKnownFlags(cmd, args, lang = 'en') {
  const allowed = TOP_LEVEL_ALLOWED[cmd];
  if (!allowed) return;
  for (const a of args) {
    if (!a.startsWith('-')) continue;
    if (a === '--project' || a === '--json') continue;
    if (allowed.has(a)) continue;
    const err = new Error(t(lang, 'err.unknown_arg', { arg: a, cmd }));
    err.exitCode = 2;
    throw err;
  }
}

const rawArgs = process.argv.slice(2);
let cliLangRaw = null;
const argsNoLang = [];
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a === '--lang') { cliLangRaw = rawArgs[++i] ?? ''; continue; }
  if (String(a).startsWith('--lang=')) { cliLangRaw = String(a).slice('--lang='.length); continue; }
  argsNoLang.push(a);
}
let lang = 'en';
try {
  lang = resolveLanguage({ cli: cliLangRaw, env: process.env });
} catch (e) {
  console.error(prefixed(t('en', 'err.prefix'), e.message));
  process.exit(2);
}
const explicitLang = cliLangRaw !== null || Boolean(process.env.CARLOS_FLYWHEEL_LANG);
function prefixed(prefix, msg) { return /：$/.test(prefix) ? prefix + msg : prefix + ' ' + msg; }
const parsed = parseArgv(argsNoLang);
const [cmd, ...rest] = parsed.rest;
if (!cmd || cmd === '--help' || cmd === '-h') { printHelp(lang); process.exit(0); }
if (cmd === 'help') {
  const target = rest[0];
  if (!target) { printHelp(lang); process.exit(0); }
  const help = commandHelp(target, lang);
  if (help) { console.log(help); process.exit(0); }
  console.error(prefixed(t(lang, 'err.prefix'), t(lang, 'err.unknown_help_target', { cmd: target })));
  console.error(t(lang, 'hint.prefix') + ' ' + t(lang, 'hint.help_target'));
  process.exit(2);
}
if (cmd === '--version' || cmd === '-v') { console.log('carlos-flywheel ' + VERSION); process.exit(0); }
if (rest.includes('--help') || rest.includes('-h')) {
  const help = commandHelp(cmd, lang);
  if (help) { console.log(help); process.exit(0); }
}

try {
  assertKnownFlags(cmd, rest, lang);
  if (cmd === 'init') {
    runInit({ rest, json: parsed.json, flywheelHome: FLYWHEEL_HOME, projectsDir: PROJECTS_DIR, resourceRoot: RESOURCE_ROOT, lang });
    process.exit(0);
  }
  if (cmd === 'project') {
    const sub = rest[0] || 'list';
    if (sub === 'list') {
      const list = loadProjects(PROJECTS_DIR).map((p) => ({ id: p.id, name: p.name, repo: p.repo, workspace: p.workspace, workflow: p.workflow || null, status: p.status || 'active' }));
      if (parsed.json) console.log(JSON.stringify({ ok: true, projects: list }, null, 2));
      else if (!list.length) console.log(t(lang, 'project.list_empty'));
      else {
        console.log(t(lang, 'project.list_header'));
        for (const p of list) console.log(`${p.id}\t${p.name}\t${p.workflow || '-'}\t${p.workspace}`);
      }
      process.exit(0);
    }
    if (sub === 'show') {
      const p = requireProject(rest[1] || parsed.projectId, PROJECTS_DIR, lang);
      if (!explicitLang && p.language) lang = resolveLanguage({ project: p });
      if (parsed.json) console.log(JSON.stringify(p, null, 2));
      else {
        console.log(`${t(lang, 'project.labels')} ${p.name || p.id} (${p.id})`);
        console.log(`${t(lang, 'project.workflow')} ${p.workflow || '-'}  ${t(lang, 'project.timezone')} ${p.timezone || 'Asia/Shanghai'}`);
        console.log(`${t(lang, 'project.status')} ${p.status || 'active'}`);
        console.log(`${t(lang, 'project.repo')} ${p.repo || '-'}`);
        console.log(`${t(lang, 'project.workspace')} ${p.workspace || '-'}`);
      }
      process.exit(0);
    }
    throw new Error(t(lang, 'err.unknown_project_sub', { sub }));
  }

  if (cmd === 'verify') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR, lang);
    if (!explicitLang && p.language) lang = resolveLanguage({ project: p });
    const result = verifyProject(p, KERNEL_DIR, lang);
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${result.ok ? '✅' : '❌'} ${p.id} (${p.workflow || t(lang, 'verify.workflow_missing')})`);
      for (const c of result.checks) {
        const mark = c.ok ? '✅' : (c.severity === 'warn' ? '⚠️' : '❌');
        console.log(`  ${mark} ${c.id}: ${c.detail}`);
      }
    }
    process.exit(result.ok ? 0 : 1);
  }

  if (cmd === 'doctor') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR, lang);
    if (!explicitLang && p.language) lang = resolveLanguage({ project: p });
    const result = runDoctor(p, { flywheelHome: FLYWHEEL_HOME, kernelDir: KERNEL_DIR, lang });
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${result.ok ? '✅' : '❌'} doctor: ${p.id} (${result.summary.errors} ${t(lang, 'doctor.errors')}, ${result.summary.warnings} ${t(lang, 'doctor.warnings')})`);
      for (const c of result.checks) { const mark = c.ok ? '✅' : (c.severity === 'warn' ? '⚠️' : '❌'); console.log(`  ${mark} ${c.id}: ${c.detail}`); }
    }
    process.exit(result.ok ? 0 : 1);
  }

  if (cmd === 'overview') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR, lang);
    if (!explicitLang && p.language) lang = resolveLanguage({ project: p });
    const result = buildOverview(p, { flywheelHome: FLYWHEEL_HOME, kernelDir: KERNEL_DIR });
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else console.log(printOverview(result, lang));
    process.exit(result.ok ? 0 : 1);
  }

  if (cmd === 'status') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR, lang);
    if (!explicitLang && p.language) lang = resolveLanguage({ project: p });
    const result = statusProject(p);
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${t(lang, 'status.project')} ${p.name} (${p.id})`);
      console.log(`${t(lang, 'status.workflow')} ${p.workflow || '-'}  ${t(lang, 'project.timezone')} ${p.timezone || 'Asia/Shanghai'}`);
      console.log(`${t(lang, 'status.repo')} ${p.repo}`);
      console.log(`${t(lang, 'status.workspace')} ${p.workspace}`);
      if (result.repo) console.log(`${t(lang, 'project.git')} ${result.repo.branch || '(detached)'} @ ${result.repo.head}${result.repo.dirty ? t(lang, 'project.dirty') : t(lang, 'project.clean')}`);
      if (result.state) {
        const cur = result.state.current ? result.state.current.version || JSON.stringify(result.state.current) : '-';
        const prep = result.state.prepared ? `${result.state.prepared.status || '?'} ${result.state.prepared.version || ''}`.trim() : '-';
        console.log(`${t(lang, 'project.state')} schema=${result.state.schema} rev=${result.state.rev} status=${result.state.status} current=${cur} prepared=${prep}`);
        if (result.state.requirements) console.log(`${t(lang, 'project.requirements')} next=${result.state.requirements.next} history=${result.state.requirements.history}`);
      } else console.log(t(lang, 'project.state_missing'));
      console.log(`${t(lang, 'project.learnings')} ${result.learnings.open}/${result.learnings.total} open  ${t(lang, 'project.tasks')} ${result.tasks.total}  ${t(lang, 'project.runs')} ${result.runs.total}`);
      if (result.latestReport) console.log(`${t(lang, 'project.latest_report')} ${result.latestReport}`);
    }
    process.exit(0);
  }

  const def = FORWARD[cmd];
  if (!def) throw new Error(t(lang, 'err.unknown_cmd', { cmd }));
  const p = requireProject(parsed.projectId, PROJECTS_DIR, lang);
  if (!explicitLang && p.language) lang = resolveLanguage({ project: p });
  if (!p.workspace) throw new Error(t(lang, 'err.workspace_missing', { id: p.id }));
  const adapterDir = p.workflow ? path.join(RESOURCE_ROOT, 'adapters', p.workflow) : null;
  const adapterPath = def.adapter && adapterDir ? path.join(adapterDir, def.adapter) : null;
  let scriptPath = adapterPath && fs.existsSync(adapterPath)
    ? adapterPath
    : (def.script ? path.join(KERNEL_DIR, def.script) : adapterPath);
  if ((!scriptPath || !fs.existsSync(scriptPath)) && def.adapter && p.workflow !== 'public-release') {
    if (cmd === 'scan-pending-plans') {
      const hasCliDb = rest.some((a) => a === '--db' || String(a).startsWith('--db='));
      if (!hasCliDb && !p.sessionDb && !process.env.CARLOS_FLYWHEEL_SESSION_DB) {
        console.log(JSON.stringify({
          ok: true, skipped: true, reason: 'session_db_not_configured', workflow: p.workflow || null,
          dryRun: rest.includes('--dry-run'), reportFile: null,
          message: lang === 'zh' ? '未配置会话库（项目 sessionDb 或 CARLOS_FLYWHEEL_SESSION_DB），scan-pending-plans 已跳过' : 'Session DB is not configured (project sessionDb or CARLOS_FLYWHEEL_SESSION_DB); scan-pending-plans skipped',
        }, null, 2));
        process.exit(0);
      }
      const shared = path.join(RESOURCE_ROOT, 'adapters', 'public-release', def.adapter);
      if (fs.existsSync(shared)) scriptPath = shared;
    } else {
      console.log(JSON.stringify({
        ok: false, code: 'WORKFLOW_ADAPTER_MISSING', command: cmd, workflow: p.workflow || null,
        message: lang === 'zh' ? `命令 ${cmd} 需要 public-release workflow 适配器（当前 workflow=${p.workflow || '未设置'}）` : `Command ${cmd} requires the public-release workflow adapter (current workflow=${p.workflow || 'unset'})`,
      }, null, 2));
      process.exit(2);
    }
  }
  if (!scriptPath || !fs.existsSync(scriptPath)) {
    throw new Error(t(lang, 'err.script_missing', { script: scriptPath || (def.adapter || def.script || 'unknown') }));
  }
  const args = [...rest];
  if (def.workspace) args.push('--workspace', p.workspace);
  if (def.repo) args.push('--repo', p.repo);
  const HUMAN_RENDER = new Set(['learn', 'task', 'journal']);
  const wantHuman = !parsed.json && HUMAN_RENDER.has(cmd);
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: fs.existsSync(p.workspace) ? p.workspace : FLYWHEEL_HOME,
    stdio: wantHuman ? ['inherit', 'pipe', 'pipe'] : 'inherit',
    encoding: wantHuman ? 'utf8' : undefined,
    env: {
      ...process.env,
      CARLOS_FLYWHEEL_HOME: FLYWHEEL_HOME,
      CARLOS_FLYWHEEL_PROJECT: p.id,
      CARLOS_FLYWHEEL_WORKSPACE: p.workspace,
      CARLOS_FLYWHEEL_REPO: p.repo,
      CARLOS_FLYWHEEL_TIMEZONE: p.timezone || 'Asia/Shanghai',
      CARLOS_FLYWHEEL_LANG: lang,
      ...(p.logHome ? { CARLOS_FLYWHEEL_LOG_HOME: p.logHome } : {}),
      ...(Array.isArray(p.logSources) ? { CARLOS_FLYWHEEL_LOG_SOURCES: JSON.stringify(p.logSources) } : {}),
      ...(p.sessionDb ? { CARLOS_FLYWHEEL_SESSION_DB: p.sessionDb } : {}),
      ...(p.buildDir ? { CARLOS_FLYWHEEL_BUILD_DIR: p.buildDir } : {}),
      ...(p.installDir ? { CARLOS_FLYWHEEL_INSTALL_DIR: p.installDir } : {}),
    },
  });
  if (wantHuman) {
    const out = typeof r.stdout === 'string' ? r.stdout : '';
    const errOut = typeof r.stderr === 'string' ? r.stderr : '';
    let rendered = null;
    const statusForRender = typeof r.status === 'number' ? r.status : 1;
    if (statusForRender === 0 && out.trim()) {
      try {
        const sub = rest.find((x) => !String(x).startsWith('-')) || '';
        const data = JSON.parse(out);
        rendered = renderForward(cmd, sub, data, { projectId: p.id, lang });
      } catch { rendered = null; }
    }
    if (rendered !== null && rendered !== undefined) process.stdout.write(rendered + '\n');
    else if (out) process.stdout.write(out);
    if (errOut) process.stderr.write(errOut);
  }
  const status = typeof r.status === 'number' ? r.status : 1;
  if (status === 2) console.error(t(lang, 'hint.exit2', { cmd }));
  else if (status === 3) console.error(t(lang, 'hint.exit3'));
  process.exit(status);
} catch (e) {
  const msg = e && e.message ? e.message : String(e);
  console.error(prefixed(t(lang, 'err.prefix'), msg));
  const code = e && e.code ? String(e.code) : '';
  if (code === 'INVALID_LANGUAGE') console.error(t('en', 'lang.unsupported', { raw: e.raw || '' }));
  else if (code === 'ERR_PROJECT') console.error(t(lang, 'hint.project'));
  else if (code === 'ERR_INIT') console.error(t(lang, 'hint.init'));
  else console.error(t(lang, 'hint.help'));
  process.exit(e && e.exitCode ? e.exitCode : 2);
}

