import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');

function run(script, args) {
  const env = { ...process.env };
  for (const k of ['CARLOS_FLYWHEEL_PROJECT', 'CARLOS_FLYWHEEL_WORKSPACE', 'CARLOS_FLYWHEEL_REPO', 'CARLOS_FLYWHEEL_LOG_HOME', 'CARLOS_FLYWHEEL_SESSION_DB', 'CARLOS_FLYWHEEL_TIMEZONE']) delete env[k];
  const r = spawnSync(process.execPath, [path.join(HUB, script), ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const task = (ws, args) => run('core/task-graph.mjs', ['--workspace', ws, ...args]);
const learn = (ws, args) => run('core/learnings.mjs', ['--workspace', ws, ...args]);

test('任务上下文：task show 汇总依赖/反向依赖/blockers/关联经验；learn --task-id 关联与过滤', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-04-context-'));
  try {
    const a = task(ws, ['add', '--title', 'A', '--priority', 'P1']).json.task;
    const b = task(ws, ['add', '--title', 'B', '--priority', 'P0', '--deps', a.id]).json.task;
    const c = task(ws, ['add', '--title', 'C', '--priority', 'P2', '--deps', b.id]).json.task;
    const d = task(ws, ['add', '--title', 'D', '--priority', 'P0']).json.task;
    const graphFile = path.join(ws, 'task-graph.jsonl');
    const gl = fs.readFileSync(graphFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    gl.find((t) => t.id === d.id).deps = ['missing-task'];
    fs.writeFileSync(graphFile, gl.map((t) => JSON.stringify(t)).join('\n') + '\n');

    const lA = learn(ws, ['add', '--type', 'lesson', '--summary', '任务 A 的复盘经验', '--task-id', a.id]);
    assert.equal(lA.code, 0, lA.stderr || lA.stdout);
    assert.equal(lA.json.learning.taskId, a.id);
    const lAdup = learn(ws, ['add', '--type', 'lesson', '--summary', '任务 A 的复盘经验', '--task-id', a.id]);
    assert.equal(lAdup.json.duplicate, true);
    const lB = learn(ws, ['add', '--type', 'lesson', '--summary', '任务 B 的复盘经验', '--task-id', b.id]);
    assert.equal(lB.code, 0, lB.stderr || lB.stdout);
    const lNone = learn(ws, ['add', '--type', 'lesson', '--summary', '无任务关联经验']);
    assert.equal(lNone.json.learning.taskId, null);
    const filtered = learn(ws, ['list', '--task-id', a.id]);
    assert.equal(filtered.code, 0);
    assert.equal(filtered.json.count, 1);
    assert.equal(filtered.json.learnings[0].summary, '任务 A 的复盘经验');
    assert.equal(learn(ws, ['list']).json.count, 3);
    assert.equal(learn(ws, ['list', '--task-id', 'no-task']).json.count, 0);
    const rendered = learn(ws, ['render']);
    assert.equal(rendered.code, 0);
    assert.match(fs.readFileSync(path.join(ws, 'learnings.md'), 'utf8'), new RegExp('taskId=' + a.id));

    const showA = task(ws, ['show', a.id]);
    assert.equal(showA.code, 0, showA.stderr || showA.stdout);
    assert.equal(showA.json.ok, true);
    assert.equal(showA.json.ready, true);
    assert.deepEqual(showA.json.dependents.map((x) => x.id), [b.id]);
    assert.deepEqual(showA.json.blockers, []);
    assert.equal(showA.json.linkedLearningsCount, 1);
    assert.equal(showA.json.linkedLearnings[0].summary, '任务 A 的复盘经验');

    const showB = task(ws, ['show', b.id]);
    assert.equal(showB.code, 0);
    assert.equal(showB.json.ready, false);
    assert.deepEqual(showB.json.deps, [{ id: a.id, title: 'A', status: 'queued', done: false }]);
    assert.ok(showB.json.blockers.includes('waiting_dep:' + a.id), JSON.stringify(showB.json.blockers));
    assert.deepEqual(showB.json.dependents.map((x) => x.id), [c.id]);
    assert.equal(showB.json.linkedLearningsCount, 1);
    assert.equal(showB.json.linkedLearnings[0].taskId, b.id);

    const showD = task(ws, ['show', '--id', d.id]);
    assert.equal(showD.code, 0);
    assert.ok(showD.json.blockers.includes('missing_dep:missing-task'), JSON.stringify(showD.json.blockers));
    assert.deepEqual(showD.json.deps, [{ id: 'missing-task', title: null, status: 'missing', done: false }]);

    const missing = task(ws, ['show', 'T-doesnotexist']);
    assert.equal(missing.code, 1);
    assert.equal(missing.json.ok, false);
    assert.equal(missing.json.code, 'NOT_FOUND');
    const noId = task(ws, ['show']);
    assert.equal(noId.code, 2);
    assert.match(noId.stderr, /task show/);

    const next = task(ws, ['next']);
    assert.equal(next.code, 0);
    assert.equal(next.json.task.id, a.id);
    assert.ok(next.json.blockersCount >= 2);
    assert.ok(next.json.blockers.some((x) => x.id === b.id && x.reasons.includes('waiting_dep:' + a.id)));
    assert.ok(next.json.blockers.some((x) => x.id === d.id && x.reasons.includes('missing_dep:missing-task')));

    const doneA = task(ws, ['update', '--id', a.id, '--status', 'done', '--outcome', 'done']);
    assert.equal(doneA.code, 0);
    const showB2 = task(ws, ['show', b.id]);
    assert.equal(showB2.json.ready, true);
    assert.deepEqual(showB2.json.blockers, []);
    assert.equal(showB2.json.deps[0].done, true);
    assert.equal(showB2.json.deps[0].status, 'done');

    const next2 = task(ws, ['next']);
    assert.equal(next2.json.task.id, b.id);
    assert.ok(next2.json.blockers.some((x) => x.id === c.id && x.reasons.includes('waiting_dep:' + b.id)));
    const claimB = task(ws, ['next', '--claim', '--by', 'worker-ctx']);
    assert.equal(claimB.code, 0);
    assert.equal(claimB.json.task.id, b.id);
    assert.equal(claimB.json.task.status, 'in_progress');
    assert.equal(claimB.json.task.claimedBy, 'worker-ctx');
    const next3 = task(ws, ['next']);
    assert.equal(next3.json.task, null);
    assert.equal(next3.json.reason, 'no_ready_task');
    assert.ok(next3.json.blockers.some((x) => x.id === a.id && x.reasons.includes('status:done')) === false);
    assert.ok(next3.json.blockers.some((x) => x.id === b.id && x.reasons.includes('status:in_progress')));
    assert.ok(next3.json.blockers.some((x) => x.id === b.id && x.reasons.includes('claimed:worker-ctx')));

    const readme = fs.readFileSync(path.join(HUB, 'README.md'), 'utf8');
    const docs = fs.readFileSync(path.join(HUB, 'docs', 'cli.md'), 'utf8');
    for (const text of [readme, docs]) {
      assert.match(text, /task show/);
      assert.match(text, /--task-id/);
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
