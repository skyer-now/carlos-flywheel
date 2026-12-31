import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanContent } from '../scripts/public-manifest.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CLI = path.join(ROOT, 'bin', 'carlos-flywheel.mjs');

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of ['CARLOS_FLYWHEEL_LOG_HOME', 'CARLOS_FLYWHEEL_LOG_SOURCES', 'CARLOS_FLYWHEEL_SESSION_DB', 'CARLOS_FLYWHEEL_PROJECT', 'CARLOS_FLYWHEEL_WORKSPACE', 'CARLOS_FLYWHEEL_REPO', 'CARLOS_FLYWHEEL_PURE_WORKSPACE']) delete env[k];
  return { ...env, ...extra };
}
function run(args, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30000, windowsHide: true, env });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function makeProject(tmp) {
  const repo = path.join(tmp, 'demo-repo');
  const home = path.join(tmp, 'flywheel-home');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-repo', version: '1.0.0' }, null, 2) + '\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'isolation-test@example.invalid'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'isolation-test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
  const env = cleanEnv({ CARLOS_FLYWHEEL_HOME: home });
  const init = run(['init', '--repo', repo, '--id', 'demo', '--json'], env);
  assert.equal(init.code, 0, init.stderr || init.stdout);
  return { repo, home, env };
}

test('数据源隔离：generic 项目未配置日志源时 sentinel/log-review 跳过，且不读取伪造的旧日志目录', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-isolation-'));
  try {
    const { home, env } = makeProject(tmp);
    const fakeLegacy = path.join(tmp, 'fake-old-log-home');
    const date = '2026-12-30';
    fs.mkdirSync(path.join(fakeLegacy, 'gate-audit'), { recursive: true });
    fs.mkdirSync(path.join(fakeLegacy, 'judge', 'events'), { recursive: true });
    fs.mkdirSync(path.join(fakeLegacy, 'gate-usage'), { recursive: true });
    fs.writeFileSync(path.join(fakeLegacy, 'gate-audit', `${date}.jsonl`), JSON.stringify({ ts: `${date}T10:00:00+08:00`, type: 'decision', kind: 'blocked' }) + '\n');
    fs.writeFileSync(path.join(fakeLegacy, 'judge', 'events', `${date}.jsonl`), JSON.stringify({ ts: `${date}T10:00:00+08:00`, type: 'verdict' }) + '\n');
    fs.writeFileSync(path.join(fakeLegacy, 'gate-usage', `${date}.jsonl`), JSON.stringify({ ts: `${date}T10:00:00+08:00`, type: 'usage' }) + '\n');

    const fakeEnv = { ...env };
    fakeEnv[['CARLOS_FLOW', 'HOME'].join('_')] = fakeLegacy;
    fakeEnv[['CARLOS', 'PURE', 'WORKSPACE'].join('_')] = path.join(tmp, 'pure');

    const lr = run(['log-review', '--project', 'demo', '--date', date, '--dry-run'], fakeEnv);
    assert.equal(lr.code, 0, lr.stderr || lr.stdout);
    assert.equal(lr.json.ok, true);
    assert.equal(lr.json.skipped, true);
    assert.equal(lr.json.reason, 'log_source_not_configured');
    assert.equal(lr.json.counts.gateAudit.total, 0);
    assert.equal(lr.json.counts.judgeEvents.total, 0);
    assert.equal(lr.json.counts.gateUsage.total, 0);

    const sn = run(['sentinel', '--project', 'demo', '--date', date, '--dry-run'], fakeEnv);
    assert.equal(sn.code, 0, sn.stderr || sn.stdout);
    assert.equal(sn.json.ok, true);
    assert.equal(sn.json.skipped, true);
    assert.equal(sn.json.reason, 'log_source_not_configured');
    assert.equal(sn.json.newLines, 0);
    assert.deepEqual(sn.json.alerts, []);

    // 显式配置项目日志源后才读取该目录
    const pf = path.join(home, 'projects', 'demo.json');
    const project = JSON.parse(fs.readFileSync(pf, 'utf8'));
    project.logHome = fakeLegacy;
    fs.writeFileSync(pf, JSON.stringify(project, null, 2) + '\n');

    const lr2 = run(['log-review', '--project', 'demo', '--date', date, '--dry-run'], fakeEnv);
    assert.equal(lr2.code, 0, lr2.stderr || lr2.stdout);
    assert.notEqual(lr2.json.skipped, true);
    assert.equal(lr2.json.counts.gateAudit.total, 1);
    assert.equal(lr2.json.counts.judgeEvents.total, 1);
    assert.equal(lr2.json.counts.gateUsage.total, 1);

    const sn2 = run(['sentinel', '--project', 'demo', '--date', date, '--dry-run'], fakeEnv);
    assert.equal(sn2.code, 0, sn2.stderr || sn2.stdout);
    assert.notEqual(sn2.json.skipped, true);
    assert.ok(sn2.json.newLines >= 2, 'configured log sources should be consumed');

    // 未配置会话库时待实施计划扫描明确跳过（脚本需显式 workspace，不依赖宿主路径）
    const projectCfg = JSON.parse(fs.readFileSync(pf, 'utf8'));
    const scanEnv = cleanEnv({ CARLOS_FLYWHEEL_WORKSPACE: projectCfg.workspace, CARLOS_FLYWHEEL_REPO: projectCfg.repo });
    const scanScript = path.join(ROOT, 'adapters', 'public-release', 'scan-pending-plans.mjs');
    const sp = spawnSync(process.execPath, [scanScript, '--dry-run'], { cwd: ROOT, encoding: 'utf8', timeout: 30000, windowsHide: true, env: scanEnv });
    let spJson = null; try { spJson = JSON.parse(sp.stdout); } catch {}
    assert.equal(sp.status, 0, sp.stderr || sp.stdout);
    assert.equal(spJson.ok, true);
    assert.equal(spJson.skipped, true);
    assert.equal(spJson.reason, 'session_db_not_configured');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('公开扫描：注入的内部耦合词条会被报错，普通公开文本通过', () => {
  const clean = 'A generic local automation workspace with explicit log sources.';
  assert.deepEqual(scanContent(clean, [], { file: 'core/demo.mjs' }), []);
  for (const sample of [
    ['Cindy', 'Global'].join(''),
    ['cindy', 'brain'].join('-'),
    ['.', 'cindy'].join(''),
    ['CARLOS_FLOW', '_HOME'].join(''),
    ['CARLOS_PURE', '_WORKSPACE'].join(''),
    ['carlos', '-flow', '-public'].join(''),
    ['plugin-build/', 'carlos', '-flow'].join(''),
    ['公', '版'].join(''),
  ]) {
    const hits = scanContent(`const x = "${sample}";`, [], { file: 'core/demo.mjs' });
    assert.ok(hits.length > 0, `expected hit for injected sample: ${sample}`);
  }
});
