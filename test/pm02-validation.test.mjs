import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderForward } from '../lib/cli/render.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
function run(script, args) {
  const r = spawnSync(process.execPath, [path.join(HUB, script), ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, CARLOS_FLYWHEEL_LANG: 'zh' },
  });
  let json = null; try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const task = (ws, args) => run('core/task-graph.mjs', ['--workspace', ws, ...args]);

test('FW-PM-02：task update done 需非空 outcome；负对照拒绝且状态/文件不变', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-pm02-'));
  try {
    const graph = path.join(ws, 'task-graph.jsonl');
    const add = task(ws, ['add', '--title', 'needs outcome', '--priority', 'P1']);
    assert.equal(add.code, 0, add.stdout);
    const id = add.json.task.id;
    const before = fs.readFileSync(graph, 'utf8');

    const missing = task(ws, ['update', '--id', id, '--status', 'done']);
    assert.equal(missing.code, 2, missing.stdout);
    assert.equal(missing.json.ok, false);
    assert.equal(missing.json.code, 'OUTCOME_REQUIRED');
    const afterMissing = task(ws, ['show', '--id', id]);
    assert.equal(afterMissing.json.task.status, 'queued');
    assert.equal(fs.readFileSync(graph, 'utf8'), before, '拒绝不得改 task-graph.jsonl');

    const blank = task(ws, ['update', '--id', id, '--status', 'done', '--outcome', '   ']);
    assert.equal(blank.code, 2, blank.stdout);
    assert.equal(blank.json.code, 'OUTCOME_REQUIRED');
    assert.equal(fs.readFileSync(graph, 'utf8'), before);

    const ok = task(ws, ['update', '--id', id, '--status', 'done', '--outcome', 'verified by test']);
    assert.equal(ok.code, 0, ok.stdout);
    assert.equal(ok.json.task.status, 'done');
    assert.equal(ok.json.task.outcome, 'verified by test');
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('FW-PM-02：task update/show 人类文案不再误报 added/已添加', () => {
  const base = { id: 'T-1', title: 'demo', priority: 'P1', status: 'done', outcome: 'ok' };
  for (const lang of ['en', 'zh', 'ja', 'ru']) {
    const updated = renderForward('task', 'update', { ok: true, task: base }, { lang });
    const shown = renderForward('task', 'show', { ok: true, task: base, blockers: [], linkedLearnings: [] }, { lang });
    assert.ok(updated && shown);
    assert.doesNotMatch(updated, /added|已添加/i, `${lang} update wording`);
    assert.doesNotMatch(shown, /added|已添加/i, `${lang} show wording`);
  }
  assert.match(renderForward('task', 'update', { ok: true, task: base }, { lang: 'en' }), /updated/i);
  assert.match(renderForward('task', 'update', { ok: true, task: base }, { lang: 'zh' }), /已更新任务/);
  assert.match(renderForward('task', 'show', { ok: true, task: base }, { lang: 'en' }), /^Task T-1/);
});
