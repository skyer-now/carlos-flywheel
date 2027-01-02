// 顶层人类可读渲染（learn / task / journal 个人主线命令族）——按语言输出，--json 由调用方保持机器格式。
import { t } from '../i18n.mjs';

function scalarLines(obj, lang) {
  const lines = [];
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v)) lines.push(t(lang, 'render.items', { key: k, count: v.length }));
    else if (typeof v === 'object') lines.push(t(lang, 'render.object', { key: k }));
    else lines.push(t(lang, 'render.detail_json', { key: k, value: v }));
  }
  return lines.join('\n');
}

function renderLearn(sub, d, lang) {
  if (d && d.learning) {
    const l = d.learning;
    const head = t(lang, 'render.learn.head', { status: t(lang, d.duplicate ? 'render.learn.duplicate' : 'render.learn.added'), id: l.id, type: l.type || '-', status2: l.status || 'open' });
    const extra = [];
    if (l.summary) extra.push(`${t(lang, 'render.learn.summary')} ${l.summary}`);
    if (l.taskId) extra.push(`${t(lang, 'render.learn.task')} ${l.taskId}`);
    if (d.duplicate) extra.push(t(lang, 'render.learn.duplicate_note'));
    return [head, ...extra].join('\n');
  }
  if (d && Array.isArray(d.learnings)) {
    if (!d.learnings.length) return t(lang, 'render.learn.empty');
    const lines = [t(lang, 'render.learn.count', { count: d.count ?? d.learnings.length })];
    for (const l of d.learnings) lines.push(`- ${l.id} [${l.status || '-'}] ${l.type || '-'} ${l.summary || ''}`.trimEnd());
    return lines.join('\n');
  }
  return scalarLines(d, lang);
}

function renderTask(sub, d, lang) {
  if (d && d.task) {
    const task = d.task;
    if (sub === 'next') {
      return t(lang, 'render.task.next', { id: task.id, title: task.title || '', priority: task.priority || '-', status: task.status || '-' });
    }
    const head = sub === 'show'
      ? t(lang, 'render.task.show', { id: task.id, priority: task.priority || '-', status: task.status || '-' })
      : (sub === 'add' ? t(lang, 'render.task.head', { status: t(lang, d.duplicate ? 'render.task.exists' : 'render.task.added'), id: task.id, priority: task.priority || '-', status2: task.status || '-' }) : t(lang, 'render.task.updated', { id: task.id, priority: task.priority || '-', status: task.status || '-' }));
    const lines = [head, `${t(lang, 'render.task.title')} ${task.title || ''}`];
    if (task.deps && task.deps.length) lines.push(`${t(lang, 'render.task.deps')} ${task.deps.join(', ')}`);
    if (task.outcome) lines.push(`${t(lang, 'render.task.outcome')} ${task.outcome}`);
    if (d.blockers && d.blockers.length) lines.push(t(lang, 'render.task.blockers', { count: d.blockers.length }));
    if (d.linkedLearnings && d.linkedLearnings.length) lines.push(t(lang, 'render.task.learnings', { count: d.linkedLearnings.length }));
    return lines.join('\n');
  }
  if (d && d.reason === 'no_ready_task' && !d.task) return t(lang, 'render.task.none', { reason: d.reason });
  if (d && Array.isArray(d.tasks)) {
    if (!d.tasks.length) return t(lang, 'render.task.empty');
    const lines = [t(lang, 'render.task.count', { count: d.count ?? d.tasks.length })];
    for (const task of d.tasks) lines.push(`- ${task.id} [${task.status || '-'}] ${task.priority || '-'} ${task.title || ''}`.trimEnd());
    return lines.join('\n');
  }
  return scalarLines(d, lang);
}

function renderJournal(sub, d, ctx, lang) {
  if (!d) return null;
  if (d.ok === false && (d.code === 'LOCK_HELD' || d.code === 'RUN_NOT_FOUND' || d.code === 'LOCK_NOT_EXPIRED' || d.code === 'BUILD_DIR_REQUIRED' || d.code === 'BUILD_DIR_MISSING')) return null;
  if (sub === 'start' && d.runId) {
    const lines = [
      t(lang, 'render.journal.runId', { runId: d.runId }),
      t(lang, 'render.journal.start_meta', { date: d.date || '-', window: d.window || '-', lock: d.lockType || '-' }),
      t(lang, 'render.journal.lockFile', { file: d.lockFile || '-' }),
    ];
    if (ctx.projectId) lines.push(t(lang, 'render.journal.next', { project: ctx.projectId, runId: d.runId }));
    return lines.join('\n');
  }
  if (sub === 'finish' && d.runId) {
    const lines = [t(lang, 'render.journal.finished', { runId: d.runId }), `${t(lang, 'render.journal.result')} ${d.result || '-'}`, t(lang, 'render.journal.minutes', { minutes: d.minutes ?? 0 })];
    if (d.budgetError) lines.push(t(lang, 'render.journal.budget', { code: d.budgetError.code || d.budgetError }));
    return lines.join('\n');
  }
  if (sub === 'step' && d.runId) return t(lang, 'render.journal.step', { name: d.step?.name || '', status: d.step?.status || 'ok', runId: d.runId });
  if (sub === 'heartbeat' && d.runId) return t(lang, 'render.journal.heartbeat', { runId: d.runId, expiresAt: d.expiresAt || '-' });
  if (sub === 'status' && d.run) {
    const r = d.run;
    return [t(lang, 'render.journal.runId', { runId: r.runId || '-' }), t(lang, 'render.journal.status_meta', { status: r.result || r.status || 'running', window: r.window || '-', date: r.date || '-' }), t(lang, 'render.journal.lock', { state: t(lang, d.lock ? 'render.journal.lock_held' : 'render.journal.lock_free') })].join('\n');
  }
  if (sub === 'list' && Array.isArray(d.runs)) {
    if (!d.runs.length) return t(lang, 'render.journal.empty');
    const lines = [t(lang, 'render.journal.runs_count', { count: d.runs.length })];
    for (const r of d.runs) lines.push(`- ${r.runId} [${r.result || r.status || 'running'}] ${r.date || ''} ${r.window || ''}`.trimEnd());
    return lines.join('\n');
  }
  if (sub === 'recover') {
    const suffix = d.dryRun ? t(lang, 'render.journal.recover_dry') : t(lang, 'render.journal.recover_applied', { recovered: d.recovered ?? 0 });
    return t(lang, 'render.journal.recover', { expired: d.expired?.length ?? 0, active: d.active?.length ?? 0, invalid: d.invalid?.length ?? 0, suffix });
  }
  return scalarLines(d, lang);
}

export function renderForward(cmd, sub, data, ctx = {}) {
  if (!data || typeof data !== 'object') return null;
  if (data.ok === false && data.code) return null;
  const lang = ctx.lang || 'en';
  if (cmd === 'learn') return renderLearn(sub, data, lang);
  if (cmd === 'task') return renderTask(sub, data, lang);
  if (cmd === 'journal') return renderJournal(sub, data, ctx, lang);
  return null;
}
