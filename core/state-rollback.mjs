#!/usr/bin/env node
/**
 * Carlos Flywheel｜状态回滚（从备份恢复 state.json）
 * 用法：node core/state-rollback.mjs check [--workspace DIR] [--backup FILE] | restore [--apply] [--backup FILE]
 * 规则：恢复前先校验结构/schema；输出将丢失/变更的顶层字段；校验通过后才写当前状态快照；
 * 若备份包含 schedules，由恢复流程统一重建 schedulesLock（version 在现版本上递增，digest 重算）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA, readJsonStrict, readState, writeState, withStateLock, nowIso, schedulesDigest } from './state-io.mjs';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0];
let ws = DEFAULT_WS, apply = false, backup = null, repairSchedulesLock = false;
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--workspace') ws = argv[++i];
  else if (argv[i] === '--apply') apply = true;
  else if (argv[i] === '--backup') backup = argv[++i];
  else if (argv[i] === '--repair-schedules-lock') repairSchedulesLock = true;
}
ws = path.resolve(ws);
const backupFile = backup ? path.resolve(backup) : path.join(ws, 'state.v1.bak.json');
const stateFile = path.join(ws, 'state.json');

function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}
function summarize(b) {
  return {
    backup: path.basename(backupFile),
    schema: b && typeof b === 'object' && !Array.isArray(b) ? (b.schema ?? null) : null,
    rev: b && typeof b === 'object' && !Array.isArray(b) ? (b.rev ?? null) : null,
    status: b && typeof b === 'object' && !Array.isArray(b) ? (b.status ?? null) : null,
    prepared: b && b.prepared ? b.prepared.version ?? null : null,
    updatedAt: b && typeof b === 'object' && !Array.isArray(b) ? (b.updatedAt ?? null) : null,
  };
}
function computeImpact(b, current) {
  const cur = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  const bak = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  const curKeys = Object.keys(cur);
  const bakKeys = Object.keys(bak);
  const lostFields = curKeys.filter((k) => !bakKeys.includes(k));
  const addedFields = bakKeys.filter((k) => !curKeys.includes(k));
  const changedFields = curKeys.filter((k) => bakKeys.includes(k) && canon(cur[k]) !== canon(bak[k]));
  return {
    currentRev: cur.rev ?? null,
    backupRev: bak.rev ?? null,
    currentSchema: cur.schema ?? null,
    backupSchema: bak.schema ?? null,
    lostFields,
    changedFields,
    addedFields,
  };
}
function validateBackup(b, current) {
  const impact = computeImpact(b, current);
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    return { ok: false, code: 'BACKUP_INVALID', message: '备份文件不是合法 JSON 对象', impact, summary: summarize(b) };
  }
  if (b.schema !== SCHEMA) {
    return {
      ok: false, code: 'BACKUP_SCHEMA_MISMATCH',
      message: `备份 schema=${b.schema ?? 'missing'} 与当前要求 schema=${SCHEMA} 不兼容，拒绝恢复`,
      impact, summary: summarize(b),
    };
  }
  if (b.rev !== undefined && !Number.isInteger(b.rev)) {
    return { ok: false, code: 'BACKUP_INVALID', message: '备份 rev 不是整数，结构不兼容', impact, summary: summarize(b) };
  }
  if (b.schedules !== undefined && (!b.schedules || typeof b.schedules !== 'object')) {
    return { ok: false, code: 'BACKUP_INVALID', message: '备份 schedules 结构不兼容', impact, summary: summarize(b) };
  }
  if (b.schedules === undefined && current && Object.prototype.hasOwnProperty.call(current, 'schedules')) {
    return {
      ok: false, code: 'BACKUP_SCHEDULES_MISSING',
      message: '备份不包含 schedules，恢复会丢失当前调度配置；请使用包含 schedules 的备份或先在外部确认',
      impact, summary: summarize(b),
    };
  }
  if (b.schedulesLock !== undefined && (!b.schedulesLock || typeof b.schedulesLock !== 'object' || Array.isArray(b.schedulesLock))) {
    return { ok: false, code: 'BACKUP_INVALID', message: '备份 schedulesLock 结构不兼容', impact, summary: summarize(b) };
  }
  return { ok: true, code: 'OK', impact, summary: summarize(b) };
}
function buildRestored(b, current, at) {
  const restored = JSON.parse(JSON.stringify(b));
  if (Object.prototype.hasOwnProperty.call(restored, 'schedules')) {
    const rawPrev = current && current.schedulesLock && Number.isInteger(current.schedulesLock.version) ? current.schedulesLock.version : 0;
    const prevVersion = rawPrev >= 0 ? rawPrev : 0;
    restored.schedulesLock = {
      version: prevVersion + 1,
      digest: schedulesDigest(restored.schedules),
      updatedAt: at,
      by: 'state-rollback',
    };
  } else if (restored.schedulesLock !== undefined) {
    delete restored.schedulesLock;
  }
  return restored;
}

if (cmd !== 'check' && cmd !== 'restore') {
  console.error('Unknown command. Use check|restore');
  process.exit(2);
}

let backupData;
try { backupData = readJsonStrict(backupFile); }
catch (e) {
  console.log(JSON.stringify({ ok: false, code: 'BACKUP_INVALID', message: String(e.message).slice(0, 160) }, null, 2));
  process.exit(1);
}

if (cmd === 'check' || !apply) {
  let current = null;
  try { current = readState(ws); } catch { current = null; }
  const checked = validateBackup(backupData, current);
  if (!checked.ok) {
    console.log(JSON.stringify({ ...checked, dryRun: true, summary: checked.summary, impact: checked.impact, lostFields: checked.impact.lostFields, changedFields: checked.impact.changedFields, addedFields: checked.impact.addedFields }, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify({
    ok: true, dryRun: true, summary: checked.summary, impact: checked.impact,
    lostFields: checked.impact.lostFields, changedFields: checked.impact.changedFields, addedFields: checked.impact.addedFields,
    schedulesRebuild: Object.prototype.hasOwnProperty.call(backupData, 'schedules'),
    hint: '加 --apply 才会覆盖 state.json',
  }, null, 2));
  process.exit(0);
}

try {
  const result = withStateLock(ws, () => {
    let current = null;
    if (fs.existsSync(stateFile)) current = readState(ws);
    const checked = validateBackup(backupData, current);
    if (!checked.ok) {
      const err = new Error(checked.message);
      err.code = checked.code;
      err.impact = checked.impact;
      err.summary = checked.summary;
      throw err;
    }
    // 结构校验通过后才落盘当前快照（不可覆盖已有文件）
    let snapshot = null;
    if (fs.existsSync(stateFile)) {
      snapshot = `state.before-rollback-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.json`;
      fs.writeFileSync(path.join(ws, snapshot), fs.readFileSync(stateFile), { encoding: 'utf8', flag: 'wx' });
    }
    const at = nowIso();
    const restored = buildRestored(backupData, current, at);
    writeState(ws, restored, { expectRev: current && typeof current.rev === 'number' ? current.rev : 0, repairSchedulesLock });
    return {
      ok: true, restored: true, at, summary: checked.summary, impact: checked.impact,
      lostFields: checked.impact.lostFields, changedFields: checked.impact.changedFields, addedFields: checked.impact.addedFields,
      schedulesLock: restored.schedulesLock || null, repairSchedulesLock: Boolean(repairSchedulesLock), snapshot,
    };
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
} catch (e) {
  console.log(JSON.stringify({
    ok: false, code: e.code || 'RESTORE_FAILED', message: String(e.message || e).slice(0, 200),
    summary: e.summary || summarize(backupData), impact: e.impact || null,
    lostFields: e.impact?.lostFields || [], changedFields: e.impact?.changedFields || [], addedFields: e.impact?.addedFields || [],
  }, null, 2));
  process.exit(1);
}
