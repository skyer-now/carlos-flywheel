import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const JOURNAL = path.join(HUB, 'core', 'run-journal.mjs');

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.CARLOS_FLYWHEEL_REPO; delete env.CARLOS_FLYWHEEL_BUILD_DIR; delete env.CARLOS_FLYWHEEL_INSTALL_DIR;
  delete env.CARLOS_FLYWHEEL_REPO;
  return env;
}

function runJournal(args, env = {}) {
  const r = spawnSync(process.execPath, [JOURNAL, ...args], {
    cwd: HUB,
    encoding: 'utf8',
    env: cleanEnv(env),
    windowsHide: true,
    timeout: 30000,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* 保留非 JSON 输出 */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function makeWorkspace(extraState = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-node-lock-'));
  fs.mkdirSync(path.join(ws, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({
    schema: 2, rev: 0, status: 'active', daily: {},
    requirements: { next: [], history: [] }, sentinel: { cursors: {}, cooldowns: {} },
    prepared: { version: '9.9.9', status: 'ready' },
    ...extraState,
  }, null, 2) + '\n');
  return ws;
}

test('节点锁 node：按槽位互斥、释放、无效槽位拒绝与 repo 记录', () => {
  const ws = makeWorkspace();
  try {
    const repo = path.join(path.dirname(ws), 'demo-repo');
    const s1 = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', '0930', '--date', '2026-12-31', '--repo', repo]);
    assert.equal(s1.code, 0, s1.stderr || s1.stdout);
    assert.equal(s1.json.ok, true);
    assert.equal(s1.json.window, '0930');
    assert.equal(s1.json.lockType, 'node');
    assert.equal(path.basename(s1.json.lockFile), '.lock.node-0930');
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-0930')), true);
    const runRecord = JSON.parse(fs.readFileSync(s1.json.runFile, 'utf8'));
    assert.equal(runRecord.repo, repo);
    assert.equal(runRecord.lockType, 'node');
    assert.equal(runRecord.window, '0930');

    const dup = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', '0930', '--date', '2026-12-31']);
    assert.equal(dup.code, 3, dup.stderr || dup.stdout);
    assert.equal(dup.json.code, 'LOCK_HELD');
    assert.equal(dup.json.holder.runId, s1.json.runId);
    assert.equal(dup.json.holder.window, '0930');
    const runsAfterDup = fs.readdirSync(path.join(ws, 'runs', '2026-12-31')).filter((f) => f.endsWith('.json'));
    assert.equal(runsAfterDup.length, 1);

    const other = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', '1100', '--date', '2026-12-31']);
    assert.equal(other.code, 0, other.stderr || other.stdout);
    assert.equal(path.basename(other.json.lockFile), '.lock.node-1100');
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-0930')), true);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-1100')), true);

    const finishOther = runJournal(['finish', '--workspace', ws, '--run', other.json.runId, '--result', 'skipped']);
    assert.equal(finishOther.code, 0, finishOther.stderr || finishOther.stdout);
    assert.equal(finishOther.json.ok, true);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-1100')), false);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-0930')), true);

    const finish1 = runJournal(['finish', '--workspace', ws, '--run', s1.json.runId, '--result', 'approved', '--report', 'reports/2026-12-31-0930-report.md']);
    assert.equal(finish1.code, 0, finish1.stderr || finish1.stdout);
    assert.equal(finish1.json.result, 'approved');
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-0930')), false);
    const finished = JSON.parse(fs.readFileSync(s1.json.runFile, 'utf8'));
    assert.equal(finished.status, 'finished');
    assert.equal(finished.result, 'approved');
    assert.equal(finished.report, 'reports/2026-12-31-0930-report.md');

    const restarted = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', '0930', '--date', '2026-12-31']);
    assert.equal(restarted.code, 0, restarted.stderr || restarted.stdout);
    assert.equal(restarted.json.ok, true);
    const unlockNoReason = runJournal(['unlock', '--workspace', ws, '--run', restarted.json.runId, '--force']);
    assert.equal(unlockNoReason.code, 2);
    const unlockForced = runJournal(['unlock', '--workspace', ws, '--run', restarted.json.runId, '--force', '--reason', '测试强制解锁']);
    assert.equal(unlockForced.code, 0, unlockForced.stderr || unlockForced.stdout);
    assert.equal(unlockForced.json.ok, true);
    assert.equal(fs.existsSync(path.join(ws, 'runs', '.lock.node-0930')), false);
    const auditEvents = fs.readFileSync(path.join(ws, 'runs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const unlockEvent = auditEvents.find((item) => item.event === 'unlock' && item.runId === restarted.json.runId);
    assert.ok(unlockEvent);
    assert.equal(unlockEvent.force, true);
    assert.equal(unlockEvent.reason, '测试强制解锁');
    const finishRestarted = runJournal(['finish', '--workspace', ws, '--run', restarted.json.runId, '--result', 'skipped']);
    assert.equal(finishRestarted.code, 0, finishRestarted.stderr || finishRestarted.stdout);

    const staleStart = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', '2200', '--date', '2026-12-31']);
    assert.equal(staleStart.code, 0, staleStart.stderr || staleStart.stdout);
    const lock2200 = path.join(ws, 'runs', '.lock.node-2200');
    const staleLock = JSON.parse(fs.readFileSync(lock2200, 'utf8'));
    staleLock.expiresAt = '2000-01-01T00:00:00.000Z';
    fs.writeFileSync(lock2200, JSON.stringify(staleLock, null, 2) + '\n');
    const takeover = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', '2200', '--date', '2026-12-31']);
    assert.equal(takeover.code, 0, takeover.stderr || takeover.stdout);
    assert.equal(takeover.json.ok, true);
    assert.notEqual(takeover.json.runId, staleStart.json.runId);
    const finishTakeover = runJournal(['finish', '--workspace', ws, '--run', takeover.json.runId, '--result', 'skipped']);
    assert.equal(finishTakeover.code, 0, finishTakeover.stderr || finishTakeover.stdout);

    for (const badWindow of ['0500', '12:34']) {
      const bad = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', badWindow, '--date', '2026-12-31']);
      assert.equal(bad.code, 2, bad.stderr || bad.stdout);
      assert.match(bad.stderr, /node lock requires --window <0000\|0200\|0800\|0930\|1100\|1400\|1700\|2000\|2200>/);
      assert.equal(fs.existsSync(path.join(ws, 'runs', `.lock.node-${badWindow.replace(':', '')}`)), false);
    }

    const noWindow = runJournal(['start', '--workspace', ws, '--lock', 'node', '--date', '2026-12-31']);
    assert.equal(noWindow.code, 2);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('节点锁 node：新旧窗口（0000/0200/0800/0930/1100/1400/1700/2000/2200）均可用且锁文件按窗口隔离', () => {
  const ws = makeWorkspace();
  try {
    for (const win of ['0000', '0200', '0800', '1400', '2000']) {
      const started = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', win, '--date', '2026-12-31']);
      assert.equal(started.code, 0, `${win}: ${started.stderr || started.stdout}`);
      assert.equal(started.json.ok, true, win);
      assert.equal(started.json.window, win);
      assert.equal(started.json.lockType, 'node');
      assert.equal(path.basename(started.json.lockFile), `.lock.node-${win}`);
      assert.equal(fs.existsSync(path.join(ws, 'runs', `.lock.node-${win}`)), true, win);
      const finished = runJournal(['finish', '--workspace', ws, '--run', started.json.runId, '--result', 'skipped']);
      assert.equal(finished.code, 0, `${win}: ${finished.stderr || finished.stdout}`);
      assert.equal(fs.existsSync(path.join(ws, 'runs', `.lock.node-${win}`)), false, win);
    }
    for (const legacy of ['0930', '1100', '1700', '2200']) {
      const started = runJournal(['start', '--workspace', ws, '--lock', 'node', '--window', legacy, '--date', '2026-12-31']);
      assert.equal(started.code, 0, `${legacy}: ${started.stderr || started.stdout}`);
      assert.equal(started.json.ok, true, legacy);
      assert.equal(started.json.window, legacy);
      assert.equal(path.basename(started.json.lockFile), `.lock.node-${legacy}`);
      const finished = runJournal(['finish', '--workspace', ws, '--run', started.json.runId, '--result', 'skipped']);
      assert.equal(finished.code, 0, `${legacy}: ${finished.stderr || finished.stdout}`);
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('record-build：缺少构建目录返回 BUILD_DIR_REQUIRED；显式 build-dir 正常记录', () => {
  const ws = makeWorkspace();
  const ws2 = makeWorkspace();
  const repo = path.join(path.dirname(ws), 'record-repo');
  const buildDir = path.join(path.dirname(ws), 'record-build-dir');
  try {
    const missing = runJournal(['record-build', '--workspace', ws, '--version', '9.9.9']);
    assert.equal(missing.code, 2, missing.stderr || missing.stdout);
    assert.equal(missing.json.ok, false);
    assert.equal(missing.json.code, 'BUILD_DIR_REQUIRED');
    assert.match(missing.json.message, /CARLOS_FLYWHEEL_BUILD_DIR/);
    const untouched = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(untouched.prepared.buildInfo, undefined);
    assert.equal(untouched.rev, 0);

    const repoBuild = path.join(repo, 'build');
    fs.mkdirSync(repoBuild, { recursive: true });
    fs.writeFileSync(path.join(repoBuild, 'package.json'), JSON.stringify({ name: 'demo', version: '9.9.9' }, null, 2) + '\n');
    fs.writeFileSync(path.join(repoBuild, 'index.js'), 'export default 1;\n');
    const built = runJournal(['record-build', '--workspace', ws, '--version', '9.9.9', '--repo', repo, '--build-dir', repoBuild, '--install-dir', path.join(path.dirname(ws), 'no-install')]);
    assert.equal(built.code, 0, built.stderr || built.stdout);
    assert.equal(built.json.ok, true);
    assert.equal(built.json.buildDir, repoBuild);
    assert.equal(built.json.files, 2);
    assert.equal(built.json.manifestHash.length, 64);
    const afterRepo = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(afterRepo.prepared.buildInfo.repo, repo);
    assert.equal(afterRepo.prepared.buildInfo.files, 2);
    assert.equal(afterRepo.prepared.buildInfo.manifestHash, built.json.manifestHash);
    assert.equal(afterRepo.rev > 0, true);

    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, 'package.json'), JSON.stringify({ name: 'demo', version: '9.9.9' }, null, 2) + '\n');
    const built2 = runJournal(['record-build', '--workspace', ws2, '--version', '9.9.9', '--build-dir', buildDir, '--install-dir', path.join(path.dirname(ws2), 'no-install')]);
    assert.equal(built2.code, 0, built2.stderr || built2.stdout);
    assert.equal(built2.json.ok, true);
    assert.equal(built2.json.files, 1);
    const afterBuildDir = JSON.parse(fs.readFileSync(path.join(ws2, 'state.json'), 'utf8'));
    assert.equal(afterBuildDir.prepared.buildInfo.repo, null);
    assert.equal(afterBuildDir.prepared.buildInfo.files, 1);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(ws2, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(buildDir, { recursive: true, force: true });
  }
});
