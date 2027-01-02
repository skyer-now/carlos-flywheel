import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WORKFLOWS, FORWARD } from '../lib/cli/commands.mjs';
import { parseNpmPackJson, resolveNpmInvocation } from '../core/npm-runner.mjs';
import { readState, schedulesDigest, verifySchedulesLock, zonedParts } from '../core/state-io.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');
const PKG = JSON.parse(fs.readFileSync(path.join(HUB, 'package.json'), 'utf8'));

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of ['CARLOS_FLYWHEEL_LOG_HOME', 'CARLOS_FLYWHEEL_LOG_SOURCES', 'CARLOS_FLYWHEEL_SESSION_DB', 'CARLOS_FLYWHEEL_PROJECT', 'CARLOS_FLYWHEEL_WORKSPACE', 'CARLOS_FLYWHEEL_REPO', 'CARLOS_FLYWHEEL_TIMEZONE']) delete env[k];
  return { ...env, ...extra };
}
function runCli(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env: cleanEnv({ CARLOS_FLYWHEEL_LANG: 'zh', ...env }) });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function runScript(script, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(HUB, script), ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env: cleanEnv({ CARLOS_FLYWHEEL_LANG: 'zh', ...env }) });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function makeGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: path.basename(dir), version: '1.0.0' }, null, 2) + '\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'phase3-test@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'phase3-test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
}
function setupProject(tmp, { id = 'demo', timezone = null } = {}) {
  const repo = path.join(tmp, `${id}-repo`);
  const home = path.join(tmp, `${id}-home`);
  makeGitRepo(repo);
  const args = ['init', '--repo', repo, '--id', id, '--json'];
  if (timezone) args.push('--timezone', timezone);
  const env = { CARLOS_FLYWHEEL_HOME: home };
  const init = runCli(args, env);
  assert.equal(init.code, 0, init.stderr || init.stdout);
  return { repo, home, ws: path.join(home, 'workspaces', id), env };
}

test('CLI 体验：--version、全部 FORWARD --help、中文错误提示与 project show 风格', () => {
  const ver = runCli(['--version']);
  assert.equal(ver.code, 0, ver.stderr);
  assert.ok(ver.stdout.includes(PKG.version), ver.stdout);
  for (const cmd of Object.keys(FORWARD)) {
    const h = runCli([cmd, '--help']);
    assert.equal(h.code, 0, `${cmd} --help failed: ${h.stderr}`);
    assert.ok(h.stdout.includes(`carlos-flywheel ${cmd}`), h.stdout.slice(0, 120));
    assert.ok(h.stdout.includes('用法：') && h.stdout.includes('示例：'), `${cmd} --help missing usage/example`);
    assert.ok(!h.stdout.includes('See header'), `${cmd} --help still refers to header`);
  }
  const sbHelp = runCli(['sandbox', '--help']);
  assert.equal(sbHelp.code, 0, sbHelp.stderr);
  assert.ok(sbHelp.stdout.includes('参数数组') && sbHelp.stdout.includes('不支持') && sbHelp.stdout.includes('管道'), sbHelp.stdout);
  assert.ok(sbHelp.stdout.includes('scripts/check.mjs'));
  const wtHelp = runCli(['worktree', '--help']);
  assert.equal(wtHelp.code, 0, wtHelp.stderr);
  assert.ok(wtHelp.stdout.includes('.worktrees/carlos-worktree-') && wtHelp.stdout.includes('--path') && wtHelp.stdout.includes('项目仓库外'), wtHelp.stdout);
  const bad = runCli(['no-such-command']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /错误：|错误:/);
  assert.match(bad.stderr, /提示：|提示:/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-p3-cli-'));
  try {
    const { env, ws } = setupProject(tmp);
    const show = runCli(['project', 'show', 'demo'], env);
    assert.equal(show.code, 0, show.stderr);
    for (const label of ['项目：', '工作流：', '时区：', '仓库：', '工作区：']) assert.ok(show.stdout.includes(label), show.stdout);
    let parsed = null; try { JSON.parse(show.stdout); } catch {}
    assert.equal(parsed, null, 'project show 默认应为人类可读输出');
    const showJson = runCli(['project', 'show', 'demo', '--json'], env);
    assert.equal(showJson.code, 0);
    assert.equal(showJson.json.id, 'demo');

    // overview 健康错误时 ok=false 且退出码 1，仍输出看板
    fs.writeFileSync(path.join(ws, 'state.json'), '{bad json\n');
    const ov = runCli(['overview', '--project', 'demo', '--json'], env);
    assert.equal(ov.code, 1, ov.stderr || ov.stdout);
    assert.equal(ov.json.ok, false);
    assert.equal(ov.json.health.ok, false);
    const ovHuman = runCli(['overview', '--project', 'demo'], env);
    assert.equal(ovHuman.code, 1);
    assert.match(ovHuman.stdout, /❌/);

    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({ schema: 2, rev: 0, status: 'active' }, null, 2) + '\n');
    const cfgFile = path.join(env.CARLOS_FLYWHEEL_HOME, 'projects', 'demo.json');
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    cfg.workflow = 'pure-market';
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
    const v = runCli(['verify', '--project', 'demo', '--json'], env);
    assert.notEqual(v.code, 0);
    assert.ok(v.json.checks.some((c) => c.id === 'config' && !c.ok && /未知 workflow/.test(c.detail)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify/doctor 一致校验 schedulesLock digest；项目时区驱动日期输出', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-p3-state-'));
  try {
    const { env, ws } = setupProject(tmp, { id: 'tzproj', timezone: 'UTC' });
    const stateFile = path.join(ws, 'state.json');
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    st.schedules = { windows: ['11:00', '17:00'] };
    st.schedulesLock = { version: 1, digest: '0'.repeat(64), updatedAt: new Date().toISOString(), by: 'test' };
    fs.writeFileSync(stateFile, JSON.stringify(st, null, 2) + '\n');
    const vBad = runCli(['verify', '--project', 'tzproj', '--json'], env);
    const dBad = runCli(['doctor', '--project', 'tzproj', '--json'], env);
    assert.equal(vBad.code, 1);
    assert.equal(dBad.code, 1);
    const vc = vBad.json.checks.find((c) => c.id === 'schedules-lock');
    const dc = dBad.json.checks.find((c) => c.id === 'schedules-lock');
    assert.ok(vc && !vc.ok && dc && !dc.ok, JSON.stringify({ vc, dc }));
    assert.equal(vc.detail, dc.detail);

    st.schedulesLock.digest = schedulesDigest(st.schedules);
    fs.writeFileSync(stateFile, JSON.stringify(st, null, 2) + '\n');
    const vOk = runCli(['verify', '--project', 'tzproj', '--json'], env);
    const dOk = runCli(['doctor', '--project', 'tzproj', '--json'], env);
    assert.equal(vOk.code, 0, vOk.stderr || vOk.stdout);
    assert.equal(dOk.code, 0, dOk.stderr || dOk.stdout);
    assert.equal(vOk.json.checks.find((c) => c.id === 'schedules-lock').ok, true);
    assert.equal(dOk.json.checks.find((c) => c.id === 'schedules-lock').ok, true);

    const cfg = JSON.parse(fs.readFileSync(path.join(env.CARLOS_FLYWHEEL_HOME, 'projects', 'tzproj.json'), 'utf8'));
    assert.equal(cfg.timezone, 'UTC');
    const start = runCli(['journal', 'start', '--project', 'tzproj', '--lock', 'summary', '--window', '11:00', '--json'], env);
    assert.equal(start.code, 0, start.stderr || start.stdout);
    const expectedUtcDate = zonedParts(new Date(), 'UTC').date;
    assert.equal(start.json.date, expectedUtcDate);
    const p = zonedParts(new Date('2026-12-31T23:30:00Z'), 'UTC');
    assert.equal(p.date, '2026-12-31');
    assert.equal(p.iso, '2026-12-31T23:30:00+00:00');
    assert.equal(zonedParts(new Date('2026-12-31T23:30:00Z'), 'Asia/Shanghai').date, '2027-01-01');
    runCli(['journal', 'finish', '--project', 'tzproj', '--run', start.json.runId, '--result', 'skipped'], env);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('state-rollback：schedulesLock digest 损坏时默认拒绝，--repair-schedules-lock 显式修复', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-p3-rollback-'));
  try {
    fs.mkdirSync(path.join(ws, 'runs'), { recursive: true });
    const stateFile = path.join(ws, 'state.json');
    const backupFile = path.join(ws, 'state.v1.bak.json');
    const cur = {
      schema: 2, rev: 3, status: 'active', marker: 'current', schedules: { a: 1 },
      schedulesLock: { version: 2, digest: 'f'.repeat(64), updatedAt: new Date().toISOString(), by: 'broken' },
    };
    const backup = {
      schema: 2, rev: 1, status: 'active', marker: 'backup', schedules: { b: 2 },
      schedulesLock: { version: 1, digest: schedulesDigest({ b: 2 }), updatedAt: new Date().toISOString(), by: 'test' },
    };
    fs.writeFileSync(stateFile, JSON.stringify(cur, null, 2) + '\n');
    fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2) + '\n');
    const before = fs.readFileSync(stateFile, 'utf8');
    const denied = runScript('core/state-rollback.mjs', ['restore', '--workspace', ws, '--apply']);
    assert.equal(denied.code, 1);
    assert.equal(denied.json.ok, false);
    assert.equal(denied.json.code, 'SCHEDULES_LOCK_CORRUPT');
    assert.equal(fs.readFileSync(stateFile, 'utf8'), before);

    const repaired = runScript('core/state-rollback.mjs', ['restore', '--workspace', ws, '--apply', '--repair-schedules-lock']);
    assert.equal(repaired.code, 0, repaired.stderr || repaired.stdout);
    assert.equal(repaired.json.ok, true);
    assert.equal(repaired.json.repairSchedulesLock, true);
    const after = readState(ws);
    assert.equal(after.marker, 'backup');
    assert.equal(after.schedulesLock.version, 3);
    assert.equal(after.schedulesLock.digest, schedulesDigest({ b: 2 }));
    assert.equal(verifySchedulesLock(after).ok, true);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('跨平台安全：npm 参数数组/解析兼容、worktree 默认在项目内且 remove 失败非零、sandbox 跳过符号链接', (t) => {
  for (const f of ['adapters/public-release/verify-release.mjs', 'adapters/public-release/window-preflight.mjs', 'scripts/check-pack.mjs']) {
    const src = fs.readFileSync(path.join(HUB, f), 'utf8');
    assert.ok(!/shell:\s*true/.test(src), `${f} 仍包含 shell:true`);
  }
  assert.equal(resolveNpmInvocation().shell, false);
  const sample = 'npm notice test\n' + JSON.stringify([{ filename: 'demo.tgz', files: [{ path: 'README.md' }, { path: 'LICENSE' }] }]) + '\n' + JSON.stringify({ trailing: true });
  const parsed = parseNpmPackJson(sample);
  assert.equal(parsed.filename, 'demo.tgz');
  assert.deepEqual(parsed.files.map((x) => x.path), ['README.md', 'LICENSE']);
  const parsedObj = parseNpmPackJson('prefix line\n' + JSON.stringify({ filename: 'x.tgz', files: [{ path: 'package.json' }] }) + '\nnoise');
  assert.equal(parsedObj.filename, 'x.tgz');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-p3-safe-'));
  try {
    const repo = path.join(tmp, 'repo');
    makeGitRepo(repo);
    const created = runScript('core/worktree-isolate.mjs', ['create', '--repo', repo, '--name', 'exp1']);
    assert.equal(created.code, 0, created.stderr || created.stdout);
    assert.ok(created.json.path.startsWith(path.resolve(repo) + path.sep), created.json.path);
    assert.equal(fs.existsSync(created.json.path), true);
    const removed = runScript('core/worktree-isolate.mjs', ['remove', '--repo', repo, '--name', 'exp1']);
    assert.equal(removed.code, 0, removed.stderr || removed.stdout);
    assert.equal(fs.existsSync(created.json.path), false);
    const removedAgain = runScript('core/worktree-isolate.mjs', ['remove', '--repo', repo, '--name', 'exp1']);
    assert.notEqual(removedAgain.code, 0);
    assert.equal(removedAgain.json.ok, false);
    assert.equal(removedAgain.json.code, 'WORKTREE_REMOVE_FAILED');

    const ws = path.join(tmp, 'sandbox-ws');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'keep.txt'), 'ok\n');
    const secret = path.join(tmp, 'secret.txt');
    fs.writeFileSync(secret, 'top-secret\n');
    let linked = false;
    try { fs.symlinkSync(secret, path.join(ws, 'leak.txt'), 'file'); linked = true; } catch { /* Windows 无权限时跳过断言 */ }
    if (linked) {
      const cmd = 'node -e "console.log(require(\'fs\').readdirSync(\'.\').sort().join(\',\'))"';
      const sb = runScript('core/sandbox-run.mjs', ['--workspace', ws, '--cmd', cmd]);
      assert.equal(sb.code, 0, sb.stderr || sb.stdout);
      assert.ok(sb.json.output.includes('keep.txt'), sb.json.output);
      assert.ok(!sb.json.output.includes('leak.txt'), sb.json.output);
    } else {
      t.diagnostic('symlink not permitted; sandbox symlink assertion skipped');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('文档/发布配置：README 用户视角、CHANGELOG、内部文档移除、engines/CI/prepublishOnly 约定', () => {
  const readme = fs.readFileSync(path.join(HUB, 'README.md'), 'utf8');
  assert.ok(!readme.includes('曾用暂名'));
  assert.ok(!readme.includes('当前仓库已按公开发布准备'));
  assert.match(readme, /Five-minute quickstart|quickstart/i);
  assert.match(readme, /boundaries/i);
  assert.match(readme, /Exit codes/i);
  assert.match(readme, /argument array/i);
  assert.match(readme, /not supported/i);
  assert.match(readme, /\.worktrees\/carlos-worktree-/);
  assert.match(readme, /--path/);
  assert.match(readme, /task show/);
  assert.match(readme, /--task-id/);
  const cliDoc = fs.readFileSync(path.join(HUB, 'docs', 'cli.md'), 'utf8');
  assert.match(cliDoc, /sandbox --cmd/);
  assert.match(cliDoc, /argument array/);
  assert.match(cliDoc, /unsupported/i);
  assert.match(cliDoc, /scripts\/check\.mjs/);
  assert.match(cliDoc, /\.worktrees\/carlos-worktree-/);
  assert.match(cliDoc, /outside the repo/);
  assert.match(cliDoc, /WORKTREE_REMOVE_FAILED/);
  const changelog = fs.readFileSync(path.join(HUB, 'CHANGELOG.md'), 'utf8');
  assert.match(changelog, /sandbox --cmd/);
  assert.match(changelog, /worktree/);
  assert.equal(fs.existsSync(path.join(HUB, 'CHANGELOG.md')), true);
  assert.equal(fs.existsSync(path.join(HUB, 'docs', 'cli.md')), true);
  assert.equal(fs.existsSync(path.join(HUB, 'docs', 'license-audit.md')), true);
  assert.equal(fs.existsSync(path.join(HUB, 'docs', 'run-journal-pilot.md')), false);
  assert.equal(fs.existsSync(path.join(HUB, 'docs', 'duplicate-commands.md')), false);
  for (const f of fs.readdirSync(path.join(HUB, 'docs'))) {
    const text = fs.readFileSync(path.join(HUB, 'docs', f), 'utf8');
    assert.ok(!/node\s+node\s/.test(text), `${f} 仍含重复 node`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(HUB, 'package.json'), 'utf8'));
  assert.ok(pkg.engines && /20/.test(pkg.engines.node));
  assert.match(pkg.scripts.prepublishOnly, /npm test/);
  assert.ok(pkg.files.includes('docs/cli.md') && pkg.files.includes('CHANGELOG.md'));
  assert.ok(pkg.files.includes('docs/i18n.md'));
  assert.ok(pkg.files.includes('README.zh-CN.md') && pkg.files.includes('README.ja.md') && pkg.files.includes('README.ru.md'));
  assert.ok(!pkg.files.includes('docs/run-journal-pilot.md') && !pkg.files.includes('docs/duplicate-commands.md'));
  const yml = fs.readFileSync(path.join(HUB, '.github', 'workflows', 'privacy.yml'), 'utf8');
  assert.match(yml, /windows-latest/);
  assert.match(yml, /ubuntu-latest/);
  assert.match(yml, /matrix/);
});

test('migrate --force 明确合并语义：保留目标已有文件并备份，报告仍落盘', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-p3-migrate-'));
  try {
    const oldRoot = path.join(tmp, 'old');
    const oldWs = path.join(oldRoot, 'workspaces', 'merge');
    const dataHome = path.join(tmp, 'data');
    fs.mkdirSync(path.join(oldRoot, 'projects'), { recursive: true });
    fs.mkdirSync(oldWs, { recursive: true });
    fs.writeFileSync(path.join(oldRoot, 'projects', 'merge.json'), JSON.stringify({ id: 'merge', name: 'Merge', workspace: oldWs, workflow: 'generic' }, null, 2));
    fs.writeFileSync(path.join(oldWs, 'state.json'), JSON.stringify({ schema: 2, rev: 1, workdir: oldWs }, null, 2));
    const existingWs = path.join(dataHome, 'workspaces', 'merge');
    fs.mkdirSync(existingWs, { recursive: true });
    fs.writeFileSync(path.join(existingWs, 'existing-only.txt'), 'keep-me\n');
    fs.mkdirSync(path.join(dataHome, 'projects'), { recursive: true });
    fs.writeFileSync(path.join(dataHome, 'projects', 'merge.json'), JSON.stringify({ id: 'merge', marker: 'old-dest' }, null, 2));
    const r = spawnSync(process.execPath, [path.join(HUB, 'scripts', 'migrate-to-flywheel.mjs'), '--project', 'merge', '--from', oldRoot, '--data-home', dataHome, '--apply', '--force'], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.equal(fs.readFileSync(path.join(existingWs, 'existing-only.txt'), 'utf8'), 'keep-me\n');
    assert.equal(fs.existsSync(path.join(out.backupDir, 'workspaces', 'merge', 'existing-only.txt')), true);
    assert.ok(out.reportFile && fs.existsSync(out.reportFile));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('子进程辅助调用失败不再静默吞错：journal finish 返回 budgetError，post-release 返回 learningErrors', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-p3-sub-'));
  try {
    const probe = path.join(tmp, 'probe-link');
    fs.writeFileSync(probe, 'x');
    let linked = false;
    try { fs.symlinkSync(probe, path.join(tmp, 'probe-dst'), 'file'); linked = true; } catch { /* ignore */ }
    if (!linked) { t.skip('当前环境不允许创建符号链接，跳过锁故障注入'); return; }

    // 1) run-journal finish → circuit-breaker 失败
    const ws1 = path.join(tmp, 'ws1');
    fs.mkdirSync(path.join(ws1, 'runs'), { recursive: true });
    fs.writeFileSync(path.join(ws1, 'state.json'), JSON.stringify({ schema: 2, rev: 0, status: 'active' }, null, 2) + '\n');
    const started = runScript('core/run-journal.mjs', ['start', '--workspace', ws1, '--lock', 'summary', '--window', '11:00']);
    assert.equal(started.code, 0, started.stderr || started.stdout);
    const target = path.join(tmp, 'circuit-lock-target');
    fs.writeFileSync(target, 'x');
    fs.symlinkSync(target, path.join(ws1, 'runs', '.circuit.lock'), 'file');
    const finished = runScript('core/run-journal.mjs', ['finish', '--workspace', ws1, '--run', started.json.runId, '--result', 'skipped']);
    assert.equal(finished.code, 1, finished.stderr || finished.stdout);
    assert.equal(finished.json.ok, false);
    assert.equal(finished.json.budgetError.code, 'CIRCUIT_RECORD_FAILED');
    const events = fs.readFileSync(path.join(ws1, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.event === 'budget-error' && e.runId === started.json.runId));

    // 2) post-release-review → learnings 写入失败
    const ws2 = path.join(tmp, 'ws2');
    fs.mkdirSync(path.join(ws2, 'runs'), { recursive: true });
    const state2 = {
      schema: 2, rev: 0, status: 'active',
      daily: { '2026-12-31': { logReview: { used: true, status: 'done', candidateHints: [{ signal: 'blocked', count: 12 }], counts: {} } } },
      postRelease: { reviews: { '1.0.0': { status: 'pending', dueDate: '2026-12-30', expectedEffect: { signal: 'blocked', baselineCount: 10 } } } },
    };
    fs.writeFileSync(path.join(ws2, 'state.json'), JSON.stringify(state2, null, 2) + '\n');
    const target2 = path.join(tmp, 'learnings-lock-target');
    fs.writeFileSync(target2, 'x');
    fs.symlinkSync(target2, path.join(ws2, 'runs', '.learnings.lock'), 'file');
    const pr = runScript('core/post-release-review.mjs', ['--workspace', ws2, '--date', '2026-12-31']);
    assert.equal(pr.code, 1, pr.stderr || pr.stdout);
    assert.equal(pr.json.ok, false);
    assert.ok(Array.isArray(pr.json.learningErrors) && pr.json.learningErrors[0].code === 'LEARNINGS_ADD_FAILED', JSON.stringify(pr.json));
    assert.equal(fs.existsSync(path.join(ws2, 'reviews', '2026-12-31-post-release.json')), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
