#!/usr/bin/env node
/**
 * 自动开发｜状态回滚（P1 收口：从 state.v1.bak.json 恢复 state.json）
 * 用法：node scripts/state-rollback.mjs check [--workspace DIR] | restore [--apply] [--backup FILE]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStrict, readState, writeState, withStateLock, nowIso } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0];
let ws = DEFAULT_WS, apply = false, backup = null;
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--workspace') ws = argv[++i];
  else if (argv[i] === '--apply') apply = true;
  else if (argv[i] === '--backup') backup = argv[++i];
}
const backupFile = backup || path.join(ws, 'state.v1.bak.json');
const stateFile = path.join(ws, 'state.json');
if (cmd === 'check' || cmd === 'restore') {
  let b;
  try { b = readJsonStrict(backupFile); } catch (e) { console.log(JSON.stringify({ ok: false, code: 'BACKUP_INVALID', message: String(e.message).slice(0, 120) })); process.exit(1); }
  const summary = { backup: path.basename(backupFile), schema: b.schema ?? null, rev: b.rev ?? null, status: b.status ?? null, prepared: b.prepared ? b.prepared.version : null, updatedAt: b.updatedAt ?? null };
  if (cmd === 'check' || !apply) { console.log(JSON.stringify({ ok: true, dryRun: true, summary, hint: '加 --apply 才会覆盖 state.json' }, null, 2)); process.exit(0); }
  // 先保留当前状态快照，再经受锁状态写入恢复备份；保留 schedules 锁的版本校验。
  try { fs.copyFileSync(stateFile, path.join(ws, `state.before-rollback-${Date.now()}.json`)); } catch {}
  withStateLock(ws, () => {
    const current = readState(ws);
    const restored = { ...b };
    writeState(ws, restored, { expectRev: typeof current.rev === 'number' ? current.rev : 0 });
  });
  console.log(JSON.stringify({ ok: true, restored: true, at: nowIso(), summary }, null, 2));
} else {
  console.error('Unknown command. Use check|restore'); process.exit(2);
}
