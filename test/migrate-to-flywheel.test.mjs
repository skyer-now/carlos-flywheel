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
    fs.writeFileSync(path.join(oldWs, 'state.json'), JSON.stringify({ schema: 2, rev: 1 }, null, 2));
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
    assert.ok(fs.existsSync(applied.json.reportFile));
    assert.equal(fs.existsSync(oldWs), true);

    const again = run(['--project', 'demo', '--from', oldRoot, '--data-home', dataHome, '--apply']);
    assert.equal(again.code, 4);
    const forced = run(['--project', 'demo', '--from', oldRoot, '--data-home', dataHome, '--schedule-export', scheduleExport, '--apply', '--force']);
    assert.equal(forced.code, 0, forced.stderr || forced.stdout);
    assert.ok(forced.json.backupDir && fs.existsSync(forced.json.backupDir));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
