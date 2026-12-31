#!/usr/bin/env node
/**
 * 自动开发｜告警（P1 收口：写入本地告警台账与报告；不联网、不调用 ghost_*）
 * 用法：
 *   node scripts/alert.mjs raise --level P0|P1|P2 --code <code> --message <text> [--version <v>] [--workspace DIR]
 *   node scripts/alert.mjs list [--open] [--workspace DIR]
 *   node scripts/alert.mjs ack --id <id> [--note <text>] [--workspace DIR]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendJsonl, writeTextAtomic, redactText, nowIso, shanghaiDate, updateState, readState } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0];
let ws = DEFAULT_WS, level = 'P1', code = null, message = null, version = null, id = null, note = null, open = false;
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--workspace') ws = argv[++i];
  else if (argv[i] === '--level') level = argv[++i];
  else if (argv[i] === '--code') code = argv[++i];
  else if (argv[i] === '--message') message = argv[++i];
  else if (argv[i] === '--version') version = argv[++i];
  else if (argv[i] === '--id') id = argv[++i];
  else if (argv[i] === '--note') note = argv[++i];
  else if (argv[i] === '--open') open = true;
}
const file = path.join(ws, 'alerts.jsonl');
function loadAll() {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}
if (cmd === 'raise') {
  if (!code || !message) { console.error('raise requires --code --message'); process.exit(2); }
  const alert = { id: `AL-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, ts: nowIso(), date: shanghaiDate(), level, code: redactText(code, 60), message: redactText(message, 300), version: version || null, status: 'open' };
  appendJsonl(file, alert);
  const mdFile = path.join(ws, 'reports', `alerts-${alert.date}.md`);
  let md = '';
  try { md = fs.readFileSync(mdFile, 'utf8'); } catch { md = `# 自动开发告警 ${alert.date}\n\n`; }
  md += `- [${alert.level}] ${alert.id} \`${alert.code}\`${alert.version ? ' v' + alert.version : ''}：${alert.message}（${alert.ts}）\n`;
  writeTextAtomic(mdFile, md);
  try {
    updateState(ws, (s) => {
      s.alerts = s.alerts || { lastAlertAt: null, recent: [] };
      s.alerts.lastAlertAt = alert.ts;
      s.alerts.recent = Array.isArray(s.alerts.recent) ? s.alerts.recent : [];
      s.alerts.recent.push({ id: alert.id, ts: alert.ts, level: alert.level, code: alert.code, message: alert.message, status: 'open' });
      if (s.alerts.recent.length > 50) s.alerts.recent = s.alerts.recent.slice(-50);
    });
  } catch { /* 不阻断 */ }
  console.log(JSON.stringify({ ok: true, alert, reportFile: `reports/alerts-${alert.date}.md`, notifyUser: ['P0', 'P1'].includes(level) }, null, 2));
} else if (cmd === 'list') {
  let list = loadAll();
  if (open) list = list.filter((x) => x.status === 'open');
  console.log(JSON.stringify({ ok: true, count: list.length, alerts: list.slice(-50) }, null, 2));
} else if (cmd === 'ack') {
  if (!id) { console.error('ack requires --id'); process.exit(2); }
  const list = loadAll();
  const item = list.find((x) => x.id === id);
  if (!item) { console.log(JSON.stringify({ ok: false, code: 'NOT_FOUND' })); process.exit(1); }
  item.status = 'acked'; item.ackedAt = nowIso(); item.ackNote = note ? redactText(note, 120) : null;
  writeTextAtomic(file, list.map((x) => JSON.stringify(x)).join('\n') + '\n');
  try {
    updateState(ws, (s) => {
      const r = s.alerts && Array.isArray(s.alerts.recent) ? s.alerts.recent.find((x) => x.id === id) : null;
      if (r) { r.status = 'acked'; r.ackedAt = item.ackedAt; }
    });
  } catch { /* ignore */ }
  console.log(JSON.stringify({ ok: true, alert: item }, null, 2));
} else {
  console.error('Unknown command. Use raise|list|ack'); process.exit(2);
}
