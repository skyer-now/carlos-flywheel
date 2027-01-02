import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { INTERNAL_TERM_RULES, scanContent } from '../scripts/public-manifest.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const BIN = path.join(ROOT, 'bin', 'carlos-flywheel.mjs');

function cleanEnv(home) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('CARLOS_FLYWHEEL_')) delete env[k];
  env.CARLOS_FLYWHEEL_HOME = home;
  env.CARLOS_FLYWHEEL_LANG = 'zh';
  return env;
}
function run(args, env) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8', env, windowsHide: true, timeout: 60000 });
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-stage3-'));
  const home = path.join(tmp, 'home');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
  git(['init']);
  git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'user.name', 'test']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n');
  git(['add', '.']);
  git(['commit', '-m', 'init']);
  const env = cleanEnv(home);
  return { tmp, home, repo, env };
}

test('帮助体系：help <cmd> 输出命令帮助；--help 按学习/开发/发布分组并标注 workflow', () => {
  const env = cleanEnv(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-help-')));
  const h = run(['help', 'learn'], env);
  assert.equal(h.code, 0, h.stderr);
  assert.match(h.stdout, /carlos-flywheel learn —/);
  assert.doesNotMatch(h.stdout, /个人主线入口/);
  const v = run(['help', 'verify'], env);
  assert.equal(v.code, 0);
  assert.match(v.stdout, /carlos-flywheel verify —/);
  const bad = run(['help', 'nope'], env);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /未知命令/);
  const top = run(['--help'], env);
  assert.equal(top.code, 0);
  assert.match(top.stdout, /学习/);
  assert.match(top.stdout, /开发/);
  assert.match(top.stdout, /发布/);
  assert.match(top.stdout, /public-release/);
  assert.match(top.stdout, /输出约定/);
});

test('负样本：未知参数报错并提示 --help；空 project list 输出提示且 rc=0', () => {
  const { tmp, env } = setup();
  try {
    const empty = run(['project', 'list'], env);
    assert.equal(empty.code, 0);
    assert.match(empty.stdout, /暂无项目/);
    assert.match(empty.stdout, /init/);

    const init = run(['init', '--repo', path.join(tmp, 'repo')], env);
    assert.equal(init.code, 0, init.stderr || init.stdout);
    const list = run(['project', 'list'], env);
    assert.match(list.stdout, /^ID\t/);

    const bogus = run(['status', '--project', 'repo', '--bogus'], env);
    assert.equal(bogus.code, 2);
    assert.match(bogus.stderr, /未知参数：--bogus/);
    assert.match(bogus.stderr, /--help/);
    const vbogus = run(['verify', '--project', 'repo', '--bogus'], env);
    assert.equal(vbogus.code, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('learn/task：默认人类可读且字段可见；--json 结构与字段不变', () => {
  const { tmp, env } = setup();
  try {
    assert.equal(run(['init', '--repo', path.join(tmp, 'repo')], env).code, 0);

    const la = run(['learn', 'add', '--project', 'repo', '--type', 'lesson', '--summary', '先复现再修复'], env);
    assert.equal(la.code, 0, la.stderr || la.stdout);
    assert.ok(!la.stdout.trimStart().startsWith('{'), '默认输出不应是 JSON');
    assert.match(la.stdout, /已添加经验 L-[0-9a-f]+/);
    assert.match(la.stdout, /先复现再修复/);

    const laj = JSON.parse(run(['learn', 'add', '--project', 'repo', '--type', 'lesson', '--summary', '先复现再修复', '--json'], env).stdout);
    assert.equal(laj.ok, true);
    assert.equal(laj.duplicate, true);
    assert.equal(laj.learning.type, 'lesson');
    assert.equal(laj.learning.status, 'open');
    assert.equal(laj.learning.summary, '先复现再修复');

    const ll = run(['learn', 'list', '--project', 'repo', '--status', 'open'], env);
    assert.equal(ll.code, 0);
    assert.ok(!ll.stdout.trimStart().startsWith('{'));
    assert.match(ll.stdout, /L-[0-9a-f]+/);
    const llj = JSON.parse(run(['learn', 'list', '--project', 'repo', '--json'], env).stdout);
    assert.equal(llj.count, 1);

    const ta = run(['task', 'add', '--project', 'repo', '--title', '补测试', '--priority', 'P1'], env);
    assert.equal(ta.code, 0, ta.stderr || ta.stdout);
    assert.ok(!ta.stdout.trimStart().startsWith('{'));
    assert.match(ta.stdout, /已添加任务 T-[0-9a-f]+/);
    assert.match(ta.stdout, /补测试/);
    const taj = JSON.parse(run(['task', 'add', '--project', 'repo', '--title', '另一个', '--priority', 'P2', '--json'], env).stdout);
    assert.equal(taj.ok, true);
    assert.equal(taj.task.priority, 'P2');
    assert.equal(taj.task.status, 'queued');

    const tl = run(['task', 'list', '--project', 'repo'], env);
    assert.ok(!tl.stdout.trimStart().startsWith('{'));
    assert.match(tl.stdout, /任务 2 条/);
    const tn = run(['task', 'next', '--project', 'repo'], env);
    assert.equal(tn.code, 0);
    assert.ok(!tn.stdout.trimStart().startsWith('{'));
    assert.match(tn.stdout, /补测试/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('journal：默认可读且 runId: <id> 可直接喂给 finish；--json 纯 JSON；失败路径保持 JSON', () => {
  const { tmp, env } = setup();
  try {
    assert.equal(run(['init', '--repo', path.join(tmp, 'repo')], env).code, 0);
    const s = run(['journal', 'start', '--project', 'repo', '--lock', 'summary', '--window', '11:00'], env);
    assert.equal(s.code, 0, s.stderr || s.stdout);
    assert.ok(!s.stdout.trimStart().startsWith('{'));
    const m = /^runId:\s+(\S+)/m.exec(s.stdout);
    assert.ok(m, '默认输出应包含 runId: <id> 行');
    const runId = m[1];

    // LOCK_HELD：stdout 纯 JSON，提示在 stderr，原锁不变
    const lockFile = path.join(tmp, 'home', 'workspaces', 'repo', 'runs', '.lock.summary');
    const before = fs.readFileSync(lockFile, 'utf8');
    const held = run(['journal', 'start', '--project', 'repo', '--lock', 'summary', '--window', '11:00'], env);
    assert.equal(held.code, 3);
    assert.equal(JSON.parse(held.stdout).code, 'LOCK_HELD');
    assert.match(held.stderr, /运行锁被占用/);
    assert.equal(fs.readFileSync(lockFile, 'utf8'), before);

    const fin = run(['journal', 'finish', '--project', 'repo', '--run', runId, '--result', 'skipped'], env);
    assert.equal(fin.code, 0, fin.stderr || fin.stdout);
    assert.ok(!fin.stdout.trimStart().startsWith('{'));
    assert.match(fin.stdout, /skipped/);
    assert.equal(fs.existsSync(lockFile), false);

    const missing = run(['journal', 'finish', '--project', 'repo', '--run', '2099-01-01-1100-zzzz', '--result', 'skipped'], env);
    assert.equal(missing.code, 1);
    assert.equal(JSON.parse(missing.stdout).code, 'RUN_NOT_FOUND');

    const sj = run(['journal', 'start', '--project', 'repo', '--lock', 'summary', '--window', '11:00', '--json'], env);
    assert.equal(sj.code, 0);
    assert.ok(JSON.parse(sj.stdout).runId);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('doctor：新建项目不再把“尚无 Markdown 报告”记为警告', () => {
  const { tmp, env } = setup();
  try {
    assert.equal(run(['init', '--repo', path.join(tmp, 'repo')], env).code, 0);
    const d = JSON.parse(run(['doctor', '--project', 'repo', '--json'], env).stdout);
    const reports = d.checks.find((c) => c.id === 'reports');
    assert.ok(reports && reports.ok === true, 'reports 检查通过且不是警告');
    assert.equal(d.checks.filter((c) => !c.ok && c.id === 'reports').length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scan-pending-plans：缺少 node:sqlite 时给出可行动错误（Node 20 路径）；文档声明 >=22.5', () => {
  let hasSqlite = true;
  try {
    createRequire(import.meta.url)('node:sqlite');
  } catch { hasSqlite = false; }
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'cli.md'), 'utf8');
  assert.match(doc, /node:sqlite/);
  assert.match(doc, /22\.5/);
  if (hasSqlite) return; // 当前 Node 有 node:sqlite，缺失路径由 CI 的 20.0.0 节点覆盖
  const { tmp, env } = setup();
  try {
    assert.equal(run(['init', '--repo', path.join(tmp, 'repo')], env).code, 0);
    const db = path.join(tmp, 'fake.db');
    fs.writeFileSync(db, '');
    const r = run(['scan-pending-plans', '--project', 'repo', '--db', db, '--dry-run'], env);
    assert.notEqual(r.code, 0);
    assert.match(r.stdout + r.stderr, /NODE_SQLITE_UNAVAILABLE|node_sqlite_unavailable/);
    assert.match(r.stdout + r.stderr, /22\.5|Node\.js/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('公开树清理：内部环境变量词条无残留且扫描规则生效；core/ 旧路径白名单扫描', () => {
  const internalEnv = ['CARLOS_FLYWHEEL_PURE', '_WORKSPACE'].join('');
  assert.ok(INTERNAL_TERM_RULES.some((r) => r.re.test(internalEnv)), 'INTERNAL_TERM_RULES 应拦截内部环境变量词条');
  assert.ok(scanContent(internalEnv).length > 0, 'scanContent 应命中内部词条');
  // core/ 中 node scripts/ 只允许指向仓库真实存在的 scripts/*.mjs
  const coreDir = path.join(ROOT, 'core');
  const bad = [];
  for (const f of fs.readdirSync(coreDir).filter((x) => x.endsWith('.mjs'))) {
    const text = fs.readFileSync(path.join(coreDir, f), 'utf8');
    for (const m of text.matchAll(/node scripts\/([A-Za-z0-9_.-]+\.mjs)/g)) {
      if (!fs.existsSync(path.join(ROOT, 'scripts', m[1]))) bad.push(`${f}:${m[1]}`);
    }
  }
  assert.deepEqual(bad, [], 'core/ 不得引用不存在的 scripts/ 脚本');
});

test('文档一致性：README / RUNBOOK 模板 / 示例均声明 runId: <id> 行', () => {
  for (const f of ['README.md', 'templates/generic-RUNBOOK.md', 'examples/generic-runbook.example.md']) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(text.includes('runId: <id>'), `${f} 应包含 runId: <id> 契约说明`);
  }
});

test('sandbox：参数数组多参数正确执行；shell 复合语法明确拒绝', () => {
  const { tmp, home, env } = setup();
  try {
    assert.equal(run(['init', '--repo', path.join(tmp, 'repo')], env).code, 0);
    const ws = path.join(home, 'workspaces', 'repo');
    fs.writeFileSync(path.join(ws, 'echo.mjs'), 'console.log(process.argv.slice(2).join(","));\n');
    const ok = run(['sandbox', '--project', 'repo', '--cmd', 'node echo.mjs a b', '--json'], env);
    assert.equal(ok.code, 0, ok.stderr || ok.stdout);
    const out = JSON.parse(ok.stdout);
    assert.equal(out.ok, true);
    assert.match(out.output, /a,b/);

    const pipe = run(['sandbox', '--project', 'repo', '--cmd', 'node echo.mjs a | b'], env);
    assert.notEqual(pipe.code, 0);
    assert.match(pipe.stderr + pipe.stdout, /SHELL_SYNTAX_UNSUPPORTED/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
