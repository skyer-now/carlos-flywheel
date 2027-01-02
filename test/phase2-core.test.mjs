import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acquireFileLock, releaseLock, refreshLock, writeState, readState, schedulesDigest, verifySchedulesLock } from '../core/state-io.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');
const STATE_IO = pathToFileURL(path.join(HUB, 'core', 'state-io.mjs')).href;

function runCli(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, CARLOS_FLYWHEEL_LANG: 'zh', ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function runScript(script, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(HUB, script), ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function runAsync(script, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HUB, script), ...args], {
      cwd: HUB, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('close', (code) => {
      let json = null;
      try { json = JSON.parse(stdout); } catch { /* ignore */ }
      resolve({ code, stdout, stderr, json });
    });
    child.on('error', (e) => resolve({ code: 1, stdout, stderr: String(e), json: null }));
  });
}
function makeWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-phase2-ws-'));
  fs.mkdirSync(path.join(ws, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({ schema: 2, rev: 0, status: 'active', marker: 'init' }, null, 2) + '\n');
  return ws;
}
function makeInitProject(tmp) {
  const repo = path.join(tmp, 'demo-repo');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-repo', version: '1.0.0' }, null, 2) + '\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'phase2-test@example.invalid'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'phase2-test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
  const env = { CARLOS_FLYWHEEL_HOME: home };
  const init = runCli(['init', '--repo', repo, '--id', 'demo', '--json'], env);
  assert.equal(init.code, 0, init.stderr || init.stdout);
  return { repo, home, ws: path.join(home, 'workspaces', 'demo'), env };
}

test('state-rollback：校验 schema/结构并报告丢失范围；schedules 由恢复流程重建锁；先校验后快照', () => {
  const ws = makeWorkspace();
  try {
    const stateFile = path.join(ws, 'state.json');
    const cur = {
      schema: 2, rev: 5, status: 'active', marker: 'current', extra: 'will-lose', schedules: { a: 1 },
      schedulesLock: { version: 2, digest: schedulesDigest({ a: 1 }), updatedAt: new Date().toISOString(), by: 'test' },
    };
    fs.writeFileSync(stateFile, JSON.stringify(cur, null, 2) + '\n');
    const backupFile = path.join(ws, 'state.v1.bak.json');
    const backup = {
      schema: 2, rev: 2, status: 'active', marker: 'backup', schedules: { b: 2 },
      schedulesLock: { version: 1, digest: schedulesDigest({ b: 2 }), updatedAt: new Date().toISOString(), by: 'test' },
    };
    fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2) + '\n');

    const check = runScript('core/state-rollback.mjs', ['check', '--workspace', ws]);
    assert.equal(check.code, 0, check.stderr || check.stdout);
    assert.equal(check.json.ok, true);
    assert.equal(check.json.dryRun, true);
    assert.ok(check.json.impact.lostFields.includes('extra'));
    assert.equal(check.json.schedulesRebuild, true);
    assert.equal(fs.readFileSync(stateFile, 'utf8'), JSON.stringify(cur, null, 2) + '\n');
    assert.equal(fs.readdirSync(ws).filter((f) => f.startsWith('state.before-rollback-')).length, 0);

    const applied = runScript('core/state-rollback.mjs', ['restore', '--workspace', ws, '--apply']);
    assert.equal(applied.code, 0, applied.stderr || applied.stdout);
    assert.equal(applied.json.ok, true);
    assert.equal(applied.json.restored, true);
    assert.ok(applied.json.impact.lostFields.includes('extra'));
    assert.ok(applied.json.snapshot && fs.existsSync(path.join(ws, applied.json.snapshot)));
    const after = readState(ws);
    assert.equal(after.marker, 'backup');
    assert.equal(after.rev, 6);
    assert.equal(after.schedulesLock.version, 3);
    assert.equal(after.schedulesLock.digest, schedulesDigest({ b: 2 }));
    assert.equal(after.schedulesLock.by, 'state-rollback');
    assert.equal(verifySchedulesLock(after).ok, true);

    const snapshotsBeforeBad = fs.readdirSync(ws).filter((f) => f.startsWith('state.before-rollback-')).length;
    const beforeBadText = fs.readFileSync(stateFile, 'utf8');

    const crossSchemaFile = path.join(ws, 'legacy-v1.json');
    fs.writeFileSync(crossSchemaFile, JSON.stringify({ schema: 1, rev: 1, status: 'active', oldOnly: true }, null, 2) + '\n');
    const cross = runScript('core/state-rollback.mjs', ['restore', '--workspace', ws, '--backup', crossSchemaFile, '--apply']);
    assert.equal(cross.code, 1);
    assert.equal(cross.json.ok, false);
    assert.equal(cross.json.code, 'BACKUP_SCHEMA_MISMATCH');
    assert.ok(Array.isArray(cross.json.impact.lostFields) && cross.json.impact.lostFields.includes('schedules'));
    assert.equal(fs.readFileSync(stateFile, 'utf8'), beforeBadText);
    assert.equal(fs.readdirSync(ws).filter((f) => f.startsWith('state.before-rollback-')).length, snapshotsBeforeBad);

    const noSchedulesFile = path.join(ws, 'no-schedules.json');
    fs.writeFileSync(noSchedulesFile, JSON.stringify({ schema: 2, rev: 1, marker: 'nosched' }, null, 2) + '\n');
    const noSched = runScript('core/state-rollback.mjs', ['restore', '--workspace', ws, '--backup', noSchedulesFile, '--apply']);
    assert.equal(noSched.code, 1);
    assert.equal(noSched.json.code, 'BACKUP_SCHEDULES_MISSING');
    assert.equal(fs.readFileSync(stateFile, 'utf8'), beforeBadText);

    const malformedFile = path.join(ws, 'bad.json');
    fs.writeFileSync(malformedFile, '{bad json\n');
    const malformed = runScript('core/state-rollback.mjs', ['restore', '--workspace', ws, '--backup', malformedFile, '--apply']);
    assert.equal(malformed.code, 1);
    assert.equal(malformed.json.code, 'BACKUP_INVALID');
    assert.equal(fs.readFileSync(stateFile, 'utf8'), beforeBadText);
    assert.equal(fs.readdirSync(ws).filter((f) => f.startsWith('state.before-rollback-')).length, snapshotsBeforeBad);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('统一文件锁：task/learnings/circuit/approvals 多进程并发不丢更新；可回收陈旧锁', async () => {
  const ws = makeWorkspace();
  try {
    // 陈旧 task-graph 锁可被回收
    const taskLock = path.join(ws, 'runs', '.task-graph.lock');
    fs.writeFileSync(taskLock, JSON.stringify({ pid: 999999, runId: 'old', expiresAt: '2000-01-01T00:00:00.000Z', ttlMinutes: 5 }) + '\n');
    const staleRun = runScript('core/task-graph.mjs', ['add', '--workspace', ws, '--title', 'stale-lock-recovered', '--priority', 'P1']);
    assert.equal(staleRun.code, 0, staleRun.stderr || staleRun.stdout);
    assert.equal(staleRun.json.ok, true);

    const taskRuns = await Promise.all(Array.from({ length: 4 }, (_, i) =>
      runAsync('core/task-graph.mjs', ['add', '--workspace', ws, '--title', `concurrent-task-${i}`, '--priority', 'P1'])));
    for (const r of taskRuns) assert.equal(r.code, 0, r.stderr || r.stdout);
    const tasks = fs.readFileSync(path.join(ws, 'task-graph.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(tasks.length, 5);
    assert.equal(new Set(tasks.map((t) => t.id)).size, 5);

    const learnRuns = await Promise.all(Array.from({ length: 4 }, (_, i) =>
      runAsync('core/learnings.mjs', ['add', '--workspace', ws, '--type', 'lesson', '--summary', `concurrent-learning-${i}`])));
    for (const r of learnRuns) assert.equal(r.code, 0, r.stderr || r.stdout);
    const learnings = fs.readFileSync(path.join(ws, 'learnings.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(learnings.length, 4);

    const circuitRuns = await Promise.all(Array.from({ length: 4 }, (_, i) =>
      runAsync('core/circuit-breaker.mjs', ['record', '--workspace', ws, '--event', 'submit-result', '--result', 'failed', '--submission-id', `sub-${i}`])));
    for (const r of circuitRuns) assert.equal(r.code, 0, r.stderr || r.stdout);
    const circuit = JSON.parse(fs.readFileSync(path.join(ws, 'circuit.json'), 'utf8'));
    assert.equal(circuit.history.filter((h) => h.event === 'submit-result').length, 4);
    assert.equal(circuit.consecutiveFailures, 4);
    assert.equal(circuit.state, 'open');

    const approvalRuns = await Promise.all(Array.from({ length: 4 }, (_, i) =>
      runAsync('core/circuit-breaker.mjs', ['request-approval', '--workspace', ws, '--kind', 'network', '--summary', `approval-${i}`, '--request-id', `req-${i}`])));
    for (const r of approvalRuns) assert.equal(r.code, 0, r.stderr || r.stdout);
    const approvals = JSON.parse(fs.readFileSync(path.join(ws, 'approvals.json'), 'utf8'));
    assert.equal(approvals.pending.length, 4);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('state-io：refresh/release 校验 holder；陈旧锁接管原子且仅一个赢家；writeState 不绕过状态锁', async () => {
  const ws = makeWorkspace();
  try {
    const lf = path.join(ws, 'runs', 'custom.lock');
    const rec = acquireFileLock(lf, { runId: 'holder-A', kind: 'test' }, 5);
    assert.equal(rec.runId, 'holder-A');
    const rawBefore = fs.readFileSync(lf, 'utf8');
    assert.equal(refreshLock(lf, 'holder-B', 10), null);
    assert.equal(fs.readFileSync(lf, 'utf8'), rawBefore);
    assert.equal(releaseLock(lf, 'holder-B'), false);
    assert.equal(fs.existsSync(lf), true);
    const refreshed = refreshLock(lf, 'holder-A', 10);
    assert.equal(refreshed.runId, 'holder-A');
    assert.ok(Date.parse(refreshed.expiresAt) > Date.now());
    assert.equal(releaseLock(lf, 'holder-A'), true);
    assert.equal(fs.existsSync(lf), false);

    // 陈旧锁并发接管：只允许一个进程成功
    const raceLock = path.join(ws, 'runs', 'race.lock');
    fs.writeFileSync(raceLock, JSON.stringify({ runId: 'stale', expiresAt: '2000-01-01T00:00:00.000Z', ttlMinutes: 5 }) + '\n');
    const childCode = `
      import { acquireFileLock } from ${JSON.stringify(STATE_IO)};
      const lf = ${JSON.stringify(raceLock)};
      try {
        const r = acquireFileLock(lf, { runId: process.env.RID, pid: process.pid, kind: 'race' }, 5);
        console.log(JSON.stringify({ ok: true, runId: r.runId }));
      } catch (e) {
        console.log(JSON.stringify({ ok: false, code: e.code || 'ERROR' }));
      }
    `;
    const race = await Promise.all(['A', 'B'].map((rid) => new Promise((resolve) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
        cwd: HUB, env: { ...process.env, RID: rid }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
      let stdout = '';
      child.stdout.on('data', (d) => { stdout += String(d); });
      child.on('close', (code) => {
        let json = null; try { json = JSON.parse(stdout.trim()); } catch {}
        resolve({ code, json });
      });
    })));
    const winners = race.filter((r) => r.json && r.json.ok);
    const losers = race.filter((r) => r.json && !r.json.ok);
    assert.equal(winners.length, 1, JSON.stringify(race));
    assert.equal(losers.length, 1, JSON.stringify(race));
    assert.equal(losers[0].json.code, 'LOCK_HELD');
    assert.equal(releaseLock(raceLock, winners[0].json.runId), true);

    // writeState 必须等待/拒绝被占用状态锁，不能绕过
    const stateLock = path.join(ws, 'runs', '.state.lock');
    const held = acquireFileLock(stateLock, { runId: 'external-holder', kind: 'state-io' }, 5);
    assert.ok(held.runId);
    assert.throws(() => writeState(ws, { schema: 2, rev: 0, bypass: true }, { expectRev: 0, lockTimeoutMs: 80 }), (e) => e.code === 'LOCK_HELD');
    assert.equal(readState(ws).bypass, undefined);
    releaseLock(stateLock, 'external-holder');
    writeState(ws, { schema: 2, rev: 1, locked: true }, { expectRev: 0 });
    assert.equal(readState(ws).rev, 1);
    assert.equal(readState(ws).locked, true);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('RUNBOOK 契约：verify 与 doctor 统一正则并真实计数；坏 RUNBOOK 负例被拒绝', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-runbook-'));
  try {
    const { ws, env } = makeInitProject(tmp);
    const verify = runCli(['verify', '--project', 'demo', '--json'], env);
    assert.equal(verify.code, 0, verify.stderr || verify.stdout);
    const vCheck = verify.json.checks.find((c) => c.id === 'runbook-contract');
    assert.ok(vCheck && vCheck.ok);
    const m = /引用 (\d+) 个命令/.exec(vCheck.detail);
    assert.ok(m && Number(m[1]) > 0, vCheck.detail);
    const doctor = runCli(['doctor', '--project', 'demo', '--json'], env);
    assert.equal(doctor.code, 0, doctor.stderr || doctor.stdout);
    const dCheck = doctor.json.checks.find((c) => c.id === 'runbook');
    assert.ok(dCheck && dCheck.ok);
    assert.ok(Number((/引用 (\d+) 个命令/.exec(dCheck.detail) || [])[1] || 0) > 0, dCheck.detail);

    const rbFile = path.join(ws, 'RUNBOOK.md');
    const cases = [
      ['carlos-flywheel nonexistent-command --project demo\n', '未知子命令'],
      ['node scripts/realtime-log-sentinel.mjs --dry-run\n', '残留旧脚本写法'],
      ['# 只有标题，没有可校验命令\n', '未发现可校验'],
    ];
    for (const [content, expected] of cases) {
      fs.writeFileSync(rbFile, content);
      const vBad = runCli(['verify', '--project', 'demo', '--json'], env);
      assert.notEqual(vBad.code, 0);
      const vc = vBad.json.checks.find((c) => c.id === 'runbook-contract');
      assert.ok(vc && !vc.ok && vc.detail.includes(expected), JSON.stringify(vc));
      const dBad = runCli(['doctor', '--project', 'demo', '--json'], env);
      assert.notEqual(dBad.code, 0);
      const dc = dBad.json.checks.find((c) => c.id === 'runbook');
      assert.ok(dc && !dc.ok && dc.detail.includes(expected), JSON.stringify(dc));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
