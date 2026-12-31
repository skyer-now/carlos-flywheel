// `carlos-flywheel doctor`：只读检查项目、状态、JSONL 投影、运行锁、RUNBOOK 与最近报告。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateProjectConfig } from './projects.mjs';
import { FORWARD } from './commands.mjs';

function readJsonSafe(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function readJsonlStats(file) {
  if (!fs.existsSync(file)) return { exists: false, lines: 0, invalid: 0 };
  let lines = 0, invalid = 0;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    lines++;
    try { JSON.parse(line); } catch { invalid++; }
  }
  return { exists: true, lines, invalid };
}

function gitStatus(repo) {
  const r = spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (r.status !== 0) return { ok: false, out: '' };
  return { ok: true, out: (r.stdout || '').trim() };
}

export function runDoctor(p, { kernelDir = null, flywheelHome = null, likeVerifyProject = null } = {}) {
  const checks = [];
  const add = (id, ok, detail, severity = 'error') => checks.push({ id, ok: !!ok, severity, detail: String(detail || '') });
  const warn = (id, ok, detail) => add(id, ok, detail, 'warn');

  const v = /^v?(\d+)\.(\d+)/.exec(process.versions.node || '') || [];
  const nodeOk = Number(v[1]) > 22 || (Number(v[1]) === 22 && Number(v[2]) >= 12);
  add('node', nodeOk, `v${process.versions.node}（要求 >=22.12）`);

  const cfg = validateProjectConfig(p);
  for (const e of cfg.errors) add('config', false, e);
  for (const w of cfg.warnings) warn('config-warning', false, w);
  if (!cfg.errors.length) add('config', true, '项目配置完整');

  if (flywheelHome) {
    const homeOk = fs.existsSync(flywheelHome) && fs.statSync(flywheelHome).isDirectory();
    add('data-home', homeOk, flywheelHome);
  }

  const repoOk = !!p.repo && fs.existsSync(p.repo) && fs.statSync(p.repo).isDirectory();
  add('repo-exists', repoOk, p.repo || 'missing');
  if (repoOk) {
    const g = gitStatus(p.repo);
    add('repo-git', g.ok, g.ok ? 'git work tree ok' : '不是可用 git 仓库');
    if (g.ok) warn('repo-clean', g.out.length === 0, g.out.length ? `工作区有 ${g.out.split('\n').length} 项未提交改动` : 'clean');
  }

  const wsOk = !!p.workspace && fs.existsSync(p.workspace) && fs.statSync(p.workspace).isDirectory();
  add('workspace-exists', wsOk, p.workspace || 'missing');
  let state = null;
  if (wsOk) {
    const stateFile = path.join(p.workspace, 'state.json');
    if (!fs.existsSync(stateFile)) add('state-exists', false, stateFile);
    else {
      state = readJsonSafe(stateFile, null);
      add('state-parse', !!state && typeof state === 'object', state ? 'ok' : 'state.json 解析失败');
      if (state) {
        add('state-schema', state.schema === 2, `schema=${state.schema}`);
        add('state-rev', Number.isInteger(state.rev) && state.rev >= 0, `rev=${state.rev}`);
        add('state-project', !state.projectId || state.projectId === p.id, state.projectId ? `projectId=${state.projectId}` : '未记录 projectId（兼容旧状态）');
        if (state.current_version !== undefined && state.current && state.current.version !== undefined) {
          add('state-compat-current', state.current_version === state.current.version, `current_version=${state.current_version}, current.version=${state.current.version}`);
        }
        if (state.daily_target !== undefined && state.dailyTarget !== undefined) {
          add('state-compat-daily-target', state.daily_target === state.dailyTarget, `daily_target=${state.daily_target}, dailyTarget=${state.dailyTarget}`);
        }
        if (state.schedules && state.schedulesLock) {
          const lk = state.schedulesLock;
          const lockShapeOk = Number.isInteger(lk.version) && lk.version >= 1 && typeof lk.digest === 'string' && lk.digest.length === 64;
          add('schedules-lock-shape', lockShapeOk, lockShapeOk ? `version=${lk.version}` : 'schedulesLock 结构异常');
        }
      }
    }
    const backupFile = path.join(p.workspace, 'state.v1.bak.json');
    if (fs.existsSync(backupFile)) {
      const b = readJsonSafe(backupFile, null);
      add('state-backup', !!b && typeof b === 'object', b ? 'present' : 'state.v1.bak.json 解析失败');
    } else warn('state-backup', false, 'state.v1.bak.json 缺失');

    for (const f of ['learnings.jsonl', 'task-graph.jsonl', 'runs.jsonl']) {
      const st = readJsonlStats(path.join(p.workspace, f));
      if (!st.exists) continue;
      add('jsonl:' + f, st.invalid === 0, st.invalid ? `${st.invalid}/${st.lines} 行无法解析` : `${st.lines} 行可解析`);
    }

    const runsDir = path.join(p.workspace, 'runs');
    if (fs.existsSync(runsDir)) {
      const locks = fs.readdirSync(runsDir).filter((f) => /^\.lock\.[a-z0-9-]+$/.test(f));
      const now = Date.now();
      for (const f of locks) {
        const holder = readJsonSafe(path.join(runsDir, f), null);
        const exp = holder && typeof holder.expiresAt === 'string' ? Date.parse(holder.expiresAt) : NaN;
        if (!holder || !Number.isFinite(exp)) warn('run-lock:' + f, false, '锁文件缺少有效 expiresAt');
        else if (exp <= now) warn('run-lock:' + f, false, `过期锁（${holder.expiresAt}，可用 journal recover 清理）`);
        else warn('run-lock:' + f, false, `活跃锁（${holder.expiresAt}，holder=${holder.runId || 'unknown'}）`);
      }
    }

    const rb = path.join(p.workspace, 'RUNBOOK.md');
    if (fs.existsSync(rb)) {
      const text = fs.readFileSync(rb, 'utf8');
      const known = new Set([...Object.keys(FORWARD), 'status', 'verify', 'project', 'init', 'doctor', 'overview', 'help']);
      const used = [...new Set([...text.matchAll(/carlos-flywheel(?:\.mjs)?\s+([a-z][a-z-]*)/g)].map((m) => m[1]))];
      const unknown = used.filter((c) => !known.has(c));
      const legacy = /`(?:node\s+)?(?:scripts\/)?(?:realtime-log-sentinel|daily-log-review|generate-repair-tasks|verify-alert-evidence|scan-pending-plans|release-jitter|score-pool|window-preflight|verify-release)\.mjs/.test(text);
      add('runbook', unknown.length === 0 && !legacy, unknown.length ? `未知子命令：${unknown.join(',')}` : (legacy ? '残留旧脚本写法' : `引用 ${used.length} 个命令`));
    } else warn('runbook', false, 'RUNBOOK.md 缺失');

    const reportsDir = path.join(p.workspace, 'reports');
    if (fs.existsSync(reportsDir)) {
      const reports = fs.readdirSync(reportsDir).filter((f) => f.endsWith('.md')).map((f) => ({ f, t: fs.statSync(path.join(reportsDir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      if (reports.length) add('reports', true, `${reports.length} 个报告，最近 ${reports[0].f}`);
      else warn('reports', false, 'reports/ 尚无 Markdown 报告');
    } else warn('reports', false, 'reports/ 目录缺失');
  }

  if (kernelDir) {
    const req = ['state-io.mjs', 'run-journal.mjs', 'log-noise.mjs'];
    const missing = req.filter((f) => !fs.existsSync(path.join(kernelDir, f)));
    add('kernel', missing.length === 0, missing.length ? '缺少：' + missing.join(',') : '核心脚本可用');
  }

  const errors = checks.filter((c) => !c.ok && c.severity === 'error');
  const warnings = checks.filter((c) => !c.ok && c.severity === 'warn');
  return {
    ok: errors.length === 0,
    project: { id: p.id, name: p.name, workflow: p.workflow || null, repo: p.repo, workspace: p.workspace },
    summary: { total: checks.length, passed: checks.filter((c) => c.ok).length, errors: errors.length, warnings: warnings.length },
    checks,
  };
}

