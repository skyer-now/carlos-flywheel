// 每个 FORWARD 子命令的帮助与示例；bin 在 `<命令> --help` 时直接输出。
import { t } from '../i18n.mjs';
import { SUMMARY_I18N, NOTES_I18N } from './help-i18n.mjs';
export const COMMAND_HELP = {
  learn: {
    summary: '管理经验库（add/list/search/render/mark/prune）',
    usage: ['learn add --type <lesson|pitfall|...> --summary <text> [--task-id <taskId>] [--evidence file:line] [--tags a,b]', 'learn list [--status open] [--type lesson] [--task-id <taskId>]', 'learn search --query <text>', 'learn render', 'learn mark --id <L-id> --status applied --by <version>', 'learn prune --older-than 90d --status superseded [--apply]'],
    examples: ['carlos-flywheel learn add --project demo --type lesson --summary "先复现再修复，补负对照" --task-id <taskId>', 'carlos-flywheel learn list --project demo --status open --task-id <taskId>'],
    notes: [
      '--task-id 会把经验关联到任务（存入 taskId）；learn list --task-id 可按任务筛选，task show 会汇总该任务关联的经验。',
      'taskId 只影响带该参数的新记录去重键；历史记录格式与旧去重结果保持兼容。--task-id 必须存在于 task-graph.jsonl，否则返回 TASK_NOT_FOUND（exit 2）且不写 learnings.jsonl。',
    ],
  },
  task: {
    summary: '管理任务图（sync/add/list/next/show/claim/update/render）',
    usage: ['task sync', 'task add --title <text> --priority P0|P1|P2 [--deps id1,id2]', 'task list [--status queued|in_progress|done] [--priority P1]', 'task next [--claim --by <runId>]', 'task show <id>', 'task claim --id <id> --by <runId>', 'task update --id <id> --status queued|in_progress|blocked|done|cancelled [--outcome <text>] [--attempt]', 'task render'],
    examples: ['carlos-flywheel task add --project demo --title "补充验收测试" --priority P1', 'carlos-flywheel task next --project demo --claim --by run-001', 'carlos-flywheel task show --project demo <taskId>'],
    notes: [
      'task next 按优先级（P0 > P1 > P2 > 其他）与创建时间选择依赖已全部完成且未认领的 queued 任务；--claim --by 会在同一次文件锁内原子认领（状态改为 in_progress）。',
      '没有就绪任务时返回 ok:true、task:null、reason:"no_ready_task"（退出码 0）；缺失或未完成的依赖视为未就绪，--claim 必须同时传 --by；返回值含 blockers/blockersCount 说明未就绪原因（status/claimed/waiting_dep/missing_dep）。',
      'task show <id> 只读查看单个任务：依赖及完成状态、反向依赖、blockers、ready 与关联经验 linkedLearnings；未知 id 返回 ok:false、code:"NOT_FOUND"、退出码 1。',
      'task add 校验 priority 仅允许 P0/P1/P2/P3，且 --deps 中的任务必须已存在；非法/缺失分别返回 INVALID_PRIORITY/DEP_NOT_FOUND（exit 2）且不写 JSONL。',
      'task update 只接受 queued、in_progress、blocked、done、cancelled，非法状态返回退出码 2；status=done 时必须提供非空 --outcome，否则返回 OUTCOME_REQUIRED（exit 2）且状态不变。',
    ],
  },
  journal: {
    summary: '记录节点运行、步骤与提交结果，并管理运行锁',
    usage: ['journal start --lock <summary|node|...> --window <HH:mm> [--date YYYY-MM-DD] [--ttl-minutes N]', 'journal step --run <runId> --name <step> --status running|ok|failed|skipped', 'journal finish --run <runId> --result approved|rejected|skipped|failed|needs_attention|env_error', 'journal status [--run <runId>]', 'journal recover [--apply]'],
    examples: ['carlos-flywheel journal start --project demo --lock summary --window 11:00 --ttl-minutes 90', 'carlos-flywheel journal finish --project demo --run <runId> --result skipped'],
  },
  circuit: {
    summary: '熔断闸门与人工审批队列（check/record/trip/reset/request-approval/resolve-approval）',
    usage: ['circuit check', 'circuit record --event submit-result --result approved|rejected|failed|needs_attention|env_error --submission-id <id>', 'circuit trip --rule <id> --reason <text>', 'circuit request-approval --kind <kind> --summary <text> --request-id <id>', 'circuit resolve-approval --id <id> --decision approved|denied --by user --request-id <id> --answer-text <text>'],
    examples: ['carlos-flywheel circuit check --project demo', 'carlos-flywheel circuit request-approval --project demo --kind network --summary "需要访问外部接口" --request-id req-1'],
  },
  alert: {
    summary: '告警队列（raise/list/ack）',
    usage: ['alert raise --level P0|P1|P2 --code <code> --message <text> [--version <v>]', 'alert list [--open]', 'alert ack --id <id> [--note <text>]'],
    examples: ['carlos-flywheel alert raise --project demo --level P1 --code CI_FAILED --message "CI 失败"', 'carlos-flywheel alert list --project demo --open'],
  },
  casebook: {
    summary: '失败/成功案例库（list/show/verify/reject/archive/recommend/add）',
    usage: ['casebook list [--status ...]', 'casebook show <id>', 'casebook verify <id>', 'casebook recommend --query <text>', 'casebook add --file <case.json>'],
    examples: ['carlos-flywheel casebook list --project demo', 'carlos-flywheel casebook show --project demo <id>'],
  },
  triage: {
    summary: '失败分诊：把失败证据归类并给出下一步方向',
    usage: ['triage --source reject|test|gate|env --text <text> [--file <path>]'],
    examples: ['carlos-flywheel triage --project demo --source test --text "AssertionError: expected 1 to equal 2"'],
  },
  spec: {
    summary: '版本规格（create/check/list）',
    usage: ['spec create --version <v> --problem <text> --acceptance <text> --expected-effect <text> [--evidence <text>] [--risk <text>]', 'spec check --version <v>', 'spec list'],
    examples: ['carlos-flywheel spec create --project demo --version 1.2.0 --problem "修复回归" --acceptance "测试通过" --expected-effect "错误率下降"', 'carlos-flywheel spec list --project demo'],
  },
  review: {
    summary: '独立复核记录与预检（packet/record/check）',
    usage: ['review packet --version <v>', 'review record --version <v> --reviewer <name> --implementer <name> --verdict PASS|FAIL [--notes <text>]', 'review check --version <v>'],
    examples: ['carlos-flywheel review packet --project demo --version 1.2.0', 'carlos-flywheel review check --project demo --version 1.2.0'],
  },
  'log-review': {
    summary: '每日日志复盘（只读显式配置的日志源；未配置时 skipped）',
    usage: ['log-review [--date YYYY-MM-DD] [--dry-run] [--home <logDir>]'],
    examples: ['carlos-flywheel log-review --project demo --dry-run', 'carlos-flywheel log-review --project demo --home <logDir>'],
  },
  sentinel: {
    summary: '实时日志哨兵（只读新增日志行，P0/P1 告警入队；未配置日志源时 skipped）',
    usage: ['sentinel [--date YYYY-MM-DD] [--node <name>] [--dry-run] [--home <logDir>]'],
    examples: ['carlos-flywheel sentinel --project demo --dry-run', 'carlos-flywheel sentinel --project demo --node 1100'],
  },
  'repair-tasks': {
    summary: '把告警/失败证据生成可执行修复任务（默认 dry-run）',
    usage: ['repair-tasks [--dry-run] [--date YYYY-MM-DD]', 'repair-tasks --triage --source <source> --text <text>'],
    examples: ['carlos-flywheel repair-tasks --project demo --dry-run', 'carlos-flywheel repair-tasks --project demo --triage --source test --text "AssertionError"'],
  },
  'verify-alert': {
    summary: '只读核验告警需求证据，输出可确认/不可确认结论',
    usage: ['verify-alert [--id <requirementId>] [--home <logDir>]'],
    examples: ['carlos-flywheel verify-alert --project demo', 'carlos-flywheel verify-alert --project demo --id req-xxx'],
  },
  'scan-pending-plans': {
    summary: '扫描显式配置的本地会话库，收集已形成但未实施的候选方案（未配置会话库时 skipped）',
    usage: ['scan-pending-plans [--dry-run] [--db <session.db>] [--days 14]', 'scan-pending-plans --show <messageId>', 'scan-pending-plans --mark <messageId> <status> [--note <text>]'],
    examples: ['carlos-flywheel scan-pending-plans --project demo --dry-run', 'carlos-flywheel scan-pending-plans --project demo --db <path/to/session.db>'],
  },
  'release-jitter': {
    summary: '生成/复用发版窗口随机延迟目标时间（public-release 工作流）',
    usage: ['release-jitter [--date YYYY-MM-DD] [--window 1100|1700] [--dry-run]'],
    examples: ['carlos-flywheel release-jitter --project demo --dry-run', 'carlos-flywheel release-jitter --project demo --window 1100'],
  },
  'score-pool': {
    summary: '候选池评分（public-release 工作流）',
    usage: ['score-pool --input <candidates.json>', 'score-pool --stdin'],
    examples: ['carlos-flywheel score-pool --project demo --input research/candidates.json'],
  },
  'window-preflight': {
    summary: '发版窗口前预检（时间、配额、工作区、版本与发布说明；public-release 工作流）',
    usage: ['window-preflight [--window 1100|1700] [--online] [--dry-run]', 'window-preflight --self-test'],
    examples: ['carlos-flywheel window-preflight --project demo --window 1100', 'carlos-flywheel window-preflight --project demo --self-test'],
  },
  'verify-release': {
    summary: '发布后核验 tag/main/npm/CI 结论并可选记录到 state（public-release 工作流）',
    usage: ['verify-release [--version <v>] [--record] [--wait-ci] [--github-repo owner/repo]', 'verify-release --wait-ci --sha <commit> --timeout 1800'],
    examples: ['carlos-flywheel verify-release --project demo --version 1.2.0', 'carlos-flywheel verify-release --project demo --version 1.2.0 --record'],
  },
  'post-release': {
    summary: '发布后效果复盘（基于次日日志复盘，输出 effective/ineffective/inconclusive）',
    usage: ['post-release [--date YYYY-MM-DD] [--dry-run]'],
    examples: ['carlos-flywheel post-release --project demo --dry-run', 'carlos-flywheel post-release --project demo'],
  },
  'weekly-health': {
    summary: '生成周报：任务/经验/运行/发布后复盘与健康摘要',
    usage: ['weekly-health [--date YYYY-MM-DD] [--days 7] [--dry-run]'],
    examples: ['carlos-flywheel weekly-health --project demo', 'carlos-flywheel weekly-health --project demo --dry-run'],
  },
  'state-rollback': {
    summary: '检查或恢复 state.json 备份（校验 schema、报告丢失范围、重建 schedulesLock）',
    usage: ['state-rollback check [--backup <file>]', 'state-rollback restore [--apply] [--backup <file>] [--repair-schedules-lock]'],
    examples: ['carlos-flywheel state-rollback check --project demo', 'carlos-flywheel state-rollback restore --project demo --apply'],
  },
  sandbox: {
    summary: '在临时副本中试跑命令，不修改真实工作区（参数数组解析，不走 shell）',
    usage: ['sandbox --cmd "<command>"'],
    examples: ['carlos-flywheel sandbox --project demo --cmd "node --version"', 'carlos-flywheel sandbox --project demo --cmd "node scripts/check.mjs"'],
    notes: [
      '解析方式：按参数数组执行，支持简单参数与单/双引号包裹；node 会解析为当前 Node 可执行文件。',
      '不支持 shell 复合语法：管道 |、&&、||、重定向 >/<、通配符展开、变量替换、$() 等（检测到时会返回 SHELL_SYNTAX_UNSUPPORTED，退出码 2）。需要复合步骤时，把步骤写成项目内脚本后运行：carlos-flywheel sandbox --project demo --cmd "node scripts/check.mjs"。',
      '隔离边界：只执行你信任的命令；在临时副本运行并跳过符号链接，不替代真实门禁或授权，不要把凭据、外部写入或不可回滚动作放进沙箱命令。',
    ],
  },
  'research-safety': {
    summary: '研究材料脱敏与安全改写（sanitize）',
    usage: ['research-safety sanitize --text <text> [--max 400]', 'research-safety sanitize --file <path> [--max 400]'],
    examples: ['carlos-flywheel research-safety sanitize --text "联系人邮箱 person@example.invalid"'],
  },
  worktree: {
    summary: 'Git worktree 隔离工作区（create/remove/list）',
    usage: ['worktree create --name <name> [--base HEAD] [--path <dir>]', 'worktree remove --name <name>', 'worktree list'],
    examples: ['carlos-flywheel worktree create --project demo --name exp-1', 'carlos-flywheel worktree remove --project demo --name exp-1'],
    notes: [
      '默认路径：<repo>/.worktrees/carlos-worktree-<name>，始终位于项目仓库内；名称仅允许字母、数字、点、下划线与连字符。',
      '显式 --path <dir>：按传入路径创建，允许指向项目仓库外；外部路径的清理、权限、磁盘与 CI 可见性由调用方负责，存在误清理/越界访问风险，优先使用默认路径。',
      '默认 .worktrees/ 位于仓库内，可能显示为未跟踪文件；建议加入 .gitignore。remove 失败（不存在或无法移除）返回 ok:false、code=WORKTREE_REMOVE_FAILED 且退出码非零。',
    ],
  },
};

export function formatCommandHelp(cmd, lang = 'en') {
  const h = COMMAND_HELP[cmd];
  if (!h) return null;
  const l = (lang === 'zh') ? 'zh' : (lang === 'ja' || lang === 'ru' ? lang : 'en');
  const summary = l === 'zh' ? h.summary : (SUMMARY_I18N[l]?.[cmd] || h.summary);
  const notes = l === 'zh' ? h.notes : (NOTES_I18N[l]?.[cmd] || h.notes);
  const lines = [];
  const sep = l === 'zh' ? '：' : ':';
  lines.push(`carlos-flywheel ${cmd} — ${summary}`);
  lines.push('');
  lines.push(`${t(l, 'common.usage')}${sep}`);
  for (const u of h.usage) lines.push(`  carlos-flywheel ${u.replace(/^task next/, 'task next')}`);
  lines.push('');
  lines.push(`${t(l, 'common.examples')}${sep}`);
  for (const e of h.examples) lines.push(`  ${e}`);
  lines.push('');
  if (Array.isArray(notes) && notes.length) {
    lines.push(`${t(l, 'common.notes')}${sep}`);
    for (const n of notes) lines.push(`  - ${n}`);
    lines.push('');
  }
  lines.push(t(l, 'common.options'));
  return lines.join('\n');
}
