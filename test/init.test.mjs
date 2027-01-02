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
    env: { ...process.env, CARLOS_FLYWHEEL_LANG: 'zh', ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

test('carlos-flywheel init：dry-run 不写盘，正式初始化生成配置/工作区/state/RUNBOOK 并通过 verify', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-init-'));
  try {
    const repo = path.join(tmp, 'demo-app');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-app', version: '1.2.3' }, null, 2) + '\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'init-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'init-test'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
    const env = { CARLOS_FLYWHEEL_HOME: home };

    const dry = run(['init', '--repo', repo, '--dry-run', '--json'], env);
    assert.equal(dry.code, 0, dry.stderr || dry.stdout);
    assert.equal(dry.json.ok, true);
    assert.equal(dry.json.dryRun, true);
    assert.equal(dry.json.id, 'demo-app');
    assert.equal(dry.json.project.workflow, 'generic');
    assert.equal(dry.json.workspace, path.join(home, 'workspaces', 'demo-app').replace(/\\/g, '/'));
    assert.equal(fs.existsSync(path.join(home, 'projects', 'demo-app.json')), false);
    assert.equal(fs.existsSync(path.join(home, 'workspaces', 'demo-app')), false);

    const init = run(['init', '--repo', repo, '--json'], env);
    assert.equal(init.code, 0, init.stderr || init.stdout);
    assert.equal(init.json.ok, true);
    assert.equal(init.json.id, 'demo-app');
    assert.equal(init.json.workflow, 'generic');
    const projectFile = path.join(home, 'projects', 'demo-app.json');
    const ws = path.join(home, 'workspaces', 'demo-app');
    assert.equal(fs.existsSync(projectFile), true);
    assert.equal(fs.existsSync(path.join(ws, 'state.json')), true);
    assert.equal(fs.existsSync(path.join(ws, 'state.v1.bak.json')), true);
    assert.equal(fs.existsSync(path.join(ws, 'RUNBOOK.md')), true);
    const state = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(state.schema, 2);
    assert.equal(state.rev, 1);
    assert.equal(state.projectId, 'demo-app');
    assert.equal(state.current_version, '1.2.3');
    assert.equal(state.current.version, '1.2.3');
    assert.equal(state.daily_target, 2);
    assert.equal(state.dailyTarget, 2);
    const runbook = fs.readFileSync(path.join(ws, 'RUNBOOK.md'), 'utf8');
    assert.ok(runbook.includes('demo-app'));
    assert.ok(runbook.includes('generic'));
    assert.ok(!runbook.includes('scripts/hub.mjs'));

    const verify = run(['verify', '--project', 'demo-app', '--json'], env);
    assert.equal(verify.code, 0, verify.stderr || verify.stdout);
    assert.equal(verify.json.ok, true);
    assert.equal(verify.json.checks.find((c) => c.id === 'runbook-contract').ok, true);
    const list = run(['project', 'list', '--json'], env);
    assert.equal(list.json.projects.some((p) => p.id === 'demo-app'), true);

    // 已存在项目/工作区拒绝覆盖且不破坏原文件
    const beforeProject = fs.readFileSync(projectFile, 'utf8');
    const beforeState = fs.readFileSync(path.join(ws, 'state.json'), 'utf8');
    const dup = run(['init', '--repo', repo, '--json'], env);
    assert.notEqual(dup.code, 0);
    assert.match(dup.stderr + dup.stdout, /已存在|拒绝覆盖/);
    assert.equal(fs.readFileSync(projectFile, 'utf8'), beforeProject);
    assert.equal(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'), beforeState);
    const dupWs = run(['init', '--repo', repo, '--id', 'other', '--workspace', ws], env);
    assert.notEqual(dupWs.code, 0);
    assert.equal(fs.existsSync(path.join(home, 'projects', 'other.json')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('carlos-flywheel init --dry-run：文本输出列出将创建项与下一步，且不写盘', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-init-dry-text-'));
  try {
    const repo = path.join(tmp, 'demo-app');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-app', version: '1.2.3' }, null, 2) + '\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'init-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'init-test'], { cwd: repo });
    const env = { CARLOS_FLYWHEEL_HOME: home };

    const dry = run(['init', '--repo', repo, '--dry-run'], env);
    assert.equal(dry.code, 0, dry.stderr || dry.stdout);
    assert.match(dry.stdout, /\[dry-run\]/);
    assert.match(dry.stdout, /配置：/);
    assert.match(dry.stdout, /工作区：/);
    assert.match(dry.stdout, /RUNBOOK\.md/);
    assert.match(dry.stdout, /state\.json/);
    for (const sub of ['runs/', 'reports/', 'requirements/', 'research/', 'reviews/', 'specs/', 'tasks/']) {
      assert.ok(dry.stdout.includes(sub), `文本输出缺少子目录 ${sub}`);
    }
    assert.ok(dry.stdout.includes('carlos-flywheel verify --project demo-app'), dry.stdout);

    // 负对照：dry-run 不创建项目配置与工作区
    assert.equal(fs.existsSync(path.join(home, 'projects', 'demo-app.json')), false);
    assert.equal(fs.existsSync(path.join(home, 'workspaces', 'demo-app')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('carlos-flywheel init：校验 repo、id、repo/workspace 与 workflow，支持自定义 --id/--workspace/--workflow', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-init-err-'));
  try {
    const repo = path.join(tmp, 'Some Repo');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'init-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'init-test'], { cwd: repo });
    const env = { CARLOS_FLYWHEEL_HOME: home };

    const notRepo = run(['init', '--repo', tmp, '--id', 'tmp'], env);
    assert.notEqual(notRepo.code, 0);
    assert.match(notRepo.stderr + notRepo.stdout, /Git 仓库|git/i);
    const missing = run(['init', '--repo', path.join(tmp, 'missing'), '--id', 'x'], env);
    assert.notEqual(missing.code, 0);
    const badId = run(['init', '--repo', repo, '--id', 'Bad ID!'], env);
    assert.notEqual(badId.code, 0);
    assert.match(badId.stderr + badId.stdout, /id 非法|id/);
    const same = run(['init', '--repo', repo, '--id', 'same', '--workspace', repo], env);
    assert.notEqual(same.code, 0);
    assert.match(same.stderr + same.stdout, /不能相同/);
    const badWorkflow = run(['init', '--repo', repo, '--id', 'x', '--workflow', 'nope'], env);
    assert.notEqual(badWorkflow.code, 0);

    const customWs = path.join(tmp, 'custom-ws');
    const ok = run(['init', '--repo', repo, '--id', 'my-demo', '--workspace', customWs, '--workflow', 'generic', '--json'], env);
    assert.equal(ok.code, 0, ok.stderr || ok.stdout);
    assert.equal(ok.json.id, 'my-demo');
    assert.equal(fs.existsSync(path.join(customWs, 'state.json')), true);
    assert.equal(fs.existsSync(path.join(home, 'projects', 'my-demo.json')), true);
    const project = JSON.parse(fs.readFileSync(path.join(home, 'projects', 'my-demo.json'), 'utf8'));
    assert.equal(project.repo.replace(/\\/g, '/'), repo.replace(/\\/g, '/'));
    assert.equal(project.workspace.replace(/\\/g, '/'), customWs.replace(/\\/g, '/'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
