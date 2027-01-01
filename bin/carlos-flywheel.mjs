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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESOURCE_ROOT = path.resolve(__dirname, '..');
const FLYWHEEL_HOME = process.env.CARLOS_FLYWHEEL_HOME
  ? path.resolve(process.env.CARLOS_FLYWHEEL_HOME)
  : path.join(os.homedir(), '.carlos-flywheel');
const KERNEL_DIR = path.resolve(RESOURCE_ROOT, 'core');
const PROJECTS_DIR = path.join(FLYWHEEL_HOME, 'projects');
const VERSION = JSON.parse(fs.readFileSync(path.join(RESOURCE_ROOT, 'package.json'), 'utf8')).version;

const SPECIAL_HELP = {
  init: { summary: '初始化项目配置、工作区、state.json 与 RUNBOOK', usage: 'init --repo <git仓库> [--id <项目id>] [--workspace <目录>] [--workflow generic|public-release] [--timezone Asia/Shanghai] [--dry-run] [--json]', example: 'carlos-flywheel init --repo <repo-path> --id demo --dry-run' },
  project: { summary: '查看项目配置（project list / project show <id>）', usage: 'project list [--json] | project show <id> [--json]', example: 'carlos-flywheel project list --json' },
  verify: { summary: '只读校验项目配置、仓库、状态、RUNBOOK 契约与内核脚本', usage: 'verify --project <id> [--json]', example: 'carlos-flywheel verify --project demo --json' },
  status: { summary: '查看项目状态、任务/经验/运行计数与最近报告', usage: 'status --project <id> [--json]', example: 'carlos-flywheel status --project demo' },
  doctor: { summary: '只读健康检查（状态、JSONL、锁、RUNBOOK、报告与 schedulesLock）', usage: 'doctor --project <id> [--json]', example: 'carlos-flywheel doctor --project demo --json' },
  overview: { summary: '一屏状态看板；健康检查有错误时退出码 1', usage: 'overview --project <id> [--json]', example: 'carlos-flywheel overview --project demo' },
};
function commandHelp(cmd) {
  if (Object.prototype.hasOwnProperty.call(FORWARD, cmd)) return formatCommandHelp(cmd);
  if (SPECIAL_HELP[cmd]) return `carlos-flywheel ${cmd} — ${SPECIAL_HELP[cmd].summary}\n\n用法：\n  carlos-flywheel ${SPECIAL_HELP[cmd].usage}\n\n示例：\n  ${SPECIAL_HELP[cmd].example}`;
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
function assertKnownFlags(cmd, args) {
  const allowed = TOP_LEVEL_ALLOWED[cmd];
  if (!allowed) return;
  for (const a of args) {
    if (!a.startsWith('-')) continue;
    if (a === '--project' || a === '--json') continue;
    if (allowed.has(a)) continue;
    const err = new Error(`未知参数：${a}（命令 ${cmd}）`);
    err.exitCode = 2;
    throw err;
  }
}

const parsed = parseArgv(process.argv.slice(2));
const [cmd, ...rest] = parsed.rest;
if (!cmd || cmd === '--help' || cmd === '-h') { printHelp(); process.exit(0); }
if (cmd === 'help') {
  const target = rest[0];
  if (!target) { printHelp(); process.exit(0); }
  const help = commandHelp(target);
  if (help) { console.log(help); process.exit(0); }
  console.error('错误：未知命令：' + target);
  console.error('提示：运行 carlos-flywheel --help 查看全部命令。');
  process.exit(2);
}
if (cmd === '--version' || cmd === '-v') { console.log('carlos-flywheel ' + VERSION); process.exit(0); }
if (rest.includes('--help') || rest.includes('-h')) {
  const help = commandHelp(cmd);
  if (help) { console.log(help); process.exit(0); }
}

try {
  assertKnownFlags(cmd, rest);
  if (cmd === 'init') {
    runInit({ rest, json: parsed.json, flywheelHome: FLYWHEEL_HOME, projectsDir: PROJECTS_DIR, resourceRoot: RESOURCE_ROOT });
    process.exit(0);
  }
  if (cmd === 'project') {
    const sub = rest[0] || 'list';
    if (sub === 'list') {
      const list = loadProjects(PROJECTS_DIR).map((p) => ({ id: p.id, name: p.name, repo: p.repo, workspace: p.workspace, workflow: p.workflow || null, status: p.status || 'active' }));
      if (parsed.json) console.log(JSON.stringify({ ok: true, projects: list }, null, 2));
      else if (!list.length) console.log('暂无项目。运行 carlos-flywheel init --repo <git仓库路径> 创建第一个项目。');
      else {
        console.log('ID\t名称\t工作流\t工作区');
        for (const p of list) console.log(`${p.id}\t${p.name}\t${p.workflow || '-'}\t${p.workspace}`);
      }
      process.exit(0);
    }
    if (sub === 'show') {
      const p = requireProject(rest[1] || parsed.projectId, PROJECTS_DIR);
      if (parsed.json) console.log(JSON.stringify(p, null, 2));
      else {
        console.log(`项目：${p.name || p.id} (${p.id})`);
        console.log(`工作流：${p.workflow || '-'}  时区：${p.timezone || 'Asia/Shanghai'}`);
        console.log(`状态：${p.status || 'active'}`);
        console.log(`仓库：${p.repo || '-'}`);
        console.log(`工作区：${p.workspace || '-'}`);
      }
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
    process.exit(result.ok ? 0 : 1);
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
      ...(p.logHome ? { CARLOS_FLYWHEEL_LOG_HOME: p.logHome } : {}),
      ...(Array.isArray(p.logSources) ? { CARLOS_FLYWHEEL_LOG_SOURCES: JSON.stringify(p.logSources) } : {}),
      ...(p.sessionDb ? { CARLOS_FLYWHEEL_SESSION_DB: p.sessionDb } : {}),
      ...(p.buildDir ? { CARLOS_FLYWHEEL_BUILD_DIR: p.buildDir } : {}),
      ...(p.installDir ? { CARLOS_FLYWHEEL_INSTALL_DIR: p.installDir } : {}),
      ...(p.pureWorkspace ? { CARLOS_FLYWHEEL_PURE_WORKSPACE: p.pureWorkspace } : {}),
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
        rendered = renderForward(cmd, sub, data, { projectId: p.id });
      } catch { rendered = null; }
    }
    if (rendered !== null && rendered !== undefined) process.stdout.write(rendered + '\n');
    else if (out) process.stdout.write(out);
    if (errOut) process.stderr.write(errOut);
  }
  const status = typeof r.status === 'number' ? r.status : 1;
  if (status === 2) console.error(`提示：参数或用法有误；运行 carlos-flywheel ${cmd} --help 查看用法与示例。`);
  else if (status === 3) console.error('提示：运行锁被占用；请查看输出中的 holder，等待锁释放或按项目策略处理，不要手工删除未过期锁。');
  process.exit(status);
} catch (e) {
  const msg = e && e.message ? e.message : String(e);
  console.error('错误：' + msg);
  if (/项目不存在|缺少 --project/.test(msg)) console.error('提示：运行 carlos-flywheel project list 查看可用项目，或用 --project <id> 指定项目。');
  else if (/缺少 --repo|init /.test(msg)) console.error('提示：运行 carlos-flywheel init --help 查看初始化用法与示例。');
  else console.error('提示：运行 carlos-flywheel --help 或 carlos-flywheel <命令> --help 查看用法与示例。');
  process.exit(2);
}

