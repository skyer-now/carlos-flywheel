import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');

function run(args, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

test('无 Carlos Flow 依赖的 generic 项目端到端可用', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-generic-'));
  try {
    const repo = path.join(tmp, 'repo');
    const workspace = path.join(tmp, 'workspace');
    const home = path.join(tmp, 'home');
    const projects = path.join(home, 'projects');
    for (const d of [repo, workspace, projects, path.join(workspace, 'runs'), path.join(workspace, 'reports'), path.join(workspace, 'research')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo', version: '0.1.0' }));
    fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'flywheel-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'flywheel-test'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
    const state = {
      schema: 2, rev: 0, status: 'active', timezone: 'Asia/Shanghai', projectId: 'demo',
      workflow: 'generic', current: { version: '0.1.0', status: 'published' },
      daily: {}, requirements: { next: [], history: [] }, sentinel: { cursors: {}, cooldowns: {} },
      learnings: { version: 1 }, runs: {}, postRelease: { reviews: {} },
    };
    fs.writeFileSync(path.join(workspace, 'state.json'), JSON.stringify(state, null, 2) + '\n');
    fs.writeFileSync(path.join(workspace, 'state.v1.bak.json'), JSON.stringify(state, null, 2) + '\n');
    fs.writeFileSync(path.join(projects, 'demo.json'), JSON.stringify({
      id: 'demo', name: 'Demo 通用项目', repo, workspace, workflow: 'generic', timezone: 'Asia/Shanghai', status: 'active',
    }, null, 2));
    const env = { CARLOS_FLYWHEEL_HOME: home };

    const verify = run(['verify', '--project', 'demo', '--json'], env);
    assert.equal(verify.code, 0, verify.stderr || verify.stdout);
    assert.equal(verify.json.ok, true);
    assert.equal(verify.json.project.workflow, 'generic');

    const learn = run(['learn', 'add', '--project', 'demo', '--type', 'lesson', '--summary', '通用项目可独立运行', '--json'], env);
    assert.equal(learn.code, 0, learn.stderr || learn.stdout);
    assert.equal(learn.json.ok, true);
    const task = run(['task', 'add', '--project', 'demo', '--title', '验证通用工作流', '--priority', 'P2', '--json'], env);
    assert.equal(task.code, 0, task.stderr || task.stdout);
    assert.equal(task.json.ok, true);
    const journal = run(['journal', 'start', '--project', 'demo', '--lock', 'summary', '--window', '22:00', '--date', '2026-12-31', '--json'], env);
    assert.equal(journal.code, 0, journal.stderr || journal.stdout);
    assert.equal(journal.json.ok, true);
    const finish = run(['journal', 'finish', '--project', 'demo', '--run', journal.json.runId, '--result', 'skipped', '--json'], env);
    assert.equal(finish.code, 0, finish.stderr || finish.stdout);
    const health = run(['weekly-health', '--project', 'demo', '--dry-run'], env);
    assert.equal(health.code, 0, health.stderr || health.stdout);
    assert.equal(health.json.ok, true);

    assert.ok(fs.readFileSync(path.join(workspace, 'learnings.jsonl'), 'utf8').trim().length > 0);
    assert.ok(fs.readFileSync(path.join(workspace, 'task-graph.jsonl'), 'utf8').trim().length > 0);
    assert.ok(fs.readFileSync(path.join(workspace, 'runs.jsonl'), 'utf8').trim().length > 0);
    const after = JSON.parse(fs.readFileSync(path.join(workspace, 'state.json'), 'utf8'));
    assert.ok(after.rev >= 1);
    assert.equal(after.runs.activeRunId, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
