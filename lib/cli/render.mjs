// 顶层人类可读渲染（learn / task / journal 个人主线命令族）。
// 核心脚本始终只输出结构化 JSON；是否呈现为人类可读由顶层按 --json 决定。

function scalarLines(obj) {
  const lines = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v)) lines.push(`${k}: ${v.length} 项（详情见 --json）`);
    else if (typeof v === 'object') lines.push(`${k}: （详情见 --json）`);
    else lines.push(`${k}: ${v}`);
  }
  return lines.join('\n');
}

function renderLearn(sub, d) {
  if (d && d.learning) {
    const l = d.learning;
    const head = `已${d.duplicate ? '存在' : '添加'}经验 ${l.id}（${l.type || '-'}，${l.status || 'open'}）`;
    const extra = [];
    if (l.summary) extra.push(`摘要：${l.summary}`);
    if (l.taskId) extra.push(`关联任务：${l.taskId}`);
    if (d.duplicate) extra.push('（重复内容，沿用已有记录）');
    return [head, ...extra].join('\n');
  }
  if (d && Array.isArray(d.learnings)) {
    if (!d.learnings.length) return '暂无符合条件的经验记录（可用 carlos-flywheel learn add 添加）';
    const lines = [`经验 ${d.count ?? d.learnings.length} 条`];
    for (const l of d.learnings) lines.push(`- ${l.id} [${l.status || '-'}] ${l.type || '-'} ${l.summary || ''}`.trimEnd());
    return lines.join('\n');
  }
  return scalarLines(d || {});
}

function renderTask(sub, d) {
  if (d && d.task) {
    const t = d.task;
    if (sub === 'next') {
      if (!t) return `暂无可认领任务（${d.reason || 'no_ready_task'}）`;
      return `下一任务 ${t.id}：${t.title || ''}（${t.priority || '-'}，${t.status || '-'}）`;
    }
    const head = `已${d.duplicate ? '存在' : '添加'}任务 ${t.id}（${t.priority || '-'}，${t.status || '-'}）`;
    const lines = [head, `标题：${t.title || ''}`];
    if (t.deps && t.deps.length) lines.push(`依赖：${t.deps.join(', ')}`);
    if (t.outcome) lines.push(`结果：${t.outcome}`);
    if (d.blockers && d.blockers.length) lines.push(`阻塞项：${d.blockers.length} 个（详情见 --json）`);
    if (d.linkedLearnings && d.linkedLearnings.length) lines.push(`关联经验：${d.linkedLearnings.length} 条`);
    return lines.join('\n');
  }
  if (d && d.reason === 'no_ready_task' && !d.task) return `暂无可认领任务（${d.reason}）`;
  if (d && Array.isArray(d.tasks)) {
    if (!d.tasks.length) return '暂无符合条件任务（可用 carlos-flywheel task add 添加）';
    const lines = [`任务 ${d.count ?? d.tasks.length} 条`];
    for (const t of d.tasks) lines.push(`- ${t.id} [${t.status || '-'}] ${t.priority || '-'} ${t.title || ''}`.trimEnd());
    return lines.join('\n');
  }
  return scalarLines(d || {});
}

function renderJournal(sub, d, ctx) {
  if (!d) return null;
  if (d.ok === false && (d.code === 'LOCK_HELD' || d.code === 'RUN_NOT_FOUND' || d.code === 'LOCK_NOT_EXPIRED' || d.code === 'BUILD_DIR_REQUIRED' || d.code === 'BUILD_DIR_MISSING')) {
    // 结构化失败保持机器可读，便于脚本与负路径断言
    return null;
  }
  if (sub === 'start' && d.runId) {
    const lines = [
      `runId: ${d.runId}`,
      `日期：${d.date || '-'}  窗口：${d.window || '-'}  锁：${d.lockType || '-'}`,
      `锁文件：${d.lockFile || '-'}`,
    ];
    if (ctx.projectId) lines.push(`下一步：carlos-flywheel journal finish --project ${ctx.projectId} --run ${d.runId} --result skipped`);
    return lines.join('\n');
  }
  if (sub === 'finish' && d.runId) {
    const lines = [`已完成运行 runId：${d.runId}`, `结果：${d.result || '-'}`, `耗时：${d.minutes ?? 0} 分钟`];
    if (d.budgetError) lines.push(`预算告警：${d.budgetError.code || d.budgetError}`);
    return lines.join('\n');
  }
  if (sub === 'step' && d.runId) return `步骤 ${d.step?.name || ''}：${d.step?.status || 'ok'}（runId=${d.runId}）`;
  if (sub === 'heartbeat' && d.runId) return `已续期运行 ${d.runId}（至 ${d.expiresAt || '-'}）`;
  if (sub === 'status' && d.run) {
    const r = d.run;
    return [`runId：${r.runId || '-'}`, `状态：${r.result || r.status || 'running'}  窗口：${r.window || '-'}  日期：${r.date || '-'}`, `锁：${d.lock ? '持有中' : '未持有'}`].join('\n');
  }
  if (sub === 'list' && Array.isArray(d.runs)) {
    if (!d.runs.length) return '暂无运行记录';
    const lines = [`运行记录 ${d.runs.length} 条`];
    for (const r of d.runs) lines.push(`- ${r.runId} [${r.result || r.status || 'running'}] ${r.date || ''} ${r.window || ''}`.trimEnd());
    return lines.join('\n');
  }
  if (sub === 'recover') return `锁恢复检查：过期 ${d.expired?.length ?? 0} / 活跃 ${d.active?.length ?? 0} / 无效 ${d.invalid?.length ?? 0}${d.dryRun ? '（dry-run，未清理）' : `，已清理 ${d.recovered ?? 0}`}`;
  return scalarLines(d);
}

export function renderForward(cmd, sub, data, ctx = {}) {
  if (!data || typeof data !== 'object') return null;
  if (data.ok === false && data.code) return null; // 失败结构保持 JSON，避免破坏脚本消费与负路径断言
  if (cmd === 'learn') return renderLearn(sub, data);
  if (cmd === 'task') return renderTask(sub, data);
  if (cmd === 'journal') return renderJournal(sub, data, ctx);
  return null;
}
