#!/usr/bin/env node
/**
 * 自动开发｜沙箱试跑（P1：新脚本先在临时副本 dry-run，不碰真实 state）
 * 用法：node scripts/sandbox-run.mjs --cmd "node scripts/verify-autodev.mjs" [--workspace DIR]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
function splitCommand(line) {
  const out = [];
  let cur = '', quote = null, has = false, esc = false;
  for (const ch of String(line || '')) {
    if (esc) { cur += ch; has = true; esc = false; continue; }
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      if (ch === '\\' && quote === '"') { esc = true; continue; }
      cur += ch; has = true; continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (/\s/.test(ch)) { if (has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += ch; has = true;
  }
  if (has) out.push(cur);
  return out;
}
const argv = process.argv.slice(2);
let cmd = null, workspace = DEFAULT_WS;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--cmd') cmd = argv[++i];
  else if (argv[i] === '--workspace') workspace = argv[++i];
}
if (!cmd) { console.error('sandbox-run requires --cmd "<command>"'); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-autodev-sandbox-'));
const skip = new Set(['runs', 'node_modules', '.git', 'learnings-archive.jsonl']);
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    if (skip.has(name)) continue;
    const s = path.join(src, name), d = path.join(dst, name);
    const st = fs.lstatSync(s);
    if (st.isSymbolicLink()) continue; // 不跟随符号链接，避免读取沙箱外文件
    if (st.isDirectory()) copyDir(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}
copyDir(workspace, tmp);
try {
  const parts = splitCommand(cmd);
  if (!parts.length) throw new Error('EMPTY_COMMAND');
  let bin = parts[0];
  if (/^node(?:\.exe)?$/i.test(bin)) bin = process.execPath;
  const out = execFileSync(bin, parts.slice(1), { cwd: tmp, encoding: 'utf8', timeout: 60000, env: { ...process.env, CARLOS_SANDBOX_WORKSPACE: tmp } });
  console.log(JSON.stringify({ ok: true, sandbox: tmp, exitCode: 0, output: out.slice(0, 2000) }, null, 2));
} catch (e) {
  console.log(JSON.stringify({ ok: false, sandbox: tmp, exitCode: e.status || 1, output: ((e.stdout || '') + (e.stderr || '')).toString().slice(0, 2000) }, null, 2));
  process.exitCode = 1;
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
