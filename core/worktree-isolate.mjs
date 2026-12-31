#!/usr/bin/env node
/**
 * 自动开发｜Git worktree 隔离（P1：并行开发/沙箱试跑用独立工作区）
 * 用法：
 *   node scripts/worktree-isolate.mjs create --name <name> [--repo DIR] [--base HEAD] [--path DIR]
 *   node scripts/worktree-isolate.mjs remove --name <name> [--repo DIR]
 *   node scripts/worktree-isolate.mjs list [--repo DIR]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const cmd = argv[0];
let repo = process.env.CARLOS_FLYWHEEL_REPO || null, name = null, base = 'HEAD', dir = null;
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--repo') repo = argv[++i];
  else if (argv[i] === '--name') name = argv[++i];
  else if (argv[i] === '--base') base = argv[++i];
  else if (argv[i] === '--path') dir = argv[++i];
}
function git(args) { return execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
if (['create', 'remove', 'list'].includes(cmd) && !repo) { console.error('worktree requires --repo or CARLOS_FLYWHEEL_REPO'); process.exit(2); }
function validateName(name) {
  if (!name) { console.error('worktree 需要 --name <name>'); process.exit(2); }
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name === '.' || name === '..') {
    console.error('worktree 名称非法：仅允许字母、数字、点、下划线与连字符：' + name);
    process.exit(2);
  }
}
function resolveWorktreePath(name, explicitDir) {
  if (explicitDir) return path.resolve(explicitDir);
  // 默认路径放在项目仓库内，避免在仓库外创建目录
  return path.join(path.resolve(repo), '.worktrees', `carlos-worktree-${name}`);
}
if (cmd === 'create') {
  validateName(name);
  const target = resolveWorktreePath(name, dir);
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    git(['worktree', 'add', '--detach', target, base]);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, code: 'WORKTREE_FAILED', message: String(e.message).slice(0, 200) }));
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, name, path: target, base }, null, 2));
} else if (cmd === 'remove') {
  validateName(name);
  const target = resolveWorktreePath(name, dir);
  try {
    git(['worktree', 'remove', '--force', target]);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, code: 'WORKTREE_REMOVE_FAILED', name, path: target, message: String(e.message).slice(0, 200) }));
    process.exit(1);
  }
  try { git(['worktree', 'prune']); } catch { /* remove 已成功，prune 失败不回滚 */ }
  console.log(JSON.stringify({ ok: true, name, removed: target }, null, 2));
} else if (cmd === 'list') {
  console.log(JSON.stringify({ ok: true, worktrees: git(['worktree', 'list']).split('\n') }, null, 2));
} else {
  console.error('Unknown command. Use create|remove|list'); process.exit(2);
}
