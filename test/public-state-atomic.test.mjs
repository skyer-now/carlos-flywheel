import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const ADAPTER_LIB = pathToFileURL(path.join(HUB, 'adapters', 'public-release', '_lib.mjs')).href;

function makeWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-state-atomic-'));
  fs.mkdirSync(path.join(ws, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'research'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'reports'), { recursive: true });
  const state = { schema: 2, rev: 0, status: 'active', marker: 'init', daily: {}, requirements: { next: [], history: [] } };
  fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify(state, null, 2) + '\n');
  return ws;
}

function runEval(ws, code) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: HUB,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    env: { ...process.env, CARLOS_FLYWHEEL_WORKSPACE: ws },
  });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch { /* 保留原文 */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function listTmpFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir, { recursive: true })) {
    const rel = String(name).replace(/\\/g, '/');
    if (rel.includes('.tmp-')) out.push(rel);
  }
  return out;
}

function spawnWriter(ws, marker) {
  return new Promise((resolve) => {
    const code = `
      import readline from 'node:readline';
      import { readState, writeState } from ${JSON.stringify(ADAPTER_LIB)};
      const base = { ...readState() };
      console.log('READY');
      const rl = readline.createInterface({ input: process.stdin });
      rl.once('line', () => {
        try {
          const next = { ...base, marker: process.env.WRITER_MARKER };
          writeState(next);
          console.log(JSON.stringify({ ok: true, code: null, marker: process.env.WRITER_MARKER }));
        } catch (err) {
          console.log(JSON.stringify({ ok: false, code: err.code || 'ERROR', marker: process.env.WRITER_MARKER }));
        }
        rl.close();
        process.exit(0);
      });
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      cwd: HUB,
      env: { ...process.env, CARLOS_FLYWHEEL_WORKSPACE: ws, WRITER_MARKER: marker },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let buf = '';
    let sawReady = false;
    const lines = [];
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        if (!sawReady && line === 'READY') {
          sawReady = true;
          resolve({ go: () => child.stdin.write('go\n'), done: donePromise, marker });
          continue;
        }
        lines.push(line);
      }
    });
    const donePromise = new Promise((done) => {
      child.on('close', (status) => {
        let json = null;
        try { json = JSON.parse(lines[lines.length - 1]); } catch { /* ignore */ }
        done({ status, stdout: lines.join('\n'), json });
      });
    });
    // 若读取失败，仍要结束等待，避免测试挂死
    child.stderr.setEncoding('utf8');
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (status) => {
      if (!sawReady) resolve({ go: () => {}, done: donePromise, marker, error: `child failed (${status}): ${err}` });
    });
  });
}

test('adapter state：正常读写递增 rev、Symbol 快照不落盘、未读/旧快照拒绝覆盖', () => {
  const ws = makeWorkspace();
  try {
    const ok = runEval(ws, `
      import { readState, writeState } from ${JSON.stringify(ADAPTER_LIB)};
      const s = readState();
      const keysBefore = Object.keys(s).sort();
      const jsonBefore = JSON.stringify(s);
      s.marker = 'updated';
      const out = writeState(s);
      console.log(JSON.stringify({ keysBefore, jsonBefore, outKeys: Object.keys(out).sort(), rev: out.rev, marker: out.marker }));
    `);
    assert.equal(ok.code, 0, ok.stderr || ok.stdout);
    assert.equal(ok.json.rev, 1);
    assert.equal(ok.json.marker, 'updated');
    assert.equal(ok.json.keysBefore.includes('__stateSnapshot'), false);
    assert.equal(ok.json.jsonBefore.includes('carlosStateSnapshot'), false);
    const onDisk = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(onDisk.rev, 1);
    assert.equal(onDisk.marker, 'updated');
    assert.equal('__stateSnapshot' in onDisk, false);
    assert.equal(JSON.stringify(onDisk).includes('fingerprint'), false);
    assert.deepEqual(listTmpFiles(ws), []);

    const missing = runEval(ws, `
      import fs from 'node:fs';
      import { writeState } from ${JSON.stringify(ADAPTER_LIB)};
      const plain = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(ws, 'state.json'))}, 'utf8'));
      try { writeState(plain); console.log(JSON.stringify({ ok: true })); }
      catch (err) { console.log(JSON.stringify({ ok: false, code: err.code })); }
    `);
    assert.equal(missing.code, 0, missing.stderr || missing.stdout);
    assert.equal(missing.json.ok, false);
    assert.equal(missing.json.code, 'STATE_SNAPSHOT_REQUIRED');
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8')).marker, 'updated');

    const stale = runEval(ws, `
      import { readState, writeState } from ${JSON.stringify(ADAPTER_LIB)};
      const oldCopy = { ...readState() };
      const newer = { ...readState(), marker: 'newer' };
      writeState(newer);
      const before = (await import('node:fs')).readFileSync(${JSON.stringify(path.join(ws, 'state.json'))}, 'utf8');
      let code = null;
      let ok = false;
      try { writeState({ ...oldCopy, marker: 'stale' }); ok = true; } catch (err) { code = err.code; }
      const after = (await import('node:fs')).readFileSync(${JSON.stringify(path.join(ws, 'state.json'))}, 'utf8');
      console.log(JSON.stringify({ ok, code, unchanged: before === after }));
    `);
    assert.equal(stale.code, 0, stale.stderr || stale.stdout);
    assert.equal(stale.json.ok, false);
    assert.equal(stale.json.code, 'STATE_REV_MISMATCH');
    assert.equal(stale.json.unchanged, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8')).marker, 'newer');
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8')).rev, 2);
    assert.deepEqual(listTmpFiles(ws), []);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('adapter state：并发同快照写只有一个成功；commitState 串行不丢更新', async () => {
  const ws = makeWorkspace();
  try {
    const a = await spawnWriter(ws, 'A');
    const b = await spawnWriter(ws, 'B');
    assert.ok(a.go && b.go, a.error || b.error);
    a.go();
    b.go();
    const [ra, rb] = await Promise.all([a.done, b.done]);
    assert.equal(ra.status, 0, ra.stdout);
    assert.equal(rb.status, 0, rb.stdout);
    const results = [ra.json, rb.json];
    const winners = results.filter((x) => x && x.ok);
    const losers = results.filter((x) => x && !x.ok);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.equal(losers[0].code, 'STATE_REV_MISMATCH');
    const disk = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(disk.rev, 1);
    assert.equal(disk.marker, winners[0].marker);
    assert.deepEqual(listTmpFiles(ws), []);

    const workers = Array.from({ length: 4 }, () => runEval(ws, `
      import { commitState } from ${JSON.stringify(ADAPTER_LIB)};
      const out = commitState((st) => { st.counter = (st.counter || 0) + 1; return st; });
      console.log(JSON.stringify({ ok: true, rev: out.rev, counter: out.counter }));
    `));
    for (const w of workers) assert.equal(w.code, 0, w.stderr || w.stdout);
    const after = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(after.counter, 4);
    assert.equal(after.rev, 5);
    assert.deepEqual(listTmpFiles(ws), []);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('adapter state：自定义 --state 走指纹 CAS 原子写；文本哨兵写入原子且无临时残留', () => {
  const ws = makeWorkspace();
  try {
    const altDir = path.join(ws, 'alt');
    fs.mkdirSync(altDir, { recursive: true });
    const alt = path.join(altDir, 'state.json');
    fs.writeFileSync(alt, JSON.stringify({ schema: 2, rev: 0, marker: 'init' }, null, 2) + '\n');
    const ok = runEval(ws, `
      import fs from 'node:fs';
      import { readState, writeState, commitState, updateBacklogSentinel, updatePoolSentinel, writeTextAtomic } from ${JSON.stringify(ADAPTER_LIB)};
      const alt = ${JSON.stringify(alt)};
      const s = readState(alt);
      s.marker = 'alt-updated';
      const out = writeState(s, alt);
      const disk1 = JSON.parse(fs.readFileSync(alt, 'utf8'));
      const stale = { ...readState(alt) };
      writeState({ ...readState(alt), marker: 'newer-alt' }, alt);
      let staleCode = null;
      try { writeState({ ...stale, marker: 'stale-alt' }, alt); } catch (err) { staleCode = err.code; }
      // 外部篡改同 rev 文件：即使快照 rev 相等也必须因指纹变化拒绝
      const tampered = JSON.parse(fs.readFileSync(alt, 'utf8'));
      tampered.marker = 'tampered';
      fs.writeFileSync(alt, JSON.stringify(tampered, null, 2) + '\\n');
      const held = { ...readState(alt) };
      fs.writeFileSync(alt, JSON.stringify({ ...held, rev: held.rev, marker: 'external' }, null, 2) + '\\n');
      let fpCode = null;
      try { writeState({ ...held, marker: 'mine' }, alt); } catch (err) { fpCode = err.code; }
      const committed = commitState((st) => { st.marker = 'committed'; return st; }, alt);
      const txt = ${JSON.stringify(path.join(ws, 'research', 'note.md'))};
      writeTextAtomic(txt, '# 原子文本\\n');
      updateBacklogSentinel([{ severity: 'P1', rank: 1, code: 'TEST', title: '原子哨兵', key: 'k1', occurrences: 2, status: 'queued' }]);
      updatePoolSentinel([{ id: 'r1', severity: 'P1', code: 'TEST', title: '原子池项', key: 'k1', occurrences: 2, status: 'queued', mustFixNext: true }], { version: '9.9.9', targetDate: '2026-12-31', targetNode: '0930' }, '2026-12-31');
      console.log(JSON.stringify({ outRev: out.rev, disk1Rev: disk1.rev, disk1Marker: disk1.marker, staleCode, fpCode, committedRev: committed.rev, committedMarker: committed.marker }));
    `);
    assert.equal(ok.code, 0, ok.stderr || ok.stdout);
    assert.equal(ok.json.outRev, 1);
    assert.equal(ok.json.disk1Rev, 1);
    assert.equal(ok.json.disk1Marker, 'alt-updated');
    assert.equal(ok.json.staleCode, 'STATE_REV_MISMATCH');
    assert.equal(ok.json.fpCode, 'STATE_REV_MISMATCH');
    assert.equal(ok.json.committedRev, 3);
    assert.equal(ok.json.committedMarker, 'committed');
    assert.equal(fs.readFileSync(path.join(ws, 'backlog.md'), 'utf8').includes('原子哨兵'), true);
    assert.equal(fs.readFileSync(path.join(ws, 'research', '2026-12-31-pool.md'), 'utf8').includes('原子池项'), true);
    assert.deepEqual(listTmpFiles(ws), []);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
