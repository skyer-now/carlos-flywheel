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
const MIGRATE = path.join(HUB, 'scripts', 'migrate-public-state.mjs');
const CUTOVER = path.join(HUB, 'scripts', 'cutover-public-to-hub.mjs');

function runNode(script, args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: HUB,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    windowsHide: true,
    timeout: 60000,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* 非 JSON 输出 */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

test('公版 legacy→Flywheel 迁移与 public-release 适配命令', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-public-test-'));
  try {
    const repo = path.join(tmp, 'repo');
    const legacy = path.join(tmp, 'legacy');
    const hubHome = path.join(tmp, 'hub');
    const ws = path.join(hubHome, 'workspaces', 'demo-public');
    const projects = path.join(hubHome, 'projects');
    for (const d of [repo, legacy, ws, projects, path.join(legacy, 'reports'), path.join(legacy, 'research'), path.join(legacy, 'tasks')]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'demo-public', version: '9.9.9' }));
    for (const f of ['RELEASE_NOTES.md', 'CHANGELOG.md']) fs.writeFileSync(path.join(repo, f), `# 9.9.9\n`);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'hub-test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'hub-test'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    const schedules = {
      research: { name: 'carlos-auto-0930-research', id: 's1', cron: '30 9 * * *' },
      release_1: { name: 'carlos-auto-1100-release', id: 's2', cron: '0 11 * * *' },
      release_2: { name: 'carlos-auto-1700-release', id: 's3', cron: '0 17 * * *' },
      summary: { name: 'carlos-auto-2200-summary', id: 's4', cron: '0 22 * * *' },
    };
    const reqNext = [
      { id: 'req-aaaa', key: 'K1', code: 'REPEATED_FRICTION', severity: 'P1', title: 'demo', status: 'queued', evidence: { code: 'REPEATED_FRICTION', logRefs: [] } },
      { id: 'req-bbbb', key: 'K2', code: 'REPEATED_FRICTION', severity: 'P1', title: 'demo2', status: 'queued', evidence: { code: 'REPEATED_FRICTION', logRefs: [] } },
    ];
    const legacyState = {
      version: 2, status: 'active', repo, workdir: legacy, session_id: 'sess-x',
      daily_target: 2, release_windows: ['11:00', '17:00'], cutoff_time: '22:00', schedules,
      current_version: '9.9.9', last_release: { version: '9.9.9', verified: true },
      prepared: { version: '9.9.9', status: 'released', commit: head },
      daily: { [today]: { releases: ['9.9.9'], logReview: { status: 'done', targetDate: '2026-12-28' } } },
      requirements: { next: reqNext, history: [] },
      sentinel: { cursors: { [`gate-audit:${today}`]: { lines: 17, lastHash: 'abc' }, [`judge:${today}`]: { lines: 3 }, [`gate-usage:${today}`]: { lines: 0 } }, cooldowns: {} },
      releaseJitter: { date: today, windows: { '1100': { target: '11:46', targetIso: `${today}T11:46:00+08:00` }, '1700': { target: '17:13', targetIso: `${today}T17:13:00+08:00` } } },
      releaseJitterHistory: [{ date: today, windows: { '1100': { targetMinutes: 706, target: '11:46' }, '1700': { targetMinutes: 1033, target: '17:13' } } }],
      todayPlan: { date: today, revision: 1, slots: [], events: [] },
      pendingPlanScan: { enabled: true, nodes: { [today]: { '1100': { at: `${today}T11:00:00+08:00`, ok: true, newCandidateCount: 0 } } }, ledger: {} },
      nextVersionPlan: { version: '9.9.10', candidates: [] },
      pause: { active: false },
      windowPolicy: { neverSkipReleaseWindow: true },
      rev: 999, schedulesLock: { version: 7, digest: 'legacy-lock' },
      releaseHistory: [{ version: '9.9.9', verified: true }],
    };
    fs.writeFileSync(path.join(legacy, 'state.json'), JSON.stringify(legacyState, null, 2) + '\n');
    fs.writeFileSync(path.join(legacy, 'RUNBOOK.md'), `# Demo RUNBOOK\n\n运行 node scripts/scan-pending-plans.mjs --node 0930，节点目录 ${legacy.replace(/\\/g, '/')}。节点前必须运行 \`realtime-log-sentinel.mjs --node <节点>\`；规则见（\`scripts/window-preflight.mjs\`）。\n`);
    fs.writeFileSync(path.join(legacy, 'backlog.md'), '# backlog\n\n<!-- SENTINEL-AUTO-QUEUE:START -->\nold\n<!-- SENTINEL-AUTO-QUEUE:END -->\n');
    fs.writeFileSync(path.join(legacy, 'reports', '2026-12-29-1100-report.md'), '# report\n');
    fs.writeFileSync(path.join(legacy, 'research', '2026-12-29-pool.md'), '# pool\n');

    const hubState = {
      schema: 2, rev: 0, status: 'active', timezone: 'Asia/Shanghai', projectId: 'demo-public',
      workflow: 'public-release', repo, legacyWorkspace: legacy,
      current: { version: '9.9.8', status: 'published' },
      prepared: { status: 'ready', version: '9.9.9' },
      daily: {}, requirements: { next: [], history: [] }, sentinel: { cursors: {}, cooldowns: {} },
      schedules, learnings: { version: 1 }, runs: [], postRelease: { reviews: {} },
    };
    fs.writeFileSync(path.join(ws, 'state.json'), JSON.stringify(hubState, null, 2) + '\n');
    fs.writeFileSync(path.join(ws, 'state.v1.bak.json'), JSON.stringify(hubState, null, 2) + '\n');
    fs.writeFileSync(path.join(projects, 'demo-public.json'), JSON.stringify({
      id: 'demo-public', name: 'Demo 公版', repo, workspace: ws, legacyWorkspace: legacy,
      workflow: 'public-release', timezone: 'Asia/Shanghai', status: 'active',
    }, null, 2));
    const env = { CARLOS_FLYWHEEL_HOME: hubHome };

    // dry-run 不写状态
    const dry = runNode(MIGRATE, ['--project', 'demo-public'], env);
    assert.equal(dry.code, 0, dry.stderr || dry.stdout);
    assert.equal(dry.json.mode, 'dry-run');
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8')).current_version, undefined);
    assert.equal(dry.json.state.drift.current_version.legacy, '9.9.9');

    const applied = runNode(MIGRATE, ['--project', 'demo-public', '--apply'], env);
    assert.equal(applied.code, 0, applied.stderr || applied.stdout);
    assert.equal(applied.json.ok, true);
    const migrated = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(migrated.schema, 2);
    assert.equal(migrated.projectId, 'demo-public');
    assert.equal(migrated.current_version, '9.9.9');
    assert.equal(migrated.current.version, '9.9.9');
    assert.equal(migrated.dailyTarget, 2);
    assert.equal(migrated.daily_target, 2);
    assert.equal(migrated.prepared.status, 'released');
    assert.deepEqual(migrated.requirements.next.map((r) => r.id), ['req-aaaa', 'req-bbbb']);
    assert.equal(migrated.sentinel.cursors[`gate-audit:${today}`].lines, 17);
    assert.equal(migrated.workdir, ws.replace(/\\/g, '/'));
    assert.equal(migrated.schedulesLock.digest.length, 64);
    // 未显式映射的 legacy 新字段必须带过来；Flywheel 自有的 rev/锁不得被 legacy 覆盖
    assert.deepEqual(migrated.windowPolicy, { neverSkipReleaseWindow: true });
    assert.equal(migrated.rev, 1);
    assert.ok(applied.json.backupDir && fs.existsSync(applied.json.backupDir));
    assert.equal(fs.existsSync(path.join(ws, 'reports', '2026-12-29-1100-report.md')), true);
    assert.equal(fs.existsSync(path.join(ws, 'research', '2026-12-29-pool.md')), true);
    const adapted = fs.readFileSync(path.join(ws, 'RUNBOOK.md'), 'utf8');
    assert.ok(adapted.includes('carlos-flywheel.mjs scan-pending-plans --project demo-public'));
    assert.ok(!adapted.includes('node scripts/scan-pending-plans.mjs'));
    assert.ok(adapted.includes('Carlos Flywheel 适配说明'));
    assert.ok(adapted.includes('carlos-flywheel.mjs sentinel --project demo-public --node <节点>`'));
    assert.ok(adapted.includes('carlos-flywheel.mjs window-preflight --project demo-public`'));
    assert.ok(!/`(?:scripts\/)?(?:realtime-log-sentinel|window-preflight)\.mjs/.test(adapted));

    const verify = runNode(CLI, ['verify', '--project', 'demo-public', '--json'], env);
    assert.equal(verify.code, 0, verify.stderr || verify.stdout);
    assert.equal(verify.json.ok, true);
    assert.equal(verify.json.state.current.version, '9.9.9');
    assert.equal(verify.json.checks.find((c) => c.id === 'runbook-contract').ok, true);

    // 负对照：RUNBOOK 残留旧脚本写法或引用不存在的子命令时 verify 必须失败
    const rbFile = path.join(ws, 'RUNBOOK.md');
    fs.writeFileSync(rbFile, adapted + '\n运行 `daily-log-review.mjs --dry-run`；再跑 node carlos-flywheel.mjs no-such-cmd。\n');
    const bad = runNode(CLI, ['verify', '--project', 'demo-public', '--json'], env);
    assert.notEqual(bad.code, 0);
    const badCheck = bad.json.checks.find((c) => c.id === 'runbook-contract');
    assert.equal(badCheck.ok, false);
    assert.match(badCheck.detail, /no-such-cmd/);
    assert.match(badCheck.detail, /残留旧脚本写法 1 处/);
    fs.writeFileSync(rbFile, adapted);

    // 适配命令走 public-release adapter，写回状态时保持 rev 递增、兼容字段与 schedulesLock 有效
    const planShow = runNode(CLI, ['window-preflight', '--project', 'demo-public', '--plan-show'], env);
    assert.equal(planShow.code, 0, planShow.stderr || planShow.stdout);
    assert.equal(planShow.json.ok, true);

    const selfTest = runNode(CLI, ['window-preflight', '--project', 'demo-public', '--self-test'], env);
    assert.equal(selfTest.code, 0, selfTest.stderr || selfTest.stdout);
    assert.equal(selfTest.json.ok, true);
    assert.equal(selfTest.json.passed, selfTest.json.total);

    const jitter = runNode(CLI, ['release-jitter', '--project', 'demo-public', '--now', '2026-12-30T09:00:00+08:00'], env);
    assert.equal(jitter.code, 0, jitter.stderr || jitter.stdout);
    assert.equal(jitter.json.ok, true);
    const after = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(after.rev, migrated.rev + 1);
    assert.equal(after.current_version, '9.9.9');
    assert.equal(after.current.version, '9.9.9');
    assert.equal(after.daily_target, 2);
    assert.equal(after.releaseJitter.date, '2026-12-30');
    assert.equal(after.schedulesLock.digest.length, 64);

    const fixture = path.join(tmp, 'candidates.json');
    fs.writeFileSync(fixture, JSON.stringify([{ name: 'demo', L: null, V: 4, T: 3, R: 4, N: 5 }]));
    const score = runNode(CLI, ['score-pool', '--project', 'demo-public', '--input', fixture], env);
    assert.equal(score.code, 0, score.stderr || score.stdout);
    assert.equal(score.json.ok, true);
    assert.equal(score.json.rows.length, 1);

    // 模拟今晚 22:00 legacy 收尾完成后的最终切换前置（沙箱内）
    const doneState = JSON.parse(fs.readFileSync(path.join(legacy, 'state.json'), 'utf8'));
    doneState.daily[today].closedAt = `${today}T22:02:00+08:00`;
    doneState.daily[today].sentinelRuns = [
      ...(doneState.daily[today].sentinelRuns || []),
      { at: `${today}T22:00:10+08:00`, node: '2200', newLines: 1, alertCount: 0, p0Count: 0, p1Count: 0, reportFile: null },
    ];
    fs.writeFileSync(path.join(legacy, 'state.json'), JSON.stringify(doneState, null, 2) + '\n');
    fs.writeFileSync(path.join(legacy, 'reports', `${today}-2200-report.md`), '# 2200 report\n');

    const before22 = runNode(CUTOVER, ['--project', 'demo-public', '--check-ready', '--now', `${today}T21:50:00+08:00`], env);
    assert.equal(before22.code, 0, before22.stderr || before22.stdout);
    assert.equal(before22.json.ready, false);
    assert.ok(before22.json.blockers.includes('before_22_00'));

    const ready = runNode(CUTOVER, ['--project', 'demo-public', '--check-ready', '--now', `${today}T22:30:00+08:00`], env);
    assert.equal(ready.code, 0, ready.stderr || ready.stdout);
    assert.equal(ready.json.ready, true);

    // 收尾只写了 summary2200 时：result=完成 才算就绪，未完成必须仍阻断
    const legacyFile = path.join(legacy, 'state.json');
    for (const [result, expected] of [['完成', true], ['部分完成', false]]) {
      const alt = JSON.parse(JSON.stringify(doneState));
      delete alt.daily[today].closedAt;
      alt.daily[today].summary2200 = { at: `${today}T22:02:45+08:00`, result };
      fs.writeFileSync(legacyFile, JSON.stringify(alt, null, 2) + '\n');
      const r = runNode(CUTOVER, ['--project', 'demo-public', '--check-ready', '--now', `${today}T22:30:00+08:00`], env);
      assert.equal(r.json.ready, expected, result);
    }
    fs.writeFileSync(legacyFile, JSON.stringify(doneState, null, 2) + '\n');

    const cutover = runNode(CUTOVER, ['--project', 'demo-public', '--apply', '--now', `${today}T22:30:00+08:00`], env);
    assert.equal(cutover.code, 0, cutover.stderr || cutover.stdout);
    assert.equal(cutover.json.ok, true);
    assert.equal(cutover.json.checks.every((c) => c.ok), true);
    const finalState = JSON.parse(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'));
    assert.equal(finalState.daily[today].closedAt, `${today}T22:02:00+08:00`);
    assert.equal(finalState.current_version, '9.9.9');
    assert.ok(cutover.json.migration.backupDir && fs.existsSync(cutover.json.migration.backupDir));

    // 负对照：切换后重跑同步必须拒绝且不改 Flywheel 状态；显式 --force-from-legacy 才放行
    fs.writeFileSync(path.join(ws, 'cutover-rollback-schedules.json'), '{}');
    const beforeRerun = fs.readFileSync(path.join(ws, 'state.json'), 'utf8');
    const rerun = runNode(MIGRATE, ['--project', 'demo-public', '--apply'], env);
    assert.equal(rerun.code, 4);
    assert.equal(fs.readFileSync(path.join(ws, 'state.json'), 'utf8'), beforeRerun);
    const forced = runNode(MIGRATE, ['--project', 'demo-public', '--apply', '--force-from-legacy'], env);
    assert.equal(forced.code, 0, forced.stderr || forced.stdout);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
  }
});
