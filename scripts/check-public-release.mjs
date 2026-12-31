#!/usr/bin/env node
// 公开发布前检查：扫描公开文件/导出树，拒绝本机路径、凭据、内部工作区与缺失元数据。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_PATHS, FORBIDDEN_NAME_PATTERNS, scanContent } from './public-manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
let root = ROOT;
let isExportTree = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--root') { root = path.resolve(argv[++i]); isExportTree = true; }
}
const errors = [];
const warnings = [];
const scanned = [];

function checkMetadata(base) {
  const pkgFile = path.join(base, 'package.json');
  if (!fs.existsSync(pkgFile)) { errors.push('缺少 package.json'); return; }
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')); } catch (e) { errors.push('package.json 解析失败: ' + e.message); return; }
  if (pkg.name !== 'carlos-flywheel') errors.push('package.json name 必须为 carlos-flywheel');
  if (pkg.license !== 'Apache-2.0') errors.push('package.json license 必须为 Apache-2.0');
  if (pkg.private === true) errors.push('package.json 仍为 private:true，不满足公开发布');
  const repoUrl = pkg.repository && (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository.url);
  if (!repoUrl || !/github\.com\/skyer-now\/carlos-flywheel(?:\.git)?$/i.test(String(repoUrl))) {
    errors.push('package.json repository 必须指向 github.com/skyer-now/carlos-flywheel');
  }
  for (const f of ['LICENSE', 'NOTICE', 'README.md', 'bin/carlos-flywheel.mjs', 'core/state-io.mjs']) {
    if (!fs.existsSync(path.join(base, f))) errors.push('缺少公开必需文件: ' + f);
  }
}

function walk(dir, base, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, base, out);
    else if (e.isFile()) out.push(path.relative(base, abs).replace(/\\/g, '/'));
  }
}

function isText(buf) {
  return !buf.includes(0);
}

function scanFile(base, rel) {
  const relNorm = String(rel).replace(/\\/g, '/');
  for (const re of FORBIDDEN_NAME_PATTERNS) {
    if (re.test(relNorm)) errors.push(`禁止进入公开产物的文件: ${relNorm}`);
  }
  const abs = path.join(base, rel);
  if (!fs.existsSync(abs)) { errors.push('清单文件不存在: ' + relNorm); return; }
  const buf = fs.readFileSync(abs);
  if (!isText(buf)) return;
  const text = buf.toString('utf8');
  const hits = scanContent(text, null, { file: relNorm });
  if (hits.length) errors.push(`敏感内容命中 ${relNorm}: ${hits.join(', ')}`);
  scanned.push(relNorm);
}

checkMetadata(root);
if (isExportTree) {
  const all = [];
  walk(root, root, all);
  for (const rel of all) scanFile(root, rel);
  for (const rel of PUBLIC_PATHS) {
    if (rel === '.gitignore') continue;
    if (!fs.existsSync(path.join(root, rel))) errors.push('导出树缺少公开清单项: ' + rel);
  }
} else {
  for (const rel of PUBLIC_PATHS) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) { errors.push('缺少公开清单项: ' + rel); continue; }
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      const files = [];
      walk(abs, root, files);
      for (const f of files) scanFile(root, f);
    } else scanFile(root, rel);
  }
}

const out = {
  ok: errors.length === 0,
  root,
  mode: isExportTree ? 'export-tree' : 'source-repo',
  scannedFiles: scanned.length,
  errors,
  warnings,
};
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
