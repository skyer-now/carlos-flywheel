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

function run(args, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, CARLOS_FLYWHEEL_LANG: 'zh', ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-obs-'));
  const repo = path.join(tmp, 'demo-repo');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-repo', version: '1.0.0' }, null, 2) + '\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'obs-test@example.invalid'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'obs-test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
  const env = { CARLOS_FLYWHEEL_HOME: home };
  const init = run(['init', '--repo', repo, '--id', 'demo', '--json'], env);
  assert.equal(init.code, 0, init.stderr || init.stdout);
  return { tmp, repo, home, ws: path.join(home, 'workspaces', 'demo'), env };
}

test('doctor：健康项目通过且只读不写 state；坏 JSONL 与锁文件被准确报告', () => {
  const { tmp, ws, env } = setup();
  try {
    const before = fs.readFileSync(path.join(ws, 'state.json'), 'utf8');
    const ok = run(['doctor', '--project', 'demo', '--json'], env);
    assert.equal(ok.code, 0, ok.stderr || ok.stdout);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.summary.errors, 0);
    assert.ok(ok.json.checks.some((c) => c.id === 'node' && c.ok));
    assert.ok(ok.json.checks.some((c) => c.id === 'runbook' && c.ok));
    assert.equal(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'), before);

    fs.appendFileSync(path.join(ws, 'learnings.jsonl'), '{bad json\n');
    fs.writeFileSync(path.join(ws, 'runs', '.lock.summary'), JSON.stringify({ runId: 'old-run', lockType: 'summary', expiresAt: '2000-01-01T00:00:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(ws, 'runs', '.lock.prepare'), JSON.stringify({ runId: 'active-run', lockType: 'prepare', expiresAt: '2999-01-01T00:00:00.000Z' }) + '\n');
    const bad = run(['doctor', '--project', 'demo', '--json'], env);
    assert.equal(bad.code, 1);
    assert.equal(bad.json.ok, false);
    const ids = bad.json.checks.filter((c) => !c.ok).map((c) => `${c.id}:${c.severity}`);
    assert.ok(ids.includes('jsonl:learnings.jsonl:error'));
    assert.ok(ids.some((x) => x.startsWith('run-lock:.lock.summary:')));
    assert.ok(ids.some((x) => x.startsWith('run-lock:.lock.prepare:')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('journal recover：默认 dry-run，不删锁；--apply 只清理过期锁并写审计事件', () => {
  const { tmp, ws, env } = setup();
  try {
    const runsDir = path.join(ws, 'runs');
    fs.writeFileSync(path.join(runsDir, '.lock.summary'), JSON.stringify({ runId: 'old-run', lockType: 'summary', expiresAt: '2000-01-01T00:00:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(runsDir, '.lock.prepare'), JSON.stringify({ runId: 'active-run', lockType: 'prepare', expiresAt: '2999-01-01T00:00:00.000Z' }) + '\n');
    const dry = run(['journal', 'recover', '--project', 'demo', '--json'], env);
    assert.equal(dry.code, 0, dry.stderr || dry.stdout);
    assert.equal(dry.json.dryRun, true);
    assert.equal(dry.json.expired.length, 1);
    assert.equal(dry.json.active.length, 1);
    assert.equal(dry.json.recovered, 0);
    assert.equal(fs.existsSync(path.join(runsDir, '.lock.summary')), true);
    assert.equal(fs.existsSync(path.join(runsDir, '.lock.prepare')), true);

    const applied = run(['journal', 'recover', '--project', 'demo', '--apply', '--json'], env);
    assert.equal(applied.code, 0, applied.stderr || applied.stdout);
    assert.equal(applied.json.dryRun, false);
    assert.equal(applied.json.recovered, 1);
    assert.equal(fs.existsSync(path.join(runsDir, '.lock.summary')), false);
    assert.equal(fs.existsSync(path.join(runsDir, '.lock.prepare')), true);
    const events = fs.readFileSync(path.join(ws, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(events.some((e) => e.event === 'recover' && e.runId === 'old-run'), true);

    const none = run(['journal', 'recover', '--project', 'demo', '--apply', '--json'], env);
    assert.equal(none.code, 0);
    assert.equal(none.json.expired.length, 0);
    assert.equal(none.json.active.length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('overview 与 weekly-health：汇总任务/经验/运行/发布后复盘并展示到看板与周报', () => {
  const { tmp, ws, env } = setup();
  try {
    assert.equal(run(['learn', 'add', '--project', 'demo', '--type', 'lesson', '--summary', '先复现再修复', '--json'], env).code, 0);
    assert.equal(run(['task', 'add', '--project', 'demo', '--title', '可验证任务', '--priority', 'P1', '--json'], env).code, 0);
    const j = run(['journal', 'start', '--project', 'demo', '--lock', 'summary', '--window', '11:00', '--json'], env);
    assert.equal(j.code, 0, j.stderr || j.stdout);
    assert.equal(run(['journal', 'finish', '--project', 'demo', '--run', j.json.runId, '--result', 'skipped', '--json'], env).code, 0);
    const stateFile = path.join(ws, 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    state.todayPlan = { date: '2026-12-31', slots: [{ id: 'summary-2200', title: '收尾', status: 'planned', startAt: '2026-12-31T22:00:00+08:00' }] };
    state.postRelease = { reviews: {
      '1.0.0': { status: 'done', postReview: { verdict: 'effective', reason: 'blocked 6 → 2' } },
      '1.0.1': { status: 'done', postReview: { verdict: 'ineffective', reason: 'blocked 6 → 6' } },
      '1.0.2': { status: 'done', postReview: { verdict: 'inconclusive', reason: '样本不足' } },
      '1.0.3': { status: 'pending' },
    } };
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');

    const ov = run(['overview', '--project', 'demo', '--json'], env);
    assert.equal(ov.code, 0, ov.stderr || ov.stdout);
    assert.equal(ov.json.tasks.open, 1);
    assert.equal(ov.json.learnings.open, 1);
    assert.equal(ov.json.runs.total, 2);
    assert.equal(ov.json.todayPlan === undefined, true);
    assert.equal(ov.json.state.todayPlan.slots[0].id, 'summary-2200');
    assert.deepEqual({ effective: ov.json.postRelease.effective, ineffective: ov.json.postRelease.ineffective, inconclusive: ov.json.postRelease.inconclusive, pending: ov.json.postRelease.pending }, { effective: 1, ineffective: 1, inconclusive: 1, pending: 1 });
    assert.equal(ov.json.postRelease.total, 4);
    const human = run(['overview', '--project', 'demo'], env);
    assert.equal(human.code, 0);
    assert.match(human.stdout, /状态看板/);
    assert.match(human.stdout, /发布后复盘：4/);

    const wh = run(['weekly-health', '--project', 'demo'], env);
    assert.equal(wh.code, 0, wh.stderr || wh.stdout);
    assert.equal(wh.json.postRelease.effective, 1);
    assert.equal(wh.json.postRelease.ineffective, 1);
    assert.equal(wh.json.postRelease.inconclusive, 1);
    assert.equal(wh.json.postRelease.pending, 1);
    const md = fs.readFileSync(path.join(ws, 'reports', `weekly-health-${zonedParts(new Date(), 'Asia/Shanghai').date}.md`), 'utf8');
    assert.match(md, /发布后复盘：4 条/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
