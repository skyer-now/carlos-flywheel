import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const SCRIPT = path.join(HUB, 'scripts', 'migrate-to-flywheel.mjs');

function run(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* ignore */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

test('migrate-to-flywheel: dry-run / apply / 路径与变量改写 / 已存在目标保护', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-migrate-'));
  try {
    const oldRoot = path.join(tmp, 'old-hub');
    const oldWs = path.join(oldRoot, 'workspaces', 'demo');
    const dataHome = path.join(tmp, 'data');
    fs.mkdirSync(path.join(oldRoot, 'projects'), { recursive: true });
    fs.mkdirSync(path.join(oldRoot, 'scripts'), { recursive: true });
    fs.mkdirSync(oldWs, { recursive: true });
    fs.writeFileSync(path.join(oldRoot, 'projects', 'demo.json'), JSON.stringify({
      id: 'demo', name: 'Demo', repo: path.join(tmp, 'repo'), workspace: oldWs, workflow: 'public-release', timezone: 'Asia/Shanghai',
    }, null, 2));
    fs.writeFileSync(path.join(oldWs, 'state.json'), JSON.stringify({ schema: 2, rev: 1, workdir: oldWs, nested: { workspace: oldWs, keep: 'unchanged' } }, null, 2));
    const oldRunbook = [
      `工作区：${oldWs}`,
      `node ${path.join(oldRoot, 'scripts', 'hub.mjs')} verify --project demo`,
      'env: CARLOS_HUB_HOME=/tmp/x',
      'keep: D:/other/path and hub.mjs mention',
    ].join('\n');
    fs.writeFileSync(path.join(oldWs, 'RUNBOOK.md'), oldRunbook);

    const scheduleExport = path.join(tmp, 'schedules.json');
    fs.writeFileSync(scheduleExport, JSON.stringify([
      { id: 's1', name: 'carlos-auto-0930-research', prompt: `工作区 ${oldWs}；运行 node ${path.join(oldRoot, 'scripts', 'hub.mjs')} verify；env CARLOS_HUB_HOME；保留其它文本` },
      { id: 's2', name: 'carlos-auto-2200-summary', prompt: '无路径变动的提示词' },
    ], null, 2));

    const dry = run(['--project', 'demo', '--from', oldRoot, '--data-home', dataHome, '--schedule-export', scheduleExport]);
    assert.equal(dry.code, 0, dry.stderr || dry.stdout);
    assert.equal(dry.json.mode, 'dry-run');
    assert.equal(dry.json.destination.exists, false);
    assert.equal(fs.existsSync(path.join(dataHome, 'workspaces', 'demo')), false);
    assert.equal(dry.json.runbook.changed, true);

    const applied = run(['--project', 'demo', '--from', oldRoot, '--data-home', dataHome, '--schedule-export', scheduleExport, '--apply']);
    assert.equal(applied.code, 0, applied.stderr || applied.stdout);
    assert.equal(applied.json.ok, true);
    assert.equal(applied.json.applied, true);
    assert.equal(applied.json.stateJsonParseable, true);
    const newCfg = JSON.parse(fs.readFileSync(path.join(dataHome, 'projects', 'demo.json'), 'utf8'));
    const newWs = path.join(dataHome, 'workspaces', 'demo');
    assert.equal(newCfg.workspace.replace(/\\/g, '/'), newWs.replace(/\\/g, '/'));
    const newRunbook = fs.readFileSync(path.join(newWs, 'RUNBOOK.md'), 'utf8');
    assert.ok(newRunbook.includes(newWs.replace(/\\/g, '/')));
    assert.ok(newRunbook.includes('bin/carlos-flywheel.mjs'));
    assert.ok(newRunbook.includes('CARLOS_FLYWHEEL_HOME'));
    assert.ok(!newRunbook.includes(oldRoot.replace(/\\/g, '/')));
    assert.ok(!newRunbook.includes('CARLOS_HUB_'));
    assert.ok(fs.existsSync(path.join(newWs, 'state.json')));
    const migratedState = JSON.parse(fs.readFileSync(path.join(newWs, 'state.json'), 'utf8'));
    assert.equal(migratedState.workdir.replace(/\\/g, '/'), newWs.replace(/\\/g, '/'));
    assert.equal(migratedState.nested.workspace.replace(/\\/g, '/'), newWs.replace(/\\/g, '/'));
    assert.equal(migratedState.nested.keep, 'unchanged');
    assert.equal(applied.json.stateRewrite.changed, true);
    assert.ok(fs.existsSync(applied.json.reportFile));
    assert.equal(JSON.parse(fs.readFileSync(applied.json.reportFile, 'utf8')).applied, true);
    assert.equal(fs.existsSync(oldWs), true);

    const again = run(['--project', 'demo', '--from', oldRoot, '--data-home', dataHome, '--apply']);
    assert.equal(again.code, 4);
    assert.ok(again.json.reportFile && fs.existsSync(again.json.reportFile));
    const forced = run(['--project', 'demo', '--from', oldRoot, '--data-home', dataHome, '--schedule-export', scheduleExport, '--apply', '--force']);
    assert.equal(forced.code, 0, forced.stderr || forced.stdout);
    assert.ok(forced.json.backupDir && fs.existsSync(forced.json.backupDir));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

test('migrate-to-flywheel: 无 schedule 也必落盘 report；失败回滚并写失败报告', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-migrate-fail-'));
  try {
    // 无 schedule export 的成功迁移仍写 report
    const oldRoot = path.join(tmp, 'old-hub');
    const oldWs = path.join(oldRoot, 'workspaces', 'plain');
    const dataHome = path.join(tmp, 'data-plain');
    fs.mkdirSync(path.join(oldRoot, 'projects'), { recursive: true });
    fs.mkdirSync(oldWs, { recursive: true });
    fs.writeFileSync(path.join(oldRoot, 'projects', 'plain.json'), JSON.stringify({ id: 'plain', name: 'Plain', workspace: oldWs, workflow: 'generic' }, null, 2));
    fs.writeFileSync(path.join(oldWs, 'state.json'), JSON.stringify({ schema: 2, rev: 1, workdir: oldWs }, null, 2));
    const ok = run(['--project', 'plain', '--from', oldRoot, '--data-home', dataHome, '--apply']);
    assert.equal(ok.code, 0, ok.stderr || ok.stdout);
    assert.equal(ok.json.ok, true);
    assert.ok(ok.json.reportFile && fs.existsSync(ok.json.reportFile));
    const report = JSON.parse(fs.readFileSync(ok.json.reportFile, 'utf8'));
    assert.equal(report.applied, true);
    assert.equal(report.promptRewrite.count, 0);
    assert.equal(report.stateRewrite.changed, true);
    assert.equal(ok.json.promptOutputFile, null);

    // 目标不存在：复制后 state 非法 → 回滚删除半成品并落盘失败报告
    const badRoot = path.join(tmp, 'old-bad');
    const badWs = path.join(badRoot, 'workspaces', 'bad');
    const badHome = path.join(tmp, 'data-bad');
    fs.mkdirSync(path.join(badRoot, 'projects'), { recursive: true });
    fs.mkdirSync(badWs, { recursive: true });
    fs.writeFileSync(path.join(badRoot, 'projects', 'bad.json'), JSON.stringify({ id: 'bad', name: 'Bad', workspace: badWs, workflow: 'generic' }, null, 2));
    fs.writeFileSync(path.join(badWs, 'state.json'), '{bad json\n');
    const failedFresh = run(['--project', 'bad', '--from', badRoot, '--data-home', badHome, '--apply']);
    assert.notEqual(failedFresh.code, 0);
    assert.equal(failedFresh.json.ok, false);
    assert.equal(failedFresh.json.code, 'STATE_INVALID');
    assert.equal(failedFresh.json.rolledBack, true);
    assert.ok(failedFresh.json.reportFile && fs.existsSync(failedFresh.json.reportFile));
    assert.equal(fs.existsSync(path.join(badHome, 'workspaces', 'bad')), false);
    assert.equal(fs.existsSync(path.join(badHome, 'projects', 'bad.json')), false);

    // 目标已存在 + --force：失败时恢复原目标内容而不是留下半成品
    const existingHome = path.join(tmp, 'data-existing');
    const existingWs = path.join(existingHome, 'workspaces', 'bad');
    fs.mkdirSync(existingWs, { recursive: true });
    fs.writeFileSync(path.join(existingWs, 'marker.txt'), 'original-marker\n');
    fs.mkdirSync(path.join(existingHome, 'projects'), { recursive: true });
    fs.writeFileSync(path.join(existingHome, 'projects', 'bad.json'), JSON.stringify({ id: 'bad', marker: 'original-project' }, null, 2));
    const failedExisting = run(['--project', 'bad', '--from', badRoot, '--data-home', existingHome, '--apply', '--force']);
    assert.notEqual(failedExisting.code, 0);
    assert.equal(failedExisting.json.rolledBack, true);
    assert.ok(failedExisting.json.backupDir && fs.existsSync(failedExisting.json.backupDir));
    assert.ok(failedExisting.json.reportFile && fs.existsSync(failedExisting.json.reportFile));
    assert.equal(fs.readFileSync(path.join(existingWs, 'marker.txt'), 'utf8'), 'original-marker\n');
    assert.equal(JSON.parse(fs.readFileSync(path.join(existingHome, 'projects', 'bad.json'), 'utf8')).marker, 'original-project');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
