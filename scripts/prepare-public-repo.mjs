#!/usr/bin/env node
// 将本仓库的公开白名单文件导出为干净目录，拒绝覆盖已有非空目录（可用 --force 先备份再重建）。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PUBLIC_PATHS } from './public-manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
let outArg = null;
let force = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out') outArg = argv[++i];
  else if (argv[i] === '--force') force = true;
  else if (argv[i] === '--help' || argv[i] === '-h') {
    console.log('Usage: node scripts/prepare-public-repo.mjs --out <empty-dir> [--force]');
    process.exit(0);
  } else { console.error('Unknown argument: ' + argv[i]); process.exit(2); }
}
if (!outArg) { console.error('prepare-public-repo requires --out <dir>'); process.exit(2); }
const out = path.resolve(outArg);
const relToRoot = path.relative(ROOT, out);
if (!relToRoot || (!relToRoot.startsWith('..') && !path.isAbsolute(relToRoot))) {
  console.error('输出目录不能位于本仓库内部: ' + out);
  process.exit(2);
}
if (fs.existsSync(out)) {
  if (!fs.statSync(out).isDirectory()) { console.error('输出路径不是目录: ' + out); process.exit(2); }
  if (fs.readdirSync(out).length > 0) {
    if (!force) { console.error('输出目录非空（为避免覆盖已拒绝）: ' + out + '；如需重建请加 --force'); process.exit(2); }
    const backup = `${out}.backup-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
    fs.renameSync(out, backup);
    console.error('已备份原目录到: ' + backup);
  }
}
fs.mkdirSync(out, { recursive: true });
let copied = 0;
for (const rel of PUBLIC_PATHS) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) { console.error('缺少公开清单文件: ' + rel); process.exit(2); }
  const dst = path.join(out, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
    copied += count(src);
  } else copied++;
}
const check = spawnSync(process.execPath, [path.join(out, 'scripts', 'check-public-release.mjs'), '--root', out], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
if (check.status !== 0) {
  console.error(check.stdout || check.stderr || '公开产物检查失败');
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, out, copied, check: JSON.parse(check.stdout) }, null, 2));
