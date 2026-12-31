import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanContent } from '../scripts/public-manifest.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CHECK = path.join(HUB, 'scripts', 'check-public-release.mjs');
const PREPARE = path.join(HUB, 'scripts', 'prepare-public-repo.mjs');

test('公开隐私扫描：拒绝本机用户路径/非示例邮箱/凭据/内部词条，允许占位路径与示例邮箱', () => {
  assert.ok(scanContent('工作区 ' + 'C:' + '/Users/' + 'sample-user/workspace').includes('windows-user-dir'));
  assert.ok(scanContent('路径 ' + 'D:' + '/local-root/workspace').includes('absolute-local-path'));
  assert.ok(scanContent('联系 ' + 'someone' + '@' + 'real-domain.test').includes('personal-email'));
  assert.ok(scanContent('token ' + 'ghp_' + 'abcdefghijklmnopqrstuvwxyz012345').includes('github-token'));
  assert.ok(scanContent('路径 ' + 'D:' + '\\/' + 'local-root/workspace', ['D:' + '/local-root']).includes('private-term#1'));
  assert.deepEqual(scanContent('示例路径 D:/path/to/demo、D:/example/demo 与 ~/.carlos-flywheel；测试邮箱 test@example.invalid'), []);
});

test('公开发布检查：当前仓库元数据与公开白名单内容通过', () => {
  const r = spawnSync(process.execPath, [CHECK], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.deepEqual(out.errors, []);
  assert.ok(out.scannedFiles > 40);
});

test('公开仓库导出：生成干净目录，拒绝非空覆盖，导出树再检查通过', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flywheel-public-export-'));
  try {
    const outDir = path.join(tmp, 'carlos-flywheel');
    const first = spawnSync(process.execPath, [PREPARE, '--out', outDir], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const result = JSON.parse(first.stdout);
    assert.equal(result.ok, true);
    assert.ok(result.copied > 30);
    assert.equal(fs.existsSync(path.join(outDir, 'package.json')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'README.md')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'LICENSE')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'NOTICE')), true);
    assert.equal(fs.existsSync(path.join(outDir, '.githooks', 'pre-push')), true);
    assert.equal(fs.existsSync(path.join(outDir, '.github', 'workflows', 'privacy.yml')), true);
    for (const forbidden of ['workspaces', 'backups', 'current.md', 'projects', 'docs/carlos-flow-public-migration.md', 'docs/public-cutover-prompts.json']) {
      assert.equal(fs.existsSync(path.join(outDir, forbidden)), false, '公开导出不应包含 ' + forbidden);
    }
    const check = spawnSync(process.execPath, [path.join(outDir, 'scripts', 'check-public-release.mjs'), '--root', outDir], { cwd: outDir, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(check.status, 0, check.stderr || check.stdout);
    assert.equal(JSON.parse(check.stdout).ok, true);
    const second = spawnSync(process.execPath, [PREPARE, '--out', outDir], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /非空/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
