import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FORWARD } from '../lib/cli/commands.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const DAILY = path.join(HUB, 'core', 'daily-log-review.mjs');
const SENTINEL = path.join(HUB, 'core', 'realtime-log-sentinel.mjs');
const REPAIR = path.join(HUB, 'core', 'generate-repair-tasks.mjs');

function run(script, args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-dedupe-'));
  const ws = path.join(tmp, 'ws');
  const home = path.join(tmp, 'logs');
  for (const d of ['runs', 'reports', 'research', 'tasks', 'reviews']) fs.mkdirSync(path.join(ws, d), { recursive: true });
  fs.mkdirSync(path.join(home, 'gate-audit'), { recursive: true });
  return { tmp, ws, home };
}

function writeBlockedAudit(home, date, withNoise = false) {
  const base = `${date}T01:0`;
  const events = [1, 2, 3].map((i, idx) => ({
    type: 'decision', kind: 'blocked', reason: 'scope', ts: `${base}${i}:00.000Z`,
    hash: `h${i}`, ...(idx > 0 ? { prevHash: `h${i - 1}` } : {}),
  }));
  if (withNoise) events.push({ type: 'decision', kind: 'blocked', reason: 'scope', ts: `${date}T01:04:00.000Z`, platform: 'test-client' });
  fs.writeFileSync(path.join(home, 'gate-audit', `${date}.jsonl`), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
}

test('去重结构：三组同名命令只保留 core 单一入口，不再走适配器副本', () => {
  for (const cmd of ['log-review', 'sentinel', 'repair-tasks']) {
    assert.equal(FORWARD[cmd].adapter, undefined, cmd + ' 不应再声明 adapter 副本');
  }
  for (const f of ['daily-log-review.mjs', 'realtime-log-sentinel.mjs', 'generate-repair-tasks.mjs']) {
    assert.equal(fs.existsSync(path.join(HUB, 'adapters', 'public-release', f)), false, f + ' 适配器副本应已删除');
    assert.equal(fs.existsSync(path.join(HUB, 'core', f)), true, f + ' 应在 core 中存在单一实现');
  }
});

test('行为对照 daily-log-review：沿用 public-release 输出字段、噪声过滤、自动摘要与 state 写回', () => {
  const { tmp, ws, home } = setup();
  try {
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({ schema: 2, rev: 0, daily: {} }, null, 2) + '\n');
    writeBlockedAudit(home, '2026-12-30', true);
    const dry = run(DAILY, ['--workspace', ws, '--home', home, '--date', '2026-12-30', '--now', '2026-12-31T09:30:00+08:00', '--dry-run']);
    assert.equal(dry.code, 0, dry.stderr || dry.stdout);
    assert.equal(dry.json.ok, true);
    assert.equal(dry.json.status, 'done');
    assert.equal(dry.json.today, '2026-12-31');
    assert.equal(dry.json.targetDate, '2026-12-30');
    assert.equal(dry.json.counts.gateAudit.total, 3);
    assert.equal(dry.json.counts.gateAudit.valid, 3);
    assert.equal(dry.json.counts.gateAudit.friction['decision:blocked'], 3);
    const hint = dry.json.candidateHints.find((h) => h.signal === 'decision:blocked');
    assert.ok(hint);
    assert.equal(hint.count, 3);
    assert.equal(hint.maxIn30Minutes, 3);
    assert.equal(hint.suggestedSeverity, 'P1');

    const applied = run(DAILY, ['--workspace', ws, '--home', home, '--date', '2026-12-30', '--now', '2026-12-31T09:30:00+08:00']);
    assert.equal(applied.code, 0, applied.stderr || applied.stdout);
    assert.equal(applied.json.ok, true);
    const state = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(state.rev, 1);
    assert.equal(state.daily['2026-12-31'].logReview.status, 'done');
    assert.equal(state.daily['2026-12-31'].logReview.autoFile, 'research/2026-12-31-logs-auto.md');
    const autoFile = path.join(ws, 'research', '2026-12-31-logs-auto.md');
    assert.equal(fs.existsSync(autoFile), true);
    assert.match(fs.readFileSync(autoFile, 'utf8'), /decision:blocked/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('行为对照 realtime-log-sentinel：重复摩擦入队、游标持久化、报告与 P1 计划更新', () => {
  const { tmp, ws, home } = setup();
  try {
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({
      schema: 2, rev: 0, status: 'active', current_version: '1.0.0',
      prepared: { status: 'released', version: '1.0.0' },
      requirements: { next: [], history: [] }, sentinel: { cursors: {}, cooldowns: {} },
    }, null, 2) + '\n');
    writeBlockedAudit(home, '2026-12-31');
    const res = run(SENTINEL, ['--workspace', ws, '--home', home, '--date', '2026-12-31', '--node', '0930', '--now', '2026-12-31T09:30:00+08:00']);
    assert.equal(res.code, 0, res.stderr || res.stdout);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.newLines, 3);
    assert.ok(res.json.alertCount >= 1);
    assert.ok(res.json.alerts.some((a) => a.code === 'REPEATED_FRICTION' && a.key === 'REPEATED_FRICTION:decision:blocked'));
    assert.ok(res.json.p1Count >= 1);
    assert.ok(res.json.reportFile && fs.existsSync(path.join(ws, res.json.reportFile)));
    const state = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(state.rev, 1);
    assert.equal(state.sentinel.cursors['gate-audit:2026-12-31'].lines, 3);
    assert.equal(state.requirements.next.some((r) => r.key === 'REPEATED_FRICTION:decision:blocked'), true);
    assert.equal(state.daily['2026-12-31'].sentinelRuns.some((r) => r.node === '0930' && r.newLines === 3), true);

    const second = run(SENTINEL, ['--workspace', ws, '--home', home, '--date', '2026-12-31', '--node', '0930', '--now', '2026-12-31T09:40:00+08:00']);
    assert.equal(second.code, 0, second.stderr || second.stdout);
    assert.equal(second.json.newLines, 0);
    assert.equal(second.json.alertCount, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('行为对照 generate-repair-tasks：证据核验任务卡、索引、triage 与状态写回', () => {
  const { tmp, ws, home } = setup();
  try {
    writeBlockedAudit(home, '2026-12-31');
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify({
      schema: 2, rev: 0, status: 'active',
      requirements: {
        next: [{
          id: 'req-test', key: 'REPEATED_FRICTION:decision:blocked', code: 'REPEATED_FRICTION', severity: 'P1',
          title: '重复摩擦', direction: '定位根因', status: 'queued', rank: 2, suggestedL: 5,
          addedAt: '2026-12-31T00:00:00+08:00', lastSeenAt: '2026-12-31T01:10:00+08:00', occurrences: 3,
          evidence: {
            code: 'REPEATED_FRICTION', signature: 'decision:blocked', count: 3,
            logRefs: [1, 2, 3].map((line) => ({ file: 'gate-audit/2026-12-31.jsonl', line, kind: 'blocked', eventTs: `2026-12-31T01:0${line}:00.000Z` })),
          },
        }],
        history: [],
      },
    }, null, 2) + '\n');
    const res = run(REPAIR, ['--workspace', ws, '--home', home, '--date', '2026-12-31', '--now', '2026-12-31T09:30:00+08:00']);
    assert.equal(res.code, 0, res.stderr || res.stdout);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.tasks.length, 1);
    assert.equal(res.json.tasks[0].confirmed, true);
    assert.equal(res.json.tasks[0].verdict, 'confirmed');
    assert.equal(res.json.nextVersion.length, 1);
    assert.ok(fs.existsSync(path.join(ws, 'tasks', 'repair-req-test.md')));
    assert.ok(fs.existsSync(path.join(ws, 'tasks', 'index.md')));
    const state = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(state.rev, 1);
    assert.equal(state.requirements.next[0].scopeDecision, 'next-version');
    assert.equal(state.requirements.next[0].taskFile, 'tasks/repair-req-test.md');

    const triage = run(REPAIR, ['--workspace', ws, '--triage', '--source', 'test', '--text', 'AssertionError: failed\nexitCode=1', '--date', '2026-12-31', '--now', '2026-12-31T09:35:00+08:00']);
    assert.equal(triage.code, 0, triage.stderr || triage.stdout);
    assert.equal(triage.json.ok, true);
    assert.equal(triage.json.record.category, 'test-failure');
    assert.equal(triage.json.record.autoApproved, true);
    assert.ok(fs.existsSync(path.join(ws, triage.json.file)));
    const after = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(after.rev, 2);
    assert.equal(after.autonomyDecisions.length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
