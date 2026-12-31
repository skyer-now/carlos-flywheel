// 跨平台 npm 调用：优先使用 Node 内置 npm-cli.js（避免 shell 字符串拼接），失败时回退到可执行命令。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function resolveNpmInvocation(env = process.env, execPath = process.execPath) {
  const envCli = env.CARLOS_FLYWHEEL_NPM_CLI || env.npm_execpath;
  if (envCli && /\.(?:c|m)?js$/i.test(envCli) && fs.existsSync(envCli)) {
    return { command: execPath, args: [envCli], shell: false };
  }
  const nodeDir = path.dirname(execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'share', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return { command: execPath, args: [c], shell: false };
  }
  if (process.platform === 'win32') {
    const comspec = env.ComSpec || env.COMSPEC || 'cmd.exe';
    return { command: comspec, args: ['/d', '/s', '/c', 'npm'], shell: false };
  }
  return { command: 'npm', args: [], shell: false };
}

export function runNpm(args, options = {}) {
  const inv = resolveNpmInvocation();
  return spawnSync(inv.command, [...inv.args, ...args], { ...options, shell: false });
}

function pickPackEntry(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = pickPackEntry(item);
      if (hit) return hit;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value.files)) return value;
  for (const v of Object.values(value)) {
    const hit = pickPackEntry(v);
    if (hit) return hit;
  }
  return null;
}

/** 兼容 npm 10/11/12：解析 `npm pack --dry-run --json` 输出（允许前缀提示、尾随内容或多个 JSON 值）。 */
export function parseNpmPackJson(text) {
  const s = String(text || '');
  try {
    const hit = pickPackEntry(JSON.parse(s.trim()));
    if (hit) return hit;
  } catch { /* 继续按顶层 JSON 值切片解析 */ }
  const values = [];
  const stack = [];
  let inStr = false, esc = false, start = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '[' || ch === '{') {
      if (stack.length === 0) start = i;
      stack.push(ch);
    } else if (ch === ']' || ch === '}') {
      if (stack.length > 0) {
        stack.pop();
        if (stack.length === 0 && start >= 0) {
          const chunk = s.slice(start, i + 1);
          try { values.push(JSON.parse(chunk)); } catch { /* 忽略不完整/噪声片段 */ }
          start = -1;
        }
      }
    }
  }
  for (const v of values) {
    const hit = pickPackEntry(v);
    if (hit) return hit;
  }
  throw new Error('无法解析 npm pack JSON');
}
