// `carlos-flywheel overview`：面向日常使用的只读状态看板。
import fs from 'node:fs';
import path from 'node:path';
import { runDoctor } from './doctor.mjs';
import { t } from '../i18n.mjs';

function readJsonSafe(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* doctor 会报告坏行 */ }
  }
  return out;
}
function summarizeLocks(ws) {
  const out = { active: 0, expired: 0, invalid: 0, total: 0, items: [] };
  if (!ws) return out;
  const runsDir = path.join(ws, 'runs');
  if (!fs.existsSync(runsDir)) return out;
  const now = Date.now();
  for (const file of fs.readdirSync(runsDir).filter((f) => /^\.lock\.[a-z0-9-]+$/.test(f)).sort()) {
    const holder = readJsonSafe(path.join(runsDir, file), null);
    const exp = holder && typeof holder.expiresAt === 'string' ? Date.parse(holder.expiresAt) : NaN;
    const status = !Number.isFinite(exp) ? 'invalid' : (exp <= now ? 'expired' : 'active');
    out[status]++;
    out.items.push({
      file,
      status,
      runId: holder && holder.runId ? String(holder.runId) : null,
      lockType: holder && holder.lockType ? String(holder.lockType) : null,
      expiresAt: holder && typeof holder.expiresAt === 'string' ? holder.expiresAt : null,
    });
  }
  out.total = out.items.length;
  return out;
}
function summarizeAlerts(ws) {
  const out = { total: 0, open: 0, p0: 0, p1: 0, recentOpen: [] };
  if (!ws) return out;
  const list = readJsonl(path.join(ws, 'alerts.jsonl'));
  const open = list.filter((a) => a && a.status === 'open');
  out.total = list.length;
  out.open = open.length;
  out.p0 = open.filter((a) => a.level === 'P0').length;
  out.p1 = open.filter((a) => a.level === 'P1').length;
  out.recentOpen = open.slice(-5).map((a) => ({ id: a.id || null, level: a.level || null, code: a.code || null, date: a.date || null, version: a.version || null }));
  return out;
}

export function buildOverview(p, { flywheelHome = null, kernelDir = null } = {}) {
  const state = p.workspace ? readJsonSafe(path.join(p.workspace, 'state.json'), null) : null;
  const ws = p.workspace;
  const tasks = ws ? readJsonl(path.join(ws, 'task-graph.jsonl')) : [];
  const learnings = ws ? readJsonl(path.join(ws, 'learnings.jsonl')) : [];
  const runs = ws ? readJsonl(path.join(ws, 'runs.jsonl')) : [];
  const doctor = runDoctor(p, { flywheelHome, kernelDir });
  const openTasks = tasks.filter((t) => t && t.status !== 'done' && t.status !== 'cancelled');
  const openLearnings = learnings.filter((l) => l && l.status === 'open');
  const reportsDir = ws ? path.join(ws, 'reports') : '';
  const reports = ws && fs.existsSync(reportsDir)
    ? fs.readdirSync(reportsDir).filter((f) => f.endsWith('.md')).map((f) => ({ file: f, mtimeMs: fs.statSync(path.join(reportsDir, f)).mtimeMs })).sort((a, b) => b.mtimeMs - a.mtimeMs)
    : [];
  const reviews = state && state.postRelease && state.postRelease.reviews ? Object.entries(state.postRelease.reviews) : [];
  const postRelease = { effective: 0, ineffective: 0, inconclusive: 0, pending: 0, recent: [] };
  for (const [version, r] of reviews) {
    const v = r && r.postReview && r.postReview.verdict;
    if (r && r.status === 'pending' && !v) postRelease.pending++;
    else if (v && postRelease[v] !== undefined) postRelease[v]++;
    else postRelease.inconclusive++;
    if (postRelease.recent.length < 5) postRelease.recent.push({ version, verdict: v || (r && r.status === 'pending' ? 'pending' : 'inconclusive'), reason: r && r.postReview ? r.postReview.reason || null : null });
  }
  const slots = Array.isArray(state && state.todayPlan && state.todayPlan.slots) ? state.todayPlan.slots : [];
  return {
    ok: doctor.ok,
    generatedAt: new Date().toISOString(),
    project: { id: p.id, name: p.name, workflow: p.workflow || null, repo: p.repo, workspace: p.workspace },
    health: { ok: doctor.ok, summary: doctor.summary, errors: doctor.checks.filter((c) => !c.ok && c.severity === 'error'), warnings: doctor.checks.filter((c) => !c.ok && c.severity === 'warn') },
    state: state ? {
      rev: state.rev ?? null, status: state.status ?? null,
      current: state.current || (state.current_version ? { version: state.current_version } : null),
      prepared: state.prepared ? { status: state.prepared.status || null, version: state.prepared.version || null } : null,
      pause: state.pause && state.pause.active === true,
      todayPlan: { date: state.todayPlan && state.todayPlan.date || null, slots: slots.map((s) => ({ id: s.id, title: s.title || s.kind || null, status: s.status || null, startAt: s.startAt || null, endAt: s.endAt || null, result: s.result || null })) },
    } : null,
    tasks: { total: tasks.length, open: openTasks.length, recentOpen: openTasks.slice(-5).map((t) => ({ id: t.id, title: t.title || null, status: t.status || null, priority: t.priority || null })) },
    learnings: { total: learnings.length, open: openLearnings.length, recentOpen: openLearnings.slice(-5).map((l) => ({ id: l.id, type: l.type || null, summary: l.summary || null })) },
    postRelease: { ...postRelease, total: reviews.length },
    runs: { total: runs.length, activeRunId: state && state.runs ? state.runs.activeRunId || null : null, recent: runs.slice(-5) },
    reports: { total: reports.length, latest: reports[0] ? reports[0].file : null },
    locks: summarizeLocks(ws),
    alerts: summarizeAlerts(ws),
  };
}

export function printOverview(result, lang = 'en') {
  const s = result.state;
  const lines = [];
  lines.push(`${t(lang, 'overview.title')} · ${result.project.id} (${result.project.workflow || '-'})`);
  lines.push(t(lang, 'overview.health', { state: t(lang, result.health.ok ? 'overview.health_ok' : 'overview.health_bad'), passed: result.health.summary.passed, total: result.health.summary.total, warnings: result.health.summary.warnings }));
  if (s) {
    lines.push(t(lang, 'overview.state', { rev: s.rev, status: s.status, current: s.current && s.current.version ? s.current.version : '-', prepared: s.prepared ? `${s.prepared.status || '?'} ${s.prepared.version || ''}` : '-', pause: s.pause ? t(lang, 'overview.paused') : '' }));
    if (s.todayPlan.date) lines.push(t(lang, 'overview.plan', { date: s.todayPlan.date }) + (s.todayPlan.slots.length ? s.todayPlan.slots.map((x) => `${x.id}=${x.status || '?'}`).join(' · ') : t(lang, 'overview.no_slots')));
  }
  lines.push(t(lang, 'overview.summary', { open: result.tasks.open, total: result.tasks.total, lopen: result.learnings.open, ltotal: result.learnings.total, runs: result.runs.total, pr: result.postRelease.total, eff: result.postRelease.effective, ineff: result.postRelease.ineffective, inc: result.postRelease.inconclusive, pend: result.postRelease.pending }));
  if (result.locks && result.alerts) lines.push(t(lang, 'overview.locks', { active: result.locks.active ?? 0, expired: result.locks.expired ?? 0, invalid: result.locks.invalid ?? 0, open: result.alerts.open ?? 0, total: result.alerts.total ?? 0, p0: result.alerts.p0 ?? 0, p1: result.alerts.p1 ?? 0 }));
  lines.push(t(lang, 'overview.latest', { latest: result.reports.latest || '-' }));
  for (const w of result.health.warnings.slice(0, 8)) lines.push(`  ⚠️ ${w.id}: ${w.detail}`);
  for (const e of result.health.errors.slice(0, 8)) lines.push(`  ❌ ${e.id}: ${e.detail}`);
  return lines.join('\n');
}
