import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isTestNoiseEvent, filterNoiseEvents } from '../core/log-noise.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CORE_DAILY = path.join(HUB, 'core', 'daily-log-review.mjs');
const POST_RELEASE = path.join(HUB, 'core', 'post-release-review.mjs');
const JOURNAL = path.join(HUB, 'core', 'run-journal.mjs');

function run(script, args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function makeWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-learning-'));
  fs.mkdirSync(path.join(ws, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({
    schema: 2, rev: 0, status: 'active', daily: {}, requirements: { next: [], history: [] },
    sentinel: { cursors: {}, cooldowns: {} }, postRelease: { reviews: {} },
  }, null, 2) + '\n');
  return ws;
}

test('log-noise：test-client 与 p0-fakeacc-* 被过滤', () => {
  assert.equal(isTestNoiseEvent({ platform: 'test-client' }), true);
  assert.equal(isTestNoiseEvent({ sessionID: 'p0-fakeacc-abc' }), true);
  assert.equal(isTestNoiseEvent({ platform: 'desktop', sessionID: 'real-session' }), false);
  const events = [{ platform: 'test-client' }, { sessionID: 'p0-fakeacc-x' }, { platform: 'cindy', kind: 'blocked' }];
  assert.equal(filterNoiseEvents(events).length, 1);
});

test('daily-log-review：测试噪声不进入计数与候选提示，纯噪声日志判 skipped', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-review-'));
  try {
    const home = path.join(tmp, 'logs');
    const ws = path.join(tmp, 'ws');
    fs.mkdirSync(path.join(home, 'gate-audit'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'reports'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'research'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({ schema: 2, rev: 0, daily: {} }, null, 2) + '\n');
    const ts = '2026-12-30T01:00:00.000Z';
    fs.writeFileSync(path.join(home, 'gate-audit', '2026-12-30.jsonl'), [
      JSON.stringify({ type: 'decision', kind: 'blocked', reason: 'quote', ts }),
      JSON.stringify({ type: 'decision', kind: 'blocked', reason: 'quote', ts, platform: 'test-client' }),
      JSON.stringify({ type: 'decision', kind: 'blocked', reason: 'quote', ts, sessionID: 'p0-fakeacc-noise' }),
      JSON.stringify({ type: 'run', kind: 'verify_result', ok: true, ts, platform: 'cindy' }),
    ].join('\n') + '\n');
    const real = run(CORE_DAILY, ['--workspace', ws, '--home', home, '--date', '2026-12-30', '--dry-run']);
    assert.equal(real.code, 0, real.stderr || real.stdout);
    assert.equal(real.json.status, 'done');
    assert.equal(real.json.counts.gateAudit.total, 2);
    assert.equal(real.json.counts.gateAudit.valid, 2);
    assert.equal(real.json.counts.gateAudit.friction['decision:blocked'], 1);
    assert.equal(real.json.candidateHints.length, 1);
    assert.equal(real.json.candidateHints[0].signal, 'decision:blocked');

    const noiseHome = path.join(tmp, 'noise-home');
    fs.mkdirSync(path.join(noiseHome, 'gate-audit'), { recursive: true });
    fs.writeFileSync(path.join(noiseHome, 'gate-audit', '2026-12-30.jsonl'), [
      JSON.stringify({ type: 'decision', kind: 'blocked', reason: 'quote', ts, platform: 'test-client' }),
      JSON.stringify({ type: 'decision', kind: 'blocked', reason: 'quote', ts, sessionID: 'p0-fakeacc-only' }),
    ].join('\n') + '\n');
    const onlyNoise = run(CORE_DAILY, ['--workspace', ws, '--home', noiseHome, '--date', '2026-12-30', '--dry-run']);
    assert.equal(onlyNoise.code, 0, onlyNoise.stderr || onlyNoise.stdout);
    assert.equal(onlyNoise.json.status, 'skipped');
    assert.equal(onlyNoise.json.candidateHints.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('post-release-review：effective / ineffective / skipped 三种结论按真实基线计算', () => {
  const ws = makeWorkspace();
  try {
    const baseState = {
      schema: 2, rev: 1, daily: {
        '2026-12-31': {
          logReview: { status: 'done', used: true, counts: { blocked: 2 }, candidateHints: [{ signal: 'blocked', count: 2 }] },
        },
      },
      postRelease: {
        reviews: {
          '1.0.0': { status: 'pending', dueDate: '2026-12-31', expectedEffect: { signal: 'blocked', baselineCount: 6 } },
        },
      },
    };
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify(baseState, null, 2) + '\n');
    const effective = run(POST_RELEASE, ['--workspace', ws, '--date', '2026-12-31', '--dry-run']);
    assert.equal(effective.code, 0, effective.stderr || effective.stdout);
    assert.equal(effective.json.results[0].verdict, 'effective');

    const ineffectiveState = JSON.parse(JSON.stringify(baseState));
    ineffectiveState.daily['2026-12-31'].logReview.counts.blocked = 7;
    ineffectiveState.daily['2026-12-31'].logReview.candidateHints = [{ signal: 'blocked', count: 7 }];
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify(ineffectiveState, null, 2) + '\n');
    const ineffective = run(POST_RELEASE, ['--workspace', ws, '--date', '2026-12-31', '--dry-run']);
    assert.equal(ineffective.json.results[0].verdict, 'ineffective');

    const skippedState = JSON.parse(JSON.stringify(baseState));
    skippedState.daily['2026-12-31'].logReview = { status: 'skipped', used: false, counts: {} };
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify(skippedState, null, 2) + '\n');
    const skipped = run(POST_RELEASE, ['--workspace', ws, '--date', '2026-12-31', '--dry-run']);
    assert.equal(skipped.json.results[0].verdict, 'inconclusive');
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('run-journal：节点锁 summary 互斥、收尾释放并写 runs.jsonl 投影', () => {
  const ws = makeWorkspace();
  try {
    const first = run(JOURNAL, ['start', '--workspace', ws, '--lock', 'summary', '--window', '22:00', '--date', '2026-12-31']);
    assert.equal(first.code, 0, first.stderr || first.stdout);
    assert.equal(first.json.ok, true);
    assert.ok(fs.existsSync(path.join(ws, 'runs', '.lock.summary')));
    const second = run(JOURNAL, ['start', '--workspace', ws, '--lock', 'summary', '--window', '22:00', '--date', '2026-12-31']);
    assert.equal(second.code, 3);
    assert.equal(second.json.code, 'LOCK_HELD');
    const finished = run(JOURNAL, ['finish', '--workspace', ws, '--run', first.json.runId, '--result', 'skipped']);
    assert.equal(finished.code, 0, finished.stderr || finished.stdout);
    assert.equal(finished.json.ok, true);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.summary')), false);
    const lines = fs.readFileSync(path.join(ws, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.event), ['start', 'finish']);
    const state = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(state.runs.activeRunId, null);
    assert.equal(state.runs.lastResult, 'skipped');

    // 陈旧锁（过期时间已过）可被回收，不会永久卡住节点
    fs.writeFileSync(path.join(ws, 'runs', '.lock.summary'), JSON.stringify({ runId: 'stale', expiresAt: '2000-01-01T00:00:00.000Z', ttlMinutes: 1 }) + '\n');
    const recovered = run(JOURNAL, ['start', '--workspace', ws, '--lock', 'summary', '--window', '22:00', '--date', '2026-12-31']);
    assert.equal(recovered.code, 0, recovered.stderr || recovered.stdout);
    assert.equal(recovered.json.ok, true);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('verify-alert-evidence：public-release 适配层复用核心证据核验，重复摩擦阈值可确认', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-evidence-'));
  try {
    const ws = path.join(tmp, 'ws');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(path.join(ws, 'runs'), { recursive: true });
    fs.mkdirSync(path.join(home, 'gate-audit'), { recursive: true });
    const ts = '2026-12-30T01:00:00.000Z';
    const events = [1, 2, 3, 4].map((i) => ({
      type: 'decision', kind: 'blocked', reason: 'scope', ts: `2026-12-30T01:0${i}:00.000Z`,
      hash: `hash-${i}`,
    }));
    fs.writeFileSync(path.join(home, 'gate-audit', '2026-12-30.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({
      schema: 2, rev: 0,
      requirements: {
        next: [{
          id: 'req-test', key: 'REPEATED_FRICTION:decision:blocked', code: 'REPEATED_FRICTION', severity: 'P1',
          title: '重复摩擦', status: 'queued',
          evidence: {
            code: 'REPEATED_FRICTION', signature: 'decision:blocked',
            logRefs: [1, 2, 3].map((line) => ({ file: 'gate-audit/2026-12-30.jsonl', line, kind: 'blocked', eventTs: ts })),
          },
        }],
        history: [],
      },
    }, null, 2) + '\n');
    const script = path.join(HUB, 'adapters', 'public-release', 'verify-alert-evidence.mjs');
    const res = run(script, ['--workspace', ws, '--home', home, '--id', 'req-test']);
    assert.equal(res.code, 0, res.stderr || res.stdout);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.count, 1);
    assert.equal(res.json.results[0].confirmed, true);
    assert.equal(res.json.results[0].verdict, 'confirmed');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
