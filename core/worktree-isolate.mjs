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
const root = repo ? path.dirname(repo) : null;
if (cmd === 'create') {
  if (!name) { console.error('create requires --name'); process.exit(2); }
  const target = dir || path.join(root, `carlos-worktree-${name}`);
  try { git(['worktree', 'add', '--detach', target, base]); }
  catch (e) { console.log(JSON.stringify({ ok: false, code: 'WORKTREE_FAILED', message: String(e.message).slice(0, 160) })); process.exit(1); }
  console.log(JSON.stringify({ ok: true, name, path: target, base }, null, 2));
} else if (cmd === 'remove') {
  if (!name) { console.error('remove requires --name'); process.exit(2); }
  const target = dir || path.join(root, `carlos-worktree-${name}`);
  try { git(['worktree', 'remove', '--force', target]); } catch {}
  try { git(['worktree', 'prune']); } catch {}
  console.log(JSON.stringify({ ok: true, name, removed: target }, null, 2));
} else if (cmd === 'list') {
  console.log(JSON.stringify({ ok: true, worktrees: git(['worktree', 'list']).split('\n') }, null, 2));
} else {
  console.error('Unknown command. Use create|remove|list'); process.exit(2);
}
