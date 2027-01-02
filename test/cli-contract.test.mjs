import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WORKFLOWS, FORWARD } from '../lib/cli/commands.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');

function runCli(args, env = {}) {
  const clean = { ...process.env };
  for (const k of ['CARLOS_FLYWHEEL_LOG_HOME', 'CARLOS_FLYWHEEL_LOG_SOURCES', 'CARLOS_FLYWHEEL_SESSION_DB', 'CARLOS_FLYWHEEL_PROJECT', 'CARLOS_FLYWHEEL_WORKSPACE', 'CARLOS_FLYWHEEL_REPO']) delete clean[k];
  if (!clean.CARLOS_FLYWHEEL_LANG) clean.CARLOS_FLYWHEEL_LANG = 'zh';
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...clean, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function setupGeneric() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-cli-contract-'));
  const repo = path.join(tmp, 'demo-repo');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-repo', version: '1.0.0' }, null, 2) + '\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'contract-test@example.invalid'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'contract-test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
  const env = { CARLOS_FLYWHEEL_HOME: home };
  const init = runCli(['init', '--repo', repo, '--id', 'demo', '--json'], env);
  assert.equal(init.code, 0, init.stderr || init.stdout);
  return { tmp, repo, home, env };
}

test('workflow 清理与命令表契约：只保留有效 workflow；FORWARD 每条都有实现且 generic 可派发', () => {
  assert.deepEqual([...WORKFLOWS].sort(), ['generic', 'public-release']);
  for (const [cmd, def] of Object.entries(FORWARD)) {
    const coreOk = Boolean(def.script) && fs.existsSync(path.join(HUB, 'core', def.script));
    const adapterOk = Boolean(def.adapter) && fs.existsSync(path.join(HUB, 'adapters', 'public-release', def.adapter));
    assert.ok(coreOk || adapterOk, `FORWARD[${cmd}] 缺少实现（core=${def.script} adapter=${def.adapter}）`);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-wf-'));
  try {
    const repo = path.join(tmp, 'repo');
    const home = path.join(tmp, 'home');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'wf-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'wf-test'], { cwd: repo });
    for (const wf of ['pure-market', 'self-heal']) {
      const r = runCli(['init', '--repo', repo, '--id', 'wf-' + wf, '--workflow', wf], { CARLOS_FLYWHEEL_HOME: home });
      assert.notEqual(r.code, 0, `${wf} should be rejected`);
      assert.match(r.stderr + r.stdout, /未知 workflow/);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI 契约：覆盖全部 FORWARD 命令；generic scan-pending-plans 明确 skipped；adapter-only 命令给出结构化说明', () => {
  const { tmp, env } = setupGeneric();
  try {
    for (const [cmd, def] of Object.entries(FORWARD)) {
      const r = runCli([cmd, '--project', 'demo'], env);
      const combined = `${r.stdout}\n${r.stderr}`;
      assert.ok(!combined.includes('脚本不存在'), `${cmd} 不应返回脚本不存在：${combined.slice(0, 300)}`);
      if (cmd === 'scan-pending-plans') {
        assert.equal(r.code, 0, combined);
        assert.equal(r.json.ok, true);
        assert.equal(r.json.skipped, true);
        assert.equal(r.json.reason, 'session_db_not_configured');
      } else if (def.adapter && !def.script) {
        assert.equal(r.code, 2, combined);
        assert.equal(r.json.ok, false);
        assert.equal(r.json.code, 'WORKFLOW_ADAPTER_MISSING');
        assert.equal(r.json.command, cmd);
      } else {
        assert.notEqual(r.code, null, `${cmd} 未返回退出码`);
        assert.ok(r.code === 0 || r.code === 1 || r.code === 2 || r.code === 3, `${cmd} 退出码异常：${r.code}`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
