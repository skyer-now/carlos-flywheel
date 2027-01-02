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
  const env = { ...process.env, CARLOS_FLYWHEEL_LANG: 'zh' };
  const r = spawnSync(process.execPath, [path.join(HUB, script), ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env });
  let json = null; try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const task = (ws, args) => run('core/task-graph.mjs', ['--workspace', ws, ...args]);
const learn = (ws, args) => run('core/learnings.mjs', ['--workspace', ws, ...args]);

test('FW-PM-01：task add 校验 priority 与 deps 存在性；拒绝不写 JSONL', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-pm01-'));
  try {
    const graph = path.join(ws, 'task-graph.jsonl');
    const badPrio = task(ws, ['add', '--title', 'bad-priority', '--priority', 'P5']);
    assert.equal(badPrio.code, 2, badPrio.stdout);
    assert.equal(badPrio.json.ok, false);
    assert.equal(badPrio.json.code, 'INVALID_PRIORITY');
    assert.equal(fs.existsSync(graph), false, '非法优先级不得写 task-graph.jsonl');

    const a = task(ws, ['add', '--title', 'A', '--priority', 'P1']);
    assert.equal(a.code, 0, a.stdout);
    const linesAfterA = fs.readFileSync(graph, 'utf8').trim().split('\n');
    assert.equal(linesAfterA.length, 1);

    const missingDep = task(ws, ['add', '--title', 'B', '--priority', 'P1', '--deps', 'T-doesnotexist']);
    assert.equal(missingDep.code, 2, missingDep.stdout);
    assert.equal(missingDep.json.ok, false);
    assert.equal(missingDep.json.code, 'DEP_NOT_FOUND');
    assert.deepEqual(missingDep.json.deps, ['T-doesnotexist']);
    assert.equal(fs.readFileSync(graph, 'utf8').trim().split('\n').length, 1, '缺失依赖不得写 JSONL');

    const b = task(ws, ['add', '--title', 'B', '--priority', 'P2', '--deps', a.json.task.id, '--json']);
    assert.equal(b.code, 0, b.stdout);
    assert.equal(fs.readFileSync(graph, 'utf8').trim().split('\n').length, 2);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('FW-PM-01：learn add --task-id 校验任务存在；拒绝不写 JSONL，合法任务可关联', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-pm01-learn-'));
  try {
    const graph = path.join(ws, 'task-graph.jsonl');
    const learningsFile = path.join(ws, 'learnings.jsonl');
    const missing = learn(ws, ['add', '--type', 'lesson', '--summary', 'missing task learning', '--task-id', 'T-missing']);
    assert.equal(missing.code, 2, missing.stdout);
    assert.equal(missing.json.ok, false);
    assert.equal(missing.json.code, 'TASK_NOT_FOUND');
    assert.equal(fs.existsSync(learningsFile), false, '任务不存在不得写 learnings.jsonl');

    const a = task(ws, ['add', '--title', 'A', '--priority', 'P1']);
    assert.equal(a.code, 0);
    const ok = learn(ws, ['add', '--type', 'lesson', '--summary', 'linked learning', '--task-id', a.json.task.id]);
    assert.equal(ok.code, 0, ok.stdout);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.learning.taskId, a.json.task.id);
    assert.equal(fs.readFileSync(learningsFile, 'utf8').trim().split('\n').length, 1);

    // 未传 --task-id 的历史用法仍可用（不写 taskId）
    const unlinked = learn(ws, ['add', '--type', 'lesson', '--summary', 'unlinked learning']);
    assert.equal(unlinked.code, 0, unlinked.stdout);
    assert.equal(unlinked.json.learning.taskId, null);
    assert.equal(fs.existsSync(graph), true);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
