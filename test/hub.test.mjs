import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zonedParts } from '../core/state-io.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');

function run(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: HUB,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    windowsHide: true,
    timeout: 30000,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* 非 JSON 输出 */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

test('Flywheel 共享内核：项目配置 + 学习/任务/运行记录/告警闭环', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-test-'));
  try {
    const repo = path.join(tmp, 'repo');
    const ws = path.join(tmp, 'hub', 'workspaces', 'demo');
    const projects = path.join(tmp, 'hub', 'projects');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(projects, { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'hub-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'hub-test'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });

    const today = zonedParts(new Date(), 'Asia/Shanghai').date;
    const state = {
      schema: 2, rev: 0, status: 'active', timezone: 'Asia/Shanghai',
      projectId: 'demo', workflow: 'public-release', repo,
      current: { version: '1.0.0', status: 'published' },
      prepared: { status: 'ready', version: '1.0.1' },
      daily: { [today]: { approved: 0, submitted: 0, rejected: 0, approvedVersions: [] } },
      learnings: { version: 1, updatedAt: new Date().toISOString() },
      requirements: { next: [], history: [] },
      sentinel: { cursors: {}, cooldowns: {} },
      runs: [],
      circuitPolicy: { maxRejectsBeforePause: 1, maxDailyRejects: 2, maxConsecutiveFailures: 3, maxRunMinutes: 900, maxDailyCost: 20, requireApprovalFor: [] },
    };
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify(state, null, 2) + '\n');
    fs.writeFileSync(path.join(ws, 'state.v1.bak.json'), JSON.stringify(state, null, 2) + '\n');
    for (const d of ['runs', 'reports', 'reviews', 'research', 'tasks', 'requirements', 'specs']) fs.mkdirSync(path.join(ws, d), { recursive: true });
    fs.writeFileSync(path.join(projects, 'demo.json'), JSON.stringify({
      id: 'demo', name: 'Demo 项目', repo, workspace: ws, workflow: 'public-release', timezone: 'Asia/Shanghai', status: 'active',
    }, null, 2));
    const env = { CARLOS_FLYWHEEL_HOME: path.join(tmp, 'hub') };

    const list = run(['project', 'list', '--json'], env);
    assert.equal(list.code, 0);
    assert.equal(list.json.projects[0].id, 'demo');

    const status = run(['status', '--project', 'demo', '--json'], env);
    assert.equal(status.code, 0);
    assert.equal(status.json.project.id, 'demo');
    assert.equal(status.json.state.current.version, '1.0.0');

    const verify = run(['verify', '--project', 'demo', '--json'], env);
    assert.equal(verify.code, 0, verify.stderr || verify.stdout);
    assert.equal(verify.json.ok, true);

    const l1 = run(['learn', 'add', '--project', 'demo', '--type', 'lesson', '--summary', '先复现再修复，补负对照', '--direction', 'hub-smoke', '--json'], env);
    assert.equal(l1.code, 0, l1.stderr);
    assert.equal(l1.json.ok, true);
    assert.equal(l1.json.learning.status, 'open');
    const l2 = run(['learn', 'add', '--project', 'demo', '--type', 'lesson', '--summary', '先复现再修复，补负对照', '--direction', 'hub-smoke', '--json'], env);
    assert.equal(l2.json.duplicate, true);
    const l3 = run(['learn', 'list', '--project', 'demo', '--status', 'open', '--json'], env);
    assert.equal(l3.json.count, 1);

    const t1 = run(['task', 'add', '--project', 'demo', '--title', 'Flywheel 接入验证', '--priority', 'P1', '--json'], env);
    assert.equal(t1.code, 0, t1.stderr);
    assert.equal(t1.json.ok, true);
    const t2 = run(['task', 'claim', '--project', 'demo', '--id', t1.json.task.id, '--by', 'flywheel-test-run', '--json'], env);
    assert.equal(t2.json.task.status, 'in_progress');
    const t3 = run(['task', 'update', '--project', 'demo', '--id', t1.json.task.id, '--status', 'done', '--outcome', 'ok', '--json'], env);
    assert.equal(t3.json.task.status, 'done');
    const taskLines = fs.readFileSync(path.join(ws, 'task-graph.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(taskLines.some((x) => x.id === t1.json.task.id && x.status === 'done'));

    const j1 = run(['journal', 'start', '--project', 'demo', '--lock', 'prepare', '--window', '11:00', '--date', today, '--json'], env);
    assert.equal(j1.code, 0, j1.stderr);
    assert.equal(j1.json.ok, true);
    const j2 = run(['journal', 'step', '--project', 'demo', '--run', j1.json.runId, '--name', 'preflight', '--status', 'ok', '--json'], env);
    assert.equal(j2.json.ok, true);
    const j3 = run(['journal', 'finish', '--project', 'demo', '--run', j1.json.runId, '--result', 'skipped', '--json'], env);
    assert.equal(j3.json.ok, true);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.prepare')), false);
    assert.ok(fs.existsSync(path.join(ws, 'runs.jsonl')));

    const n1 = run(['journal', 'start', '--project', 'demo', '--lock', 'node', '--window', '0930', '--date', today, '--json'], env);
    assert.equal(n1.code, 0, n1.stderr || n1.stdout);
    assert.equal(n1.json.ok, true);
    assert.equal(path.basename(n1.json.lockFile), '.lock.node-0930');
    assert.equal(JSON.parse(fs.readFileSync(n1.json.runFile, 'utf8')).repo, repo);
    const n2 = run(['journal', 'start', '--project', 'demo', '--lock', 'node', '--window', '0930', '--date', today, '--json'], env);
    assert.equal(n2.code, 3);
    assert.equal(n2.json.code, 'LOCK_HELD');
    assert.equal(n2.json.holder.runId, n1.json.runId);
    const n3 = run(['journal', 'finish', '--project', 'demo', '--run', n1.json.runId, '--result', 'approved', '--json'], env);
    assert.equal(n3.code, 0, n3.stderr || n3.stdout);
    assert.equal(n3.json.ok, true);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-0930')), false);

    const a1 = run(['alert', 'raise', '--project', 'demo', '--level', 'P1', '--code', 'HUB_SMOKE', '--message', 'Flywheel 冒烟告警'], env);
    assert.equal(a1.json.ok, true);
    const a2 = run(['alert', 'list', '--project', 'demo', '--open'], env);
    assert.ok(a2.json.count >= 1);

    const rb = run(['state-rollback', 'check', '--project', 'demo'], env);
    assert.equal(rb.json.ok, true);

    const wh = run(['weekly-health', '--project', 'demo', '--dry-run'], env);
    assert.equal(wh.json.ok, true);
    assert.equal(wh.json.queue.open, 0);
    assert.equal(wh.json.queue.starving.length, 0);

    const verify2 = run(['verify', '--project', 'demo', '--json'], env);
    assert.equal(verify2.code, 0, verify2.stderr || verify2.stdout);
    assert.equal(verify2.json.state.rev > 0, true);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
  }
});
