import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { updateState, writeState, readState, acquireFileLock, releaseLock, withStateLock, LockHeldError } from '../core/state-io.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const STATE_IO = pathToFileURL(path.join(HUB, 'core', 'state-io.mjs')).href;
const ADAPTER_LIB = pathToFileURL(path.join(HUB, 'adapters', 'public-release', '_lib.mjs')).href;

function makeWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-state-'));
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ schema: 2, rev: 0, status: 'active', marker: 'init' }, null, 2) + '\n');
  return dir;
}

function nodeEval(code, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      cwd: HUB,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('state-io：并发 updateState 串行化且不丢字段，rev 连续递增', async () => {
  const ws = makeWorkspace();
  try {
    const makeCode = (key) => `
      import { updateState } from ${JSON.stringify(STATE_IO)};
      const ws = ${JSON.stringify(ws)};
      await new Promise(r => setTimeout(r, 30));
      updateState(ws, (s) => { s.${key} = (s.${key} || 0) + 1; });
    `;
    const [a, b] = await Promise.all([nodeEval(makeCode('alpha')), nodeEval(makeCode('beta'))]);
    assert.equal(a.code, 0, a.stderr);
    assert.equal(b.code, 0, b.stderr);
    const final = readState(ws);
    assert.equal(final.rev, 2);
    assert.equal(final.alpha, 1);
    assert.equal(final.beta, 1);
    assert.equal(final.marker, 'init');
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('state-io：writeState 的 expectRev CAS 拒绝旧快照，状态锁被占用时拒绝抢写', () => {
  const ws = makeWorkspace();
  try {
    updateState(ws, (s) => { s.counter = 1; });
    const cur = readState(ws);
    assert.equal(cur.rev, 1);
    assert.throws(() => writeState(ws, { ...cur, stale: true }, { expectRev: 0 }), (e) => e.code === 'REV_MISMATCH');
    assert.equal(readState(ws).stale, undefined);

    const lockFile = path.join(ws, 'runs', '.state.lock');
    const held = acquireFileLock(lockFile, { runId: 'holder-test', pid: process.pid }, 5);
    assert.ok(held.runId);
    assert.throws(() => withStateLock(ws, () => 'never', { timeoutMs: 120 }), (e) => e instanceof LockHeldError || e.code === 'LOCK_HELD');
    releaseLock(lockFile, 'holder-test');
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('public-release 适配层 writeState 走统一锁 + rev CAS，拒绝陈旧状态覆盖；triage 走统一状态层', async () => {
  const ws = makeWorkspace();
  try {
    const staleCode = `
      import fs from 'node:fs';
      import { readState, writeState } from ${JSON.stringify(ADAPTER_LIB)};
      import { updateState, readState as readHub } from ${JSON.stringify(STATE_IO)};
      const ws = ${JSON.stringify(ws)};
      const stale = readState();
      updateState(ws, (s) => { s.external = 'newer'; });
      try {
        writeState({ ...stale, fromStale: true });
        console.log(JSON.stringify({ rejected: false, state: readHub(ws) }));
      } catch (e) {
        console.log(JSON.stringify({ rejected: true, code: e.code, state: readHub(ws) }));
      }
    `;
    const res = await nodeEval(staleCode, { CARLOS_FLYWHEEL_WORKSPACE: ws });
    assert.equal(res.code, 0, res.stderr);
    const out = JSON.parse(res.stdout.trim());
    assert.equal(out.rejected, true);
    assert.equal(out.code, 'STATE_REV_MISMATCH');
    assert.equal(out.state.fromStale, undefined);
    assert.equal(out.state.external, 'newer');
    assert.equal(out.state.rev, 1);

    // 通过统一状态层写入 triage 决策（不能再直接覆盖 state.json）
    const script = path.join(HUB, 'core', 'generate-repair-tasks.mjs');
    const { spawnSync } = await import('node:child_process');
    const triage = spawnSync(process.execPath, [script, '--workspace', ws, '--triage', '--source', 'test', '--text', 'AssertionError: expected 1 to equal 2\nexitCode=1'], {
      cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(triage.status, 0, triage.stderr || triage.stdout);
    const after = readState(ws);
    assert.ok(Array.isArray(after.autonomyDecisions));
    assert.equal(after.autonomyDecisions.length, 1);
    assert.ok(after.rev > out.state.rev);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
