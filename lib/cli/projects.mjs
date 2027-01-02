// 项目配置、验证与状态查询（由 bin/carlos-flywheel.mjs 使用）。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { schedulesDigest } from '../../core/state-io.mjs';
import { WORKFLOWS, CORE_SCRIPTS } from './commands.mjs';
import { checkRunbookContract } from './runbook.mjs';
import { t } from '../i18n.mjs';

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

export function parseArgv(argv) {
  const rest = [];
  let projectId = process.env.CARLOS_FLYWHEEL_PROJECT || null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') { projectId = argv[++i] || null; continue; }
    if (a === '--json') { json = true; continue; }
    rest.push(a);
  }
  return { rest, projectId, json };
}

export function loadProjects(projectsDir) {
  if (!fs.existsSync(projectsDir)) return [];
  const list = [];
  for (const f of fs.readdirSync(projectsDir).filter((x) => x.endsWith('.json')).sort()) {
    const cfg = readJson(path.join(projectsDir, f), null);
    if (cfg && typeof cfg === 'object' && cfg.id) list.push(cfg);
  }
  return list;
}

export function requireProject(projectId, projectsDir, lang = 'en') {
  const projects = loadProjects(projectsDir);
  const list = projects.map((p) => p.id).join(', ') || '-';
  if (!projectId) {
    if (projects.length === 1) return projects[0];
    const err = new Error(t(lang, 'err.project_missing', { list })); err.code = 'ERR_PROJECT'; throw err;
  }
  const p = projects.find((x) => x.id === projectId);
  if (!p) { const err = new Error(t(lang, 'err.project_not_found', { id: projectId, list })); err.code = 'ERR_PROJECT'; throw err; }
  return p;
}

export function git(repo, args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim(), code: r.status };
}

export function validateProjectConfig(p, lang = 'en') {
  const errors = [];
  const warnings = [];
  if (!p.id || !/^[a-z0-9][a-z0-9-]*$/.test(p.id)) errors.push(t(lang, 'val.id'));
  if (!p.name) errors.push(t(lang, 'val.name'));
  if (!p.repo || !path.isAbsolute(p.repo)) errors.push(t(lang, 'val.repo_abs'));
  if (!p.workspace || !path.isAbsolute(p.workspace)) errors.push(t(lang, 'val.workspace_abs'));
  if (!p.workflow) errors.push(t(lang, 'val.workflow_missing'));
  else if (!WORKFLOWS.has(p.workflow)) errors.push(t(lang, 'val.workflow_unknown', { workflow: p.workflow, available: [...WORKFLOWS].join(', ') }));
  if (!p.timezone) warnings.push(t(lang, 'val.timezone'));
  if (p.repo && p.workspace && path.resolve(p.repo) === path.resolve(p.workspace)) errors.push(t(lang, 'val.repo_ws_same'));
  return { errors, warnings };
}

export function verifyProject(p, kernelDir, lang = 'en') {
  const checks = [];
  const add = (id, ok, detail, severity = 'error') => checks.push({ id, ok: !!ok, severity, detail: String(detail || '') });
  const cfg = validateProjectConfig(p, lang);
  for (const e of cfg.errors) add('config', false, e);
  for (const w of cfg.warnings) add('config-warning', false, w, 'warn');
  if (!cfg.errors.length) add('config', true, '项目配置完整');

  const repoOk = !!p.repo && fs.existsSync(p.repo) && fs.statSync(p.repo).isDirectory();
  add('repo-exists', repoOk, p.repo || 'missing');
  let gitInfo = null;
  if (repoOk) {
    gitInfo = git(p.repo, ['rev-parse', '--show-toplevel']);
    add('repo-git', gitInfo.ok, gitInfo.ok ? gitInfo.out : gitInfo.err);
    if (gitInfo.ok) {
      const status = git(p.repo, ['status', '--porcelain']);
      const dirty = status.ok && status.out.length > 0;
      add('repo-clean', !dirty, dirty ? '工作区存在未提交改动（警告）' : 'clean', 'warn');
    }
  }

  const wsOk = !!p.workspace && fs.existsSync(p.workspace) && fs.statSync(p.workspace).isDirectory();
  add('workspace-exists', wsOk, p.workspace || 'missing');
  let state = null;
  if (wsOk) {
    const stateFile = path.join(p.workspace, 'state.json');
    if (!fs.existsSync(stateFile)) add('state-exists', false, stateFile);
    else {
      state = readJson(stateFile, null);
      add('state-parse', !!state && typeof state === 'object', state ? 'ok' : 'state.json 解析失败');
      if (state) {
        add('state-schema', state.schema === 2, 'schema=' + state.schema);
        add('state-rev', Number.isInteger(state.rev), 'rev=' + state.rev);
        if (state.projectId && state.projectId !== p.id) add('state-project', false, `state.projectId=${state.projectId} 与配置 ${p.id} 不一致`);
        else add('state-project', true, state.projectId || '未记录 projectId（兼容旧状态）', 'warn');
      }
    }
    const backup = path.join(p.workspace, 'state.v1.bak.json');
    add('state-backup', fs.existsSync(backup), fs.existsSync(backup) ? 'present' : 'state.v1.bak.json 缺失（警告）', 'warn');
    if (state) {
      if (state.current_version !== undefined && state.current && state.current.version !== undefined) {
        const ok = state.current_version === state.current.version;
        add('state-compat-current', ok, ok ? `current_version=current.version=${state.current.version}` : `current_version=${state.current_version} 与 current.version=${state.current.version} 不一致`);
      }
      if (state.daily_target !== undefined && state.dailyTarget !== undefined) {
        const ok = state.daily_target === state.dailyTarget;
        add('state-compat-daily-target', ok, ok ? `daily_target=dailyTarget=${state.dailyTarget}` : `daily_target=${state.daily_target} 与 dailyTarget=${state.dailyTarget} 不一致`);
      }
      if (state.schedules && state.schedulesLock) {
        const shapeOk = Number.isInteger(state.schedulesLock.version) && state.schedulesLock.version >= 1 && typeof state.schedulesLock.digest === 'string';
        const digestOk = shapeOk && state.schedulesLock.digest === schedulesDigest(state.schedules);
        const lockOk = shapeOk && digestOk;
        add('schedules-lock', lockOk, lockOk ? `version=${state.schedulesLock.version}` : (shapeOk ? 'schedulesLock.digest 与 schedules 不一致' : 'schedulesLock 结构异常'));
      } else if (state.schedules) {
        add('schedules-lock', false, 'schedulesLock 缺失（首次写入时由 state-io 补齐）', 'warn');
      }
    }
  }

  // RUNBOOK 契约校验（与 doctor 共用 lib/cli/runbook.mjs，确保模板里的命令被真实检查）
  if (wsOk) {
    const runbookFile = path.join(p.workspace, 'RUNBOOK.md');
    if (fs.existsSync(runbookFile)) {
      const rb = fs.readFileSync(runbookFile, 'utf8');
      const contract = checkRunbookContract(rb);
      add('runbook-contract', contract.ok, contract.detail);
    }
  }

  const missingCore = CORE_SCRIPTS.filter((s) => !fs.existsSync(path.join(kernelDir, s)));
  add('kernel-scripts', missingCore.length === 0, missingCore.length ? '缺少：' + missingCore.join(',') : CORE_SCRIPTS.length + ' 个核心脚本');

  const hasErrors = checks.some((c) => !c.ok && c.severity === 'error');
  return {
    ok: !hasErrors,
    project: { id: p.id, name: p.name, repo: p.repo, workspace: p.workspace, workflow: p.workflow || null },
    repo: gitInfo && gitInfo.ok ? { branch: git(p.repo, ['branch', '--show-current']).out, head: git(p.repo, ['rev-parse', '--short', 'HEAD']).out } : null,
    state: state ? {
      schema: state.schema ?? null,
      rev: state.rev ?? null,
      status: state.status ?? null,
      current: state.current || (state.current_version ? { version: state.current_version, status: state.last_release ? 'published' : 'unknown' } : null),
      prepared: state.prepared ? { status: state.prepared.status || null, version: state.prepared.version || null } : null,
      requirements: state.requirements ? { next: (state.requirements.next || []).length, history: (state.requirements.history || []).length } : null,
    } : null,
    checks,
    warnings: checks.filter((c) => c.severity === 'warn' && !c.ok).map((c) => c.detail),
  };
}

export function statusProject(p) {
  const state = p.workspace ? readJson(path.join(p.workspace, 'state.json'), null) : null;
  const repoGit = p.repo && fs.existsSync(p.repo) ? {
    branch: git(p.repo, ['branch', '--show-current']).out,
    head: git(p.repo, ['rev-parse', '--short', 'HEAD']).out,
    dirty: git(p.repo, ['status', '--porcelain']).out.length > 0,
  } : null;
  const countJsonl = (name) => {
    const f = p.workspace ? path.join(p.workspace, name) : '';
    if (!f || !fs.existsSync(f)) return 0;
    return fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).length;
  };
  let learningsOpen = 0;
  const lf = p.workspace ? path.join(p.workspace, 'learnings.jsonl') : '';
  if (lf && fs.existsSync(lf)) {
    for (const l of fs.readFileSync(lf, 'utf8').split(/\r?\n/)) {
      if (!l.trim()) continue;
      try { const o = JSON.parse(l); if (o && o.status === 'open') learningsOpen++; } catch {}
    }
  }
  const latestReport = (() => {
    const dir = p.workspace ? path.join(p.workspace, 'reports') : '';
    if (!dir || !fs.existsSync(dir)) return null;
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    return files[0] ? files[0].f : null;
  })();
  return {
    ok: true,
    project: { id: p.id, name: p.name, workflow: p.workflow || null, timezone: p.timezone || 'Asia/Shanghai', repo: p.repo, workspace: p.workspace, legacyWorkspace: p.legacyWorkspace || null },
    repo: repoGit,
    state: state ? {
      schema: state.schema ?? null,
      rev: state.rev ?? null,
      status: state.status ?? null,
      current: state.current || (state.current_version ? { version: state.current_version } : null),
      prepared: state.prepared ? { status: state.prepared.status || null, version: state.prepared.version || null, direction: state.prepared.direction || null } : null,
      requirements: state.requirements ? { next: (state.requirements.next || []).length, history: (state.requirements.history || []).length } : null,
      schedules: state.schedules || null,
    } : null,
    learnings: { total: countJsonl('learnings.jsonl'), open: learningsOpen },
    tasks: { total: countJsonl('task-graph.jsonl') },
    runs: { total: countJsonl('runs.jsonl') },
    latestReport,
  };
}

