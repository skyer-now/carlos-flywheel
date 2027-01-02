import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of ['CARLOS_FLYWHEEL_LOG_HOME','CARLOS_FLYWHEEL_LOG_SOURCES','CARLOS_FLYWHEEL_SESSION_DB','CARLOS_FLYWHEEL_PROJECT','CARLOS_FLYWHEEL_WORKSPACE','CARLOS_FLYWHEEL_REPO','CARLOS_FLYWHEEL_TIMEZONE']) delete env[k];
  return { ...env, ...extra };
}
function runScript(script, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(HUB, script), ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env: cleanEnv({ CARLOS_FLYWHEEL_LANG: 'zh', ...env }) });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function runCli(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env: cleanEnv({ CARLOS_FLYWHEEL_LANG: 'zh', ...env }) });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function runAsync(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HUB, 'core', 'task-graph.mjs'), ...args], {
      cwd: HUB, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('close', (code) => {
      let json = null; try { json = JSON.parse(stdout); } catch {}
      resolve({ code, stdout, stderr, json });
    });
    child.on('error', (e) => resolve({ code: 1, stdout, stderr: String(e), json: null }));
  });
}

test('task next：按优先级/依赖选就绪任务，支持原子认领、空队列与非法参数负例', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-03-task-'));
  try {
    const add = (title, priority, deps = []) => {
      const args = ['add', '--workspace', ws, '--title', title, '--priority', priority];
      if (deps.length) args.push('--deps', deps.join(','));
      const r = runScript('core/task-graph.mjs', args);
      assert.equal(r.code, 0, r.stderr || r.stdout);
      return r.json.task;
    };
    const a = add('A-P1', 'P1');
    const b = add('B-P0-depA', 'P0', [a.id]);
    const c = add('C-P2', 'P2');
    const dRec = add('D-P0-missing-dep', 'P0');
    const graphFile = path.join(ws, 'task-graph.jsonl');
    const graphLines = fs.readFileSync(graphFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const legacyD = graphLines.find((t) => t.id === dRec.id); legacyD.deps = ['missing-task'];
    fs.writeFileSync(graphFile, graphLines.map((t) => JSON.stringify(t)).join('\n') + '\n');

    const n1 = runScript('core/task-graph.mjs', ['next', '--workspace', ws]);
    assert.equal(n1.code, 0, n1.stderr || n1.stdout);
    assert.equal(n1.json.ok, true);
    assert.equal(n1.json.task.id, a.id);
    assert.equal(n1.json.readyCount, 2);
    assert.equal(n1.json.claimed, false);

    const noBy = runScript('core/task-graph.mjs', ['next', '--workspace', ws, '--claim']);
    assert.equal(noBy.code, 2);
    assert.match(noBy.stderr, /--by/);
    assert.equal(runScript('core/task-graph.mjs', ['list', '--workspace', ws]).json.tasks.find((t) => t.id === a.id).status, 'queued');

    const claimed = runScript('core/task-graph.mjs', ['next', '--workspace', ws, '--claim', '--by', 'worker-1']);
    assert.equal(claimed.code, 0, claimed.stderr || claimed.stdout);
    assert.equal(claimed.json.task.id, a.id);
    assert.equal(claimed.json.task.status, 'in_progress');
    assert.equal(claimed.json.task.claimedBy, 'worker-1');
    assert.equal(claimed.json.claimed, true);

    const n2 = runScript('core/task-graph.mjs', ['next', '--workspace', ws]);
    assert.equal(n2.json.task.id, c.id, 'B 依赖 A 未完成、D 依赖缺失，应选 C');

    const done = runScript('core/task-graph.mjs', ['update', '--workspace', ws, '--id', a.id, '--status', 'done', '--outcome', 'done']);
    assert.equal(done.code, 0, done.stderr || done.stdout);
    const n3 = runScript('core/task-graph.mjs', ['next', '--workspace', ws]);
    assert.equal(n3.json.task.id, b.id, 'A 完成后 B(P0) 应优先于 C(P2)');

    const badStatus = runScript('core/task-graph.mjs', ['update', '--workspace', ws, '--id', c.id, '--status', 'not-a-status']);
    assert.equal(badStatus.code, 2);
    assert.match(badStatus.stderr, /无效任务状态/);
    assert.equal(runScript('core/task-graph.mjs', ['list', '--workspace', ws]).json.tasks.find((t) => t.id === c.id).status, 'queued');

    const emptyWs = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-03-empty-'));
    try {
      const empty = runScript('core/task-graph.mjs', ['next', '--workspace', emptyWs]);
      assert.equal(empty.code, 0);
      assert.equal(empty.json.ok, true);
      assert.equal(empty.json.task, null);
      assert.equal(empty.json.reason, 'no_ready_task');

      const single = runScript('core/task-graph.mjs', ['add', '--workspace', emptyWs, '--title', 'single', '--priority', 'P1']);
      const id = single.json.task.id;
      const [r1, r2] = await Promise.all([
        runAsync(['next', '--workspace', emptyWs, '--claim', '--by', 'A']),
        runAsync(['next', '--workspace', emptyWs, '--claim', '--by', 'B']),
      ]);
      assert.equal(r1.code, 0, r1.stderr); assert.equal(r2.code, 0, r2.stderr);
      const winners = [r1, r2].filter((r) => r.json && r.json.task);
      const empties = [r1, r2].filter((r) => r.json && r.json.task === null);
      assert.equal(winners.length, 1, JSON.stringify([r1.json, r2.json]));
      assert.equal(empties.length, 1);
      assert.equal(winners[0].json.task.id, id);
      const tasks = fs.readFileSync(path.join(emptyWs, 'task-graph.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(tasks.filter((t) => t.status === 'in_progress').length, 1);
    } finally {
      fs.rmSync(emptyWs, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('overview：汇总运行锁（active/expired/invalid）与告警（open/P0/P1），JSON 与人类输出一致且不泄露正文', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-03-ov-'));
  try {
    const repo = path.join(tmp, 'repo');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'repo', version: '1.0.0' }, null, 2) + '\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'ov@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'ov'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
    const env = { CARLOS_FLYWHEEL_HOME: home };
    const init = runCli(['init', '--repo', repo, '--id', 'demo', '--json'], env);
    assert.equal(init.code, 0, init.stderr || init.stdout);
    const ws = path.join(home, 'workspaces', 'demo');
    const runsDir = path.join(ws, 'runs');
    fs.writeFileSync(path.join(runsDir, '.lock.summary'), JSON.stringify({ runId: 'active-run', lockType: 'summary', sessionId: 'secret-session', expiresAt: '2999-01-01T00:00:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(runsDir, '.lock.node-1100'), JSON.stringify({ runId: 'old-run', lockType: 'node', expiresAt: '2000-01-01T00:00:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(runsDir, '.lock.bad'), '{bad json\n');
    const alerts = [
      { id: 'AL-1', ts: '2027-01-01T01:00:00+08:00', date: '2027-01-01', level: 'P0', code: 'CI_FAILED', message: 'secret alert body', version: '1.0.0', status: 'open' },
      { id: 'AL-2', ts: '2027-01-01T01:01:00+08:00', date: '2027-01-01', level: 'P1', code: 'TEST_FAILED', message: 'secret alert body 2', version: '1.0.0', status: 'open' },
      { id: 'AL-3', ts: '2027-01-01T01:02:00+08:00', date: '2027-01-01', level: 'P1', code: 'OLD', message: 'acked body', version: '1.0.0', status: 'acked' },
    ];
    fs.writeFileSync(path.join(ws, 'alerts.jsonl'), alerts.map((a) => JSON.stringify(a)).join('\n') + '\n');

    const ov = runCli(['overview', '--project', 'demo', '--json'], env);
    assert.equal(ov.code, 0, ov.stderr || ov.stdout);
    assert.equal(ov.json.ok, true);
    assert.equal(ov.json.locks.active, 1);
    assert.equal(ov.json.locks.expired, 1);
    assert.equal(ov.json.locks.invalid, 1);
    assert.equal(ov.json.locks.total, 3);
    assert.deepEqual(ov.json.locks.items.map((x) => x.status).sort(), ['active', 'expired', 'invalid']);
    for (const item of ov.json.locks.items) {
      assert.equal(Object.prototype.hasOwnProperty.call(item, 'sessionId'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(item, 'host'), false);
    }
    assert.equal(ov.json.alerts.total, 3);
    assert.equal(ov.json.alerts.open, 2);
    assert.equal(ov.json.alerts.p0, 1);
    assert.equal(ov.json.alerts.p1, 1);
    assert.equal(ov.json.alerts.recentOpen.length, 2);
    for (const item of ov.json.alerts.recentOpen) {
      assert.equal(Object.prototype.hasOwnProperty.call(item, 'message'), false);
    }
    const human = runCli(['overview', '--project', 'demo'], env);
    assert.equal(human.code, 0, human.stderr || human.stdout);
    assert.match(human.stdout, /运行锁：active 1 \/ expired 1 \/ invalid 1/);
    assert.match(human.stdout, /告警：open 2\/3（P0 1 \/ P1 1）/);
    assert.ok(!human.stdout.includes('secret alert body'));

    const docs = ['README.md', 'docs/cli.md'].map((f) => fs.readFileSync(path.join(HUB, f), 'utf8')).join('\n');
    assert.match(docs, /task next/);
    assert.match(docs, /no_ready_task/);
    assert.match(docs, /locks|运行锁/i);
    assert.match(docs, /alerts|告警/i);
    const help = runScript('core/task-graph.mjs', ['next', '--workspace', ws]);
    assert.equal(help.code, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
