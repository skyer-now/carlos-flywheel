import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const SCRIPT = path.join(HUB, 'scripts', 'check-pack.mjs');

test('npm pack 内容：包含运行必需文件，不夹带工作区/备份/测试/本机路径', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.ok(out.fileCount > 20);
  assert.deepEqual(out.missing, []);
  assert.deepEqual(out.forbidden, []);
  assert.ok(out.files.includes('LICENSE'));
  assert.ok(out.files.includes('NOTICE'));
  assert.ok(out.files.includes('bin/carlos-flywheel.mjs'));
  assert.ok(!out.files.some((f) => f.startsWith('workspaces/') || f.startsWith('backups/')));
});
