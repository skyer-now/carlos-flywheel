#!/usr/bin/env node
// 校验 npm pack 内容：必须包含入口/核心/许可证，不得夹带运行数据、备份、测试或本机绝对路径。
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED = [
  'package.json',
  'bin/carlos-flywheel.mjs',
  'core/state-io.mjs',
  'core/run-journal.mjs',
  'adapters/public-release/_lib.mjs',
  'lib/cli/projects.mjs',
  'lib/cli/commands.mjs',
  'scripts/migrate-to-flywheel.mjs',
  'templates/generic-RUNBOOK.md',
  'README.md',
  'LICENSE',
  'NOTICE',
];
const FORBIDDEN_PREFIXES = ['workspaces/', 'backups/', 'test/', 'projects/', '.git/', 'current.md', 'docs/reference-'];
const PRIVATE_RE = /(^|\/)(?:[A-Za-z]:[\\/]|Users[\\/]|home[\\/]|\.env|id_rsa|credentials)/i;

const r = spawnSync('npm', ['pack', '--dry-run', '--json'], {
  cwd: ROOT,
  encoding: 'utf8',
  shell: true,
  timeout: 60000,
  windowsHide: true,
});
if (r.status !== 0) {
  console.error(JSON.stringify({ ok: false, error: 'npm pack --dry-run 失败', status: r.status, stderr: (r.stderr || '').slice(0, 500) }, null, 2));
  process.exit(1);
}
let parsed;
try {
  const text = String(r.stdout || '');
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  parsed = JSON.parse(start >= 0 && end >= start ? text.slice(start, end + 1) : text);
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: '无法解析 npm pack JSON', message: e.message }, null, 2));
  process.exit(1);
}
const entry = Array.isArray(parsed) ? parsed[0] : parsed;
const files = (entry && Array.isArray(entry.files) ? entry.files : []).map((f) => String(f.path || '').replace(/\\/g, '/')).sort();
const missing = REQUIRED.filter((f) => !files.includes(f));
const forbidden = files.filter((f) => FORBIDDEN_PREFIXES.some((p) => f === p || f.startsWith(p)) || PRIVATE_RE.test(f));
const ok = missing.length === 0 && forbidden.length === 0 && files.length > 0;
console.log(JSON.stringify({ ok, filename: entry && entry.filename, fileCount: files.length, missing, forbidden, files }, null, 2));
process.exit(ok ? 0 : 1);
