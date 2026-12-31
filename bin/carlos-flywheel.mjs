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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCE_ROOT = path.resolve(__dirname, '..');
const FLYWHEEL_HOME = process.env.CARLOS_FLYWHEEL_HOME
  ? path.resolve(process.env.CARLOS_FLYWHEEL_HOME)
  : path.join(os.homedir(), '.carlos-flywheel');
const KERNEL_DIR = path.resolve(RESOURCE_ROOT, 'core');
const PROJECTS_DIR = path.join(FLYWHEEL_HOME, 'projects');

const parsed = parseArgv(process.argv.slice(2));
const [cmd, ...rest] = parsed.rest;
if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { printHelp(); process.exit(0); }

try {
  if (cmd === 'init') {
    runInit({ rest, json: parsed.json, flywheelHome: FLYWHEEL_HOME, projectsDir: PROJECTS_DIR, resourceRoot: RESOURCE_ROOT });
    process.exit(0);
  }
  if (cmd === 'project') {
    const sub = rest[0] || 'list';
    if (sub === 'list') {
      const list = loadProjects(PROJECTS_DIR).map((p) => ({ id: p.id, name: p.name, repo: p.repo, workspace: p.workspace, workflow: p.workflow || null, status: p.status || 'active' }));
      if (parsed.json) console.log(JSON.stringify({ ok: true, projects: list }, null, 2));
      else for (const p of list) console.log(`${p.id}\t${p.name}\t${p.workflow || '-'}\t${p.workspace}`);
      process.exit(0);
    }
    if (sub === 'show') {
      const p = requireProject(rest[1] || parsed.projectId, PROJECTS_DIR);
      console.log(JSON.stringify(p, null, 2));
      process.exit(0);
    }
    throw new Error('未知 project 子命令：' + sub);
  }

  if (cmd === 'verify') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR);
    const result = verifyProject(p, KERNEL_DIR);
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${result.ok ? '✅' : '❌'} ${p.id} (${p.workflow || '未设置 workflow'})`);
      for (const c of result.checks) {
        const mark = c.ok ? '✅' : (c.severity === 'warn' ? '⚠️' : '❌');
        console.log(`  ${mark} ${c.id}: ${c.detail}`);
      }
    }
    process.exit(result.ok ? 0 : 1);
  }

  if (cmd === 'doctor') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR);
    const result = runDoctor(p, { flywheelHome: FLYWHEEL_HOME, kernelDir: KERNEL_DIR });
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${result.ok ? '✅' : '❌'} doctor: ${p.id} (${result.summary.errors} errors, ${result.summary.warnings} warnings)`);
      for (const c of result.checks) { const mark = c.ok ? '✅' : (c.severity === 'warn' ? '⚠️' : '❌'); console.log(`  ${mark} ${c.id}: ${c.detail}`); }
    }
    process.exit(result.ok ? 0 : 1);
  }

  if (cmd === 'overview') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR);
    const result = buildOverview(p, { flywheelHome: FLYWHEEL_HOME, kernelDir: KERNEL_DIR });
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else console.log(printOverview(result));
    process.exit(0);
  }

  if (cmd === 'status') {
    const p = requireProject(parsed.projectId, PROJECTS_DIR);
    const result = statusProject(p);
    if (parsed.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`项目：${p.name} (${p.id})`);
      console.log(`工作流：${p.workflow || '-'}  时区：${p.timezone || 'Asia/Shanghai'}`);
      console.log(`仓库：${p.repo}`);
      console.log(`工作区：${p.workspace}`);
      if (result.repo) console.log(`Git：${result.repo.branch || '(detached)'} @ ${result.repo.head}${result.repo.dirty ? '（有未提交改动）' : '（干净）'}`);
      if (result.state) {
        const cur = result.state.current ? result.state.current.version || JSON.stringify(result.state.current) : '-';
        const prep = result.state.prepared ? `${result.state.prepared.status || '?'} ${result.state.prepared.version || ''}`.trim() : '-';
        console.log(`状态：schema=${result.state.schema} rev=${result.state.rev} status=${result.state.status} current=${cur} prepared=${prep}`);
        if (result.state.requirements) console.log(`需求队列：next=${result.state.requirements.next} history=${result.state.requirements.history}`);
      } else console.log('状态：未找到 state.json');
      console.log(`学习库：${result.learnings.open}/${result.learnings.total} open 任务：${result.tasks.total} 运行记录：${result.runs.total}`);
      if (result.latestReport) console.log(`最近报告：${result.latestReport}`);
    }
    process.exit(0);
  }

  const def = FORWARD[cmd];
  if (!def) throw new Error('未知命令：' + cmd);
  const p = requireProject(parsed.projectId, PROJECTS_DIR);
  if (!p.workspace) throw new Error('项目缺少 workspace：' + p.id);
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
          message: '未配置会话库（项目 sessionDb 或 CARLOS_FLYWHEEL_SESSION_DB），scan-pending-plans 已跳过',
        }, null, 2));
        process.exit(0);
      }
      const shared = path.join(RESOURCE_ROOT, 'adapters', 'public-release', def.adapter);
      if (fs.existsSync(shared)) scriptPath = shared;
    } else {
      console.log(JSON.stringify({
        ok: false, code: 'WORKFLOW_ADAPTER_MISSING', command: cmd, workflow: p.workflow || null,
        message: `命令 ${cmd} 需要 public-release workflow 适配器（当前 workflow=${p.workflow || '未设置'}）`,
      }, null, 2));
      process.exit(2);
    }
  }
  if (!scriptPath || !fs.existsSync(scriptPath)) {
    throw new Error('脚本不存在：' + (scriptPath || (def.adapter || def.script || 'unknown')));
  }
  const args = [...rest];
  if (def.workspace) args.push('--workspace', p.workspace);
  if (def.repo) args.push('--repo', p.repo);
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: fs.existsSync(p.workspace) ? p.workspace : FLYWHEEL_HOME,
    stdio: 'inherit',
    env: {
      ...process.env,
      CARLOS_FLYWHEEL_HOME: FLYWHEEL_HOME,
      CARLOS_FLYWHEEL_PROJECT: p.id,
      CARLOS_FLYWHEEL_WORKSPACE: p.workspace,
      CARLOS_FLYWHEEL_REPO: p.repo,
      ...(p.logHome ? { CARLOS_FLYWHEEL_LOG_HOME: p.logHome } : {}),
      ...(Array.isArray(p.logSources) ? { CARLOS_FLYWHEEL_LOG_SOURCES: JSON.stringify(p.logSources) } : {}),
      ...(p.sessionDb ? { CARLOS_FLYWHEEL_SESSION_DB: p.sessionDb } : {}),
      ...(p.buildDir ? { CARLOS_FLYWHEEL_BUILD_DIR: p.buildDir } : {}),
      ...(p.installDir ? { CARLOS_FLYWHEEL_INSTALL_DIR: p.installDir } : {}),
      ...(p.pureWorkspace ? { CARLOS_FLYWHEEL_PURE_WORKSPACE: p.pureWorkspace } : {}),
    },
  });
  process.exit(typeof r.status === 'number' ? r.status : 1);
} catch (e) {
  console.error('HUB_ERROR: ' + (e && e.message ? e.message : String(e)));
  process.exit(2);
}

