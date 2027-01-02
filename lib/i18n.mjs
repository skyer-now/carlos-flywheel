// Carlos Flywheel 多语言支持：默认英语，支持 zh-CN / en / ja / ru；--json 字段与错误码保持语言无关。
export const SUPPORTED_LANGUAGES = ['en', 'zh', 'ja', 'ru'];
const ALIASES = {
  en: 'en', 'en-us': 'en', 'en-gb': 'en',
  zh: 'zh', 'zh-cn': 'zh', 'zh_cn': 'zh', cn: 'zh', 'zh-hans': 'zh',
  ja: 'ja', 'ja-jp': 'ja', jp: 'ja',
  ru: 'ru', 'ru-ru': 'ru',
};

export function normalizeLanguage(value) {
  if (typeof value !== 'string') return null;
  const k = value.trim().toLowerCase();
  return ALIASES[k] || null;
}

export function resolveLanguage({ cli = null, env = process.env, project = null } = {}) {
  const raw = cli ?? (env && env.CARLOS_FLYWHEEL_LANG) ?? (project && project.language) ?? 'en';
  const lang = normalizeLanguage(String(raw));
  if (!lang) {
    const err = new Error(`Unsupported language: ${raw}. Supported languages: ${SUPPORTED_LANGUAGES.join(', ')}`);
    err.code = 'INVALID_LANGUAGE';
    err.raw = raw;
    err.exitCode = 2;
    throw err;
  }
  return lang;
}

const M = {
  en: {
    'common.usage': 'Usage', 'common.examples': 'Examples', 'common.notes': 'Notes & boundaries', 'common.options': 'Common options: --project <id>, --json, --dry-run; run carlos-flywheel --help for global conventions and exit codes.',
    'err.prefix': 'Error:', 'hint.prefix': 'Hint:',
    'hint.exit2': 'Hint: invalid arguments or usage. Run carlos-flywheel {cmd} --help for usage and examples.',
    'hint.exit3': 'Hint: a run lock is held. Check the holder in the output, wait for release, or follow project policy; do not delete a non-expired lock.',
    'hint.project': 'Hint: run carlos-flywheel project list to see projects, or pass --project <id>.',
    'hint.help': 'Hint: run carlos-flywheel --help or carlos-flywheel <command> --help for usage and examples.',
    'hint.init': 'Hint: run carlos-flywheel init --help for initialization usage and examples.',
    'project.list_header': 'ID\tName\tWorkflow\tWorkspace',
    'project.list_empty': 'No projects yet. Run carlos-flywheel init --repo <git-repo-path> to create the first project.',
    'project.labels': 'Project:', 'project.workflow': 'Workflow:', 'project.timezone': 'Timezone:', 'project.status': 'Status:', 'project.repo': 'Repository:', 'project.workspace': 'Workspace:',
    'project.git': 'Git:', 'project.dirty': '(uncommitted changes)', 'project.clean': '(clean)',
    'project.state': 'State:', 'project.state_missing': 'State: state.json not found', 'project.requirements': 'Requirements queue:',
    'project.learnings': 'Learnings:', 'project.tasks': 'Tasks:', 'project.runs': 'Runs:', 'project.latest_report': 'Latest report:',
    'verify.title': 'verify', 'verify.workflow_missing': 'workflow not set',
    'doctor.title': 'doctor', 'doctor.errors': 'errors', 'doctor.warnings': 'warnings',
    'status.project': 'Project:', 'status.workflow': 'Workflow:', 'status.repo': 'Repository:', 'status.workspace': 'Workspace:',
    'init.dry_header': '[dry-run] Will create project {id} ({workflow})', 'init.config': 'Config:', 'init.workspace': 'Workspace:', 'init.will_create': 'Will create:',
    'init.next': 'Next: carlos-flywheel verify --project {id}', 'init.done': 'Initialized project {id} ({workflow})', 'init.done_next': 'Next: carlos-flywheel verify --project {id}',
    'init.err_missing_repo': 'init requires --repo <git-repo-directory>', 'init.err_repo_missing': 'Repository directory does not exist or is not a directory: {path}',
    'init.err_not_git': 'Directory is not a Git repository: {path}', 'init.err_bad_id': 'Invalid project id (use lowercase letters, digits, hyphens): {id}; pass --id <id>',
    'init.err_workflow': 'Unknown workflow: {workflow}; available workflows: {available}', 'init.err_timezone': 'Invalid timezone: {tz} (use an IANA timezone such as Asia/Shanghai or UTC)',
    'init.err_repo_ws': 'repo and workspace cannot be the same: {path}', 'init.err_project_exists': 'Project config already exists, refusing to overwrite: {path}',
    'init.err_workspace_exists': 'Workspace directory already exists, refusing to overwrite: {path}', 'init.err_template_missing': 'Generic RUNBOOK template is missing: {path}',
    'render.learn.duplicate': 'exists', 'render.learn.added': 'added', 'render.learn.head': 'Learning {status} {id} ({type}, {status2})',
    'render.learn.summary': 'Summary:', 'render.learn.task': 'Linked task:', 'render.learn.duplicate_note': '(duplicate content; reusing existing record)',
    'render.learn.empty': 'No matching learnings (add one with carlos-flywheel learn add)', 'render.learn.count': 'Learnings: {count}',
    'render.task.next': 'Next task {id}: {title} ({priority}, {status})', 'render.task.none': 'No ready task ({reason})',
    'render.task.added': 'added', 'render.task.exists': 'exists', 'render.task.head': 'Task {status} {id} ({priority}, {status2})',
    'render.task.title': 'Title:', 'render.task.deps': 'Dependencies:', 'render.task.outcome': 'Outcome:', 'render.task.blockers': 'Blockers: {count} (details in --json)', 'render.task.learnings': 'Linked learnings: {count}',
    'render.task.empty': 'No matching tasks (add one with carlos-flywheel task add)', 'render.task.count': 'Tasks: {count}',
    'render.journal.runId': 'runId: {runId}', 'render.journal.start_meta': 'Date: {date}  Window: {window}  Lock: {lock}', 'render.journal.lockFile': 'Lock file: {file}', 'render.journal.next': 'Next: carlos-flywheel journal finish --project {project} --run {runId} --result skipped',
    'render.journal.finished': 'Finished run runId: {runId}', 'render.journal.result': 'Result:', 'render.journal.minutes': 'Duration: {minutes} minutes', 'render.journal.budget': 'Budget warning: {code}',
    'render.journal.step': 'Step {name}: {status} (runId={runId})', 'render.journal.heartbeat': 'Refreshed run {runId} (expires {expiresAt})',
    'render.journal.status_meta': 'Status: {status}  Window: {window}  Date: {date}', 'render.journal.lock_held': 'held', 'render.journal.lock_free': 'not held',
    'render.journal.empty': 'No runs recorded', 'render.journal.runs_count': 'Runs: {count}',
    'render.journal.recover': 'Lock recovery check: expired {expired} / active {active} / invalid {invalid}{suffix}', 'render.journal.recover_dry': ' (dry-run, nothing removed)', 'render.journal.recover_applied': ', recovered {recovered}',
    'render.detail_json': '{key}: {value}', 'render.items': '{key}: {count} items (details in --json)', 'render.object': '{key}: (details in --json)',
    'overview.title': 'Carlos Flywheel overview', 'overview.health_ok': 'ok', 'overview.health_bad': 'errors', 'overview.health': 'Health: {state} (passed {passed}/{total}, warnings {warnings})',
    'overview.state': 'State: rev={rev} status={status} current={current} prepared={prepared}{pause}', 'overview.paused': ' [PAUSED]', 'overview.plan': 'Today plan {date}: ',
    'overview.no_slots': '(no slots)', 'overview.summary': 'Tasks: open {open}/{total}; Learnings: open {lopen}/{ltotal}; Runs: {runs}; Post-release: {pr} (effective {eff} / ineffective {ineff} / inconclusive {inc} / pending {pend})',
    'overview.locks': 'Locks: active {active} / expired {expired} / invalid {invalid}; Alerts: open {open}/{total} (P0 {p0} / P1 {p1})', 'overview.latest': 'Latest report: {latest}',
    'lang.unsupported': 'Error: unsupported language "{raw}". Supported languages: en, zh, ja, ru.',
  },
  zh: {
    'common.usage': '用法', 'common.examples': '示例', 'common.notes': '说明与边界', 'common.options': '通用选项：--project <id>（指定项目）、--json（机器可读输出）、--dry-run（只读预览）；运行 carlos-flywheel --help 查看全局约定与退出码。',
    'err.prefix': '错误：', 'hint.prefix': '提示：',
    'hint.exit2': '提示：参数或用法有误；运行 carlos-flywheel {cmd} --help 查看用法与示例。',
    'hint.exit3': '提示：运行锁被占用；请查看输出中的 holder，等待锁释放或按项目策略处理，不要手工删除未过期锁。',
    'hint.project': '提示：运行 carlos-flywheel project list 查看可用项目，或用 --project <id> 指定项目。',
    'hint.help': '提示：运行 carlos-flywheel --help 或 carlos-flywheel <命令> --help 查看用法与示例。',
    'hint.init': '提示：运行 carlos-flywheel init --help 查看初始化用法与示例。',
    'project.list_header': 'ID\t名称\t工作流\t工作区',
    'project.list_empty': '暂无项目。运行 carlos-flywheel init --repo <git仓库路径> 创建第一个项目。',
    'project.labels': '项目：', 'project.workflow': '工作流：', 'project.timezone': '时区：', 'project.status': '状态：', 'project.repo': '仓库：', 'project.workspace': '工作区：',
    'project.git': 'Git：', 'project.dirty': '（有未提交改动）', 'project.clean': '（干净）',
    'project.state': '状态：', 'project.state_missing': '状态：未找到 state.json', 'project.requirements': '需求队列：',
    'project.learnings': '学习库：', 'project.tasks': '任务：', 'project.runs': '运行记录：', 'project.latest_report': '最近报告：',
    'verify.title': '', 'verify.workflow_missing': '未设置 workflow',
    'doctor.title': 'doctor', 'doctor.errors': 'errors', 'doctor.warnings': 'warnings',
    'status.project': '项目：', 'status.workflow': '工作流：', 'status.repo': '仓库：', 'status.workspace': '工作区：',
    'init.dry_header': '[dry-run] 将创建项目 {id} ({workflow})', 'init.config': '配置：', 'init.workspace': '工作区：', 'init.will_create': '将创建：',
    'init.next': '下一步：carlos-flywheel verify --project {id}', 'init.done': '已初始化项目 {id}（{workflow}）', 'init.done_next': '下一步：carlos-flywheel verify --project {id}',
    'init.err_missing_repo': 'init 需要 --repo <git仓库目录>', 'init.err_repo_missing': '仓库目录不存在或不是目录：{path}',
    'init.err_not_git': '仓库不是 Git 仓库：{path}', 'init.err_bad_id': '项目 id 非法（需为小写字母/数字/连字符）：{id}；请用 --id 指定',
    'init.err_workflow': '未知 workflow：{workflow}；可用 workflow：{available}', 'init.err_timezone': '时区非法：{tz}（请使用 IANA 时区名，如 Asia/Shanghai、UTC）',
    'init.err_repo_ws': 'repo 与 workspace 不能相同：{path}', 'init.err_project_exists': '项目配置已存在，拒绝覆盖：{path}',
    'init.err_workspace_exists': 'workspace 目录已存在，拒绝覆盖：{path}', 'init.err_template_missing': '缺少通用 RUNBOOK 模板：{path}',
    'render.learn.duplicate': '存在', 'render.learn.added': '添加', 'render.learn.head': '已{status}经验 {id}（{type}，{status2}）',
    'render.learn.summary': '摘要：', 'render.learn.task': '关联任务：', 'render.learn.duplicate_note': '（重复内容，沿用已有记录）',
    'render.learn.empty': '暂无符合条件的经验记录（可用 carlos-flywheel learn add 添加）', 'render.learn.count': '经验 {count} 条',
    'render.task.next': '下一任务 {id}：{title}（{priority}，{status}）', 'render.task.none': '暂无可认领任务（{reason}）',
    'render.task.added': '添加', 'render.task.exists': '存在', 'render.task.head': '已{status}任务 {id}（{priority}，{status2}）',
    'render.task.title': '标题：', 'render.task.deps': '依赖：', 'render.task.outcome': '结果：', 'render.task.blockers': '阻塞项：{count} 个（详情见 --json）', 'render.task.learnings': '关联经验：{count} 条',
    'render.task.empty': '暂无符合条件任务（可用 carlos-flywheel task add 添加）', 'render.task.count': '任务 {count} 条',
    'render.journal.runId': 'runId: {runId}', 'render.journal.start_meta': '日期：{date}  窗口：{window}  锁：{lock}', 'render.journal.lockFile': '锁文件：{file}', 'render.journal.next': '下一步：carlos-flywheel journal finish --project {project} --run {runId} --result skipped',
    'render.journal.finished': '已完成运行 runId：{runId}', 'render.journal.result': '结果：', 'render.journal.minutes': '耗时：{minutes} 分钟', 'render.journal.budget': '预算告警：{code}',
    'render.journal.step': '步骤 {name}：{status}（runId={runId}）', 'render.journal.heartbeat': '已续期运行 {runId}（至 {expiresAt}）',
    'render.journal.status_meta': '状态：{status}  窗口：{window}  日期：{date}', 'render.journal.lock_held': '持有中', 'render.journal.lock_free': '未持有',
    'render.journal.empty': '暂无运行记录', 'render.journal.runs_count': '运行记录 {count} 条',
    'render.journal.recover': '锁恢复检查：过期 {expired} / 活跃 {active} / 无效 {invalid}{suffix}', 'render.journal.recover_dry': '（dry-run，未清理）', 'render.journal.recover_applied': '，已清理 {recovered}',
    'render.detail_json': '{key}：{value}', 'render.items': '{key}：{count} 项（详情见 --json）', 'render.object': '{key}：（详情见 --json）',
    'overview.title': 'Carlos Flywheel 状态看板', 'overview.health_ok': '✅ ok', 'overview.health_bad': '❌ 有错误', 'overview.health': '健康：{state}（passed {passed}/{total}，warnings {warnings}）',
    'overview.state': '状态：rev={rev} status={status} current={current} prepared={prepared}{pause}', 'overview.paused': ' [PAUSED]', 'overview.plan': '今日计划 {date}：',
    'overview.no_slots': '（无槽位）', 'overview.summary': '任务：open {open}/{total}；经验：open {lopen}/{ltotal}；运行记录：{runs}；发布后复盘：{pr}（effective {eff} / ineffective {ineff} / inconclusive {inc} / pending {pend}）',
    'overview.locks': '运行锁：active {active} / expired {expired} / invalid {invalid}；告警：open {open}/{total}（P0 {p0} / P1 {p1}）', 'overview.latest': '最近报告：{latest}',
    'lang.unsupported': '错误：不支持的语言 "{raw}"。支持的语言：en、zh、ja、ru。',
  },
  ja: {
    'common.usage': '使い方', 'common.examples': '例', 'common.notes': '説明と境界', 'common.options': '共通オプション：--project <id>、--json、--dry-run。全体の規約と終了コードは carlos-flywheel --help を参照。',
    'err.prefix': 'エラー：', 'hint.prefix': 'ヒント：',
    'hint.exit2': 'ヒント：引数または使い方が不正です。carlos-flywheel {cmd} --help を実行してください。',
    'hint.exit3': 'ヒント：実行ロックが使用中です。出力の holder を確認し、解放を待つかプロジェクト方針に従ってください。期限切れでないロックを手動削除しないでください。',
    'hint.project': 'ヒント：carlos-flywheel project list でプロジェクトを確認するか、--project <id> を指定してください。',
    'hint.help': 'ヒント：carlos-flywheel --help または carlos-flywheel <command> --help を参照してください。',
    'hint.init': 'ヒント：carlos-flywheel init --help を参照してください。',
    'project.list_header': 'ID\t名前\tワークフロー\tワークスペース',
    'project.list_empty': 'プロジェクトはまだありません。carlos-flywheel init --repo <git-repo-path> で作成してください。',
    'project.labels': 'プロジェクト：', 'project.workflow': 'ワークフロー：', 'project.timezone': 'タイムゾーン：', 'project.status': '状態：', 'project.repo': 'リポジトリ：', 'project.workspace': 'ワークスペース：',
    'project.git': 'Git：', 'project.dirty': '（未コミットの変更あり）', 'project.clean': '（クリーン）',
    'project.state': '状態：', 'project.state_missing': '状態：state.json が見つかりません', 'project.requirements': '要件キュー：',
    'project.learnings': '学び：', 'project.tasks': 'タスク：', 'project.runs': '実行：', 'project.latest_report': '最新レポート：',
    'verify.title': '', 'verify.workflow_missing': 'workflow 未設定',
    'doctor.title': 'doctor', 'doctor.errors': 'errors', 'doctor.warnings': 'warnings',
    'status.project': 'プロジェクト：', 'status.workflow': 'ワークフロー：', 'status.repo': 'リポジトリ：', 'status.workspace': 'ワークスペース：',
    'init.dry_header': '[dry-run] プロジェクト {id} ({workflow}) を作成します', 'init.config': '設定：', 'init.workspace': 'ワークスペース：', 'init.will_create': '作成予定：',
    'init.next': '次：carlos-flywheel verify --project {id}', 'init.done': 'プロジェクト {id}（{workflow}）を初期化しました', 'init.done_next': '次：carlos-flywheel verify --project {id}',
    'init.err_missing_repo': 'init には --repo <git-repo-directory> が必要です', 'init.err_repo_missing': 'リポジトリディレクトリが存在しないかディレクトリではありません：{path}',
    'init.err_not_git': 'Git リポジトリではありません：{path}', 'init.err_bad_id': 'プロジェクト id が不正です（小文字・数字・ハイフン）：{id}。--id を指定してください',
    'init.err_workflow': '不明な workflow：{workflow}；利用可能：{available}', 'init.err_timezone': '無効なタイムゾーン：{tz}（Asia/Shanghai や UTC などの IANA 名）',
    'init.err_repo_ws': 'repo と workspace は同じにできません：{path}', 'init.err_project_exists': 'プロジェクト設定が既に存在するため上書きしません：{path}',
    'init.err_workspace_exists': 'ワークスペースが既に存在するため上書きしません：{path}', 'init.err_template_missing': '汎用 RUNBOOK テンプレートがありません：{path}',
    'render.learn.duplicate': '既存', 'render.learn.added': '追加', 'render.learn.head': '学びを{status}：{id}（{type}，{status2}）',
    'render.learn.summary': '概要：', 'render.learn.task': '関連タスク：', 'render.learn.duplicate_note': '（重複のため既存レコードを利用）',
    'render.learn.empty': '該当する学びはありません（carlos-flywheel learn add で追加）', 'render.learn.count': '学び {count} 件',
    'render.task.next': '次のタスク {id}：{title}（{priority}，{status}）', 'render.task.none': '実行可能なタスクはありません（{reason}）',
    'render.task.added': '追加', 'render.task.exists': '既存', 'render.task.head': 'タスクを{status}：{id}（{priority}，{status2}）',
    'render.task.title': 'タイトル：', 'render.task.deps': '依存：', 'render.task.outcome': '結果：', 'render.task.blockers': 'ブロッカー：{count} 件（詳細は --json）', 'render.task.learnings': '関連する学び：{count} 件',
    'render.task.empty': '該当するタスクはありません（carlos-flywheel task add で追加）', 'render.task.count': 'タスク {count} 件',
    'render.journal.runId': 'runId: {runId}', 'render.journal.start_meta': '日付：{date}  ウィンドウ：{window}  ロック：{lock}', 'render.journal.lockFile': 'ロックファイル：{file}', 'render.journal.next': '次：carlos-flywheel journal finish --project {project} --run {runId} --result skipped',
    'render.journal.finished': '実行完了 runId：{runId}', 'render.journal.result': '結果：', 'render.journal.minutes': '所要時間：{minutes} 分', 'render.journal.budget': '予算警告：{code}',
    'render.journal.step': 'ステップ {name}：{status}（runId={runId}）', 'render.journal.heartbeat': '実行 {runId} を更新（期限 {expiresAt}）',
    'render.journal.status_meta': '状態：{status}  ウィンドウ：{window}  日付：{date}', 'render.journal.lock_held': '保持中', 'render.journal.lock_free': '未保持',
    'render.journal.empty': '実行記録はありません', 'render.journal.runs_count': '実行記録 {count} 件',
    'render.journal.recover': 'ロック回復確認：期限切れ {expired} / 有効 {active} / 無効 {invalid}{suffix}', 'render.journal.recover_dry': '（dry-run、未削除）', 'render.journal.recover_applied': '、{recovered} 件を削除',
    'render.detail_json': '{key}：{value}', 'render.items': '{key}：{count} 件（詳細は --json）', 'render.object': '{key}：（詳細は --json）',
    'overview.title': 'Carlos Flywheel 概要', 'overview.health_ok': '✅ ok', 'overview.health_bad': '❌ エラーあり', 'overview.health': 'ヘルス：{state}（passed {passed}/{total}、warnings {warnings}）',
    'overview.state': '状態：rev={rev} status={status} current={current} prepared={prepared}{pause}', 'overview.paused': ' [PAUSED]', 'overview.plan': '本日の計画 {date}：',
    'overview.no_slots': '（スロットなし）', 'overview.summary': 'タスク：open {open}/{total}；学び：open {lopen}/{ltotal}；実行：{runs}；リリース後：{pr}（effective {eff} / ineffective {ineff} / inconclusive {inc} / pending {pend}）',
    'overview.locks': 'ロック：active {active} / expired {expired} / invalid {invalid}；アラート：open {open}/{total}（P0 {p0} / P1 {p1}）', 'overview.latest': '最新レポート：{latest}',
    'lang.unsupported': 'エラー：未対応の言語 "{raw}"。対応言語：en、zh、ja、ru。',
  },
  ru: {
    'common.usage': 'Использование', 'common.examples': 'Примеры', 'common.notes': 'Примечания и границы', 'common.options': 'Общие параметры: --project <id>, --json, --dry-run; общие соглашения и коды выхода: carlos-flywheel --help.',
    'err.prefix': 'Ошибка:', 'hint.prefix': 'Подсказка:',
    'hint.exit2': 'Подсказка: неверные аргументы или использование. Выполните carlos-flywheel {cmd} --help.',
    'hint.exit3': 'Подсказка: блокировка запуска занята. Проверьте holder в выводе, дождитесь освобождения или следуйте политике проекта; не удаляйте неистёкшую блокировку.',
    'hint.project': 'Подсказка: выполните carlos-flywheel project list или укажите --project <id>.',
    'hint.help': 'Подсказка: выполните carlos-flywheel --help или carlos-flywheel <command> --help.',
    'hint.init': 'Подсказка: выполните carlos-flywheel init --help.',
    'project.list_header': 'ID\tИмя\tWorkflow\tРабочая область',
    'project.list_empty': 'Проектов пока нет. Выполните carlos-flywheel init --repo <git-repo-path>.',
    'project.labels': 'Проект:', 'project.workflow': 'Workflow:', 'project.timezone': 'Часовой пояс:', 'project.status': 'Статус:', 'project.repo': 'Репозиторий:', 'project.workspace': 'Рабочая область:',
    'project.git': 'Git:', 'project.dirty': '(есть незакоммиченные изменения)', 'project.clean': '(чисто)',
    'project.state': 'Состояние:', 'project.state_missing': 'Состояние: state.json не найден', 'project.requirements': 'Очередь требований:',
    'project.learnings': 'Знания:', 'project.tasks': 'Задачи:', 'project.runs': 'Запуски:', 'project.latest_report': 'Последний отчёт:',
    'verify.title': '', 'verify.workflow_missing': 'workflow не задан',
    'doctor.title': 'doctor', 'doctor.errors': 'errors', 'doctor.warnings': 'warnings',
    'status.project': 'Проект:', 'status.workflow': 'Workflow:', 'status.repo': 'Репозиторий:', 'status.workspace': 'Рабочая область:',
    'init.dry_header': '[dry-run] Будет создан проект {id} ({workflow})', 'init.config': 'Конфигурация:', 'init.workspace': 'Рабочая область:', 'init.will_create': 'Будет создано:',
    'init.next': 'Далее: carlos-flywheel verify --project {id}', 'init.done': 'Проект {id} ({workflow}) инициализирован', 'init.done_next': 'Далее: carlos-flywheel verify --project {id}',
    'init.err_missing_repo': 'init требует --repo <git-repo-directory>', 'init.err_repo_missing': 'Каталог репозитория не существует или не является каталогом: {path}',
    'init.err_not_git': 'Каталог не является Git-репозиторием: {path}', 'init.err_bad_id': 'Недопустимый id проекта (строчные буквы, цифры, дефисы): {id}; укажите --id <id>',
    'init.err_workflow': 'Неизвестный workflow: {workflow}; доступно: {available}', 'init.err_timezone': 'Недопустимый часовой пояс: {tz} (используйте IANA, например Asia/Shanghai или UTC)',
    'init.err_repo_ws': 'repo и workspace не могут совпадать: {path}', 'init.err_project_exists': 'Конфигурация проекта уже существует, перезапись запрещена: {path}',
    'init.err_workspace_exists': 'Каталог рабочей области уже существует, перезапись запрещена: {path}', 'init.err_template_missing': 'Отсутствует шаблон generic RUNBOOK: {path}',
    'render.learn.duplicate': 'существующее', 'render.learn.added': 'добавлено', 'render.learn.head': 'Знание {status}: {id} ({type}, {status2})',
    'render.learn.summary': 'Кратко:', 'render.learn.task': 'Связанная задача:', 'render.learn.duplicate_note': '(дубликат, используется существующая запись)',
    'render.learn.empty': 'Подходящих знаний нет (добавьте через carlos-flywheel learn add)', 'render.learn.count': 'Знания: {count}',
    'render.task.next': 'Следующая задача {id}: {title} ({priority}, {status})', 'render.task.none': 'Нет готовых задач ({reason})',
    'render.task.added': 'добавлено', 'render.task.exists': 'существует', 'render.task.head': 'Задача {status}: {id} ({priority}, {status2})',
    'render.task.title': 'Название:', 'render.task.deps': 'Зависимости:', 'render.task.outcome': 'Результат:', 'render.task.blockers': 'Блокеры: {count} (подробности в --json)', 'render.task.learnings': 'Связанные знания: {count}',
    'render.task.empty': 'Подходящих задач нет (добавьте через carlos-flywheel task add)', 'render.task.count': 'Задачи: {count}',
    'render.journal.runId': 'runId: {runId}', 'render.journal.start_meta': 'Дата: {date}  Окно: {window}  Блокировка: {lock}', 'render.journal.lockFile': 'Файл блокировки: {file}', 'render.journal.next': 'Далее: carlos-flywheel journal finish --project {project} --run {runId} --result skipped',
    'render.journal.finished': 'Запуск завершён runId: {runId}', 'render.journal.result': 'Результат:', 'render.journal.minutes': 'Длительность: {minutes} мин', 'render.journal.budget': 'Предупреждение бюджета: {code}',
    'render.journal.step': 'Шаг {name}: {status} (runId={runId})', 'render.journal.heartbeat': 'Запуск {runId} продлён (до {expiresAt})',
    'render.journal.status_meta': 'Статус: {status}  Окно: {window}  Дата: {date}', 'render.journal.lock_held': 'удерживается', 'render.journal.lock_free': 'не удерживается',
    'render.journal.empty': 'Запусков пока нет', 'render.journal.runs_count': 'Запуски: {count}',
    'render.journal.recover': 'Проверка восстановления блокировок: истекло {expired} / активно {active} / неверно {invalid}{suffix}', 'render.journal.recover_dry': ' (dry-run, ничего не удалено)', 'render.journal.recover_applied': ', восстановлено {recovered}',
    'render.detail_json': '{key}: {value}', 'render.items': '{key}: элементов {count} (подробности в --json)', 'render.object': '{key}: (подробности в --json)',
    'overview.title': 'Обзор Carlos Flywheel', 'overview.health_ok': '✅ ok', 'overview.health_bad': '❌ есть ошибки', 'overview.health': 'Здоровье: {state} (passed {passed}/{total}, warnings {warnings})',
    'overview.state': 'Состояние: rev={rev} status={status} current={current} prepared={prepared}{pause}', 'overview.paused': ' [PAUSED]', 'overview.plan': 'План на сегодня {date}: ',
    'overview.no_slots': '(нет слотов)', 'overview.summary': 'Задачи: open {open}/{total}; Знания: open {lopen}/{ltotal}; Запуски: {runs}; Пост-релиз: {pr} (effective {eff} / ineffective {ineff} / inconclusive {inc} / pending {pend})',
    'overview.locks': 'Блокировки: active {active} / expired {expired} / invalid {invalid}; Оповещения: open {open}/{total} (P0 {p0} / P1 {p1})', 'overview.latest': 'Последний отчёт: {latest}',
    'lang.unsupported': 'Ошибка: неподдерживаемый язык "{raw}". Поддерживаются: en, zh, ja, ru.',
  },
};

const EXTRA = {
  en: {
    'err.project_missing': 'Missing --project; available projects: {list}',
    'err.project_not_found': 'Project not found: {id}; available projects: {list}',
    'err.unknown_cmd': 'Unknown command: {cmd}',
    'err.unknown_project_sub': 'Unknown project subcommand: {sub}',
    'err.unknown_arg': 'Unknown argument: {arg} (command {cmd})',
    'err.workspace_missing': 'Project is missing workspace: {id}',
    'err.script_missing': 'Script not found: {script}',
    'err.unknown_help_target': 'Unknown command: {cmd}',
    'hint.help_target': 'Hint: run carlos-flywheel --help to list all commands.',
    'val.id': 'id must be a lowercase slug (letters, digits, hyphens)',
    'val.name': 'Missing name',
    'val.repo_abs': 'repo must be an absolute path',
    'val.workspace_abs': 'workspace must be an absolute path',
    'val.workflow_missing': 'Missing workflow',
    'val.workflow_unknown': 'Unknown workflow: {workflow}; available: {available}',
    'val.timezone': 'Missing timezone; default is Asia/Shanghai',
    'val.repo_ws_same': 'repo and workspace cannot be the same',
    'render.journal.lock': 'Lock: {state}',
    'render.task.updated': 'Task updated {id} ({priority}, {status})',
    'render.task.show': 'Task {id} ({priority}, {status})',
  },
  zh: {
    'err.project_missing': '缺少 --project，可用项目：{list}',
    'err.project_not_found': '项目不存在：{id}，可用项目：{list}',
    'err.unknown_cmd': '未知命令：{cmd}',
    'err.unknown_project_sub': '未知 project 子命令：{sub}',
    'err.unknown_arg': '未知参数：{arg}（命令 {cmd}）',
    'err.workspace_missing': '项目缺少 workspace：{id}',
    'err.script_missing': '脚本不存在：{script}',
    'err.unknown_help_target': '未知命令：{cmd}',
    'hint.help_target': '提示：运行 carlos-flywheel --help 查看全部命令。',
    'val.id': 'id 必须是合法的小写 slug',
    'val.name': '缺少 name',
    'val.repo_abs': 'repo 必须是绝对路径',
    'val.workspace_abs': 'workspace 必须是绝对路径',
    'val.workflow_missing': '缺少 workflow',
    'val.workflow_unknown': '未知 workflow：{workflow}；可用 workflow：{available}',
    'val.timezone': '缺少 timezone，默认 Asia/Shanghai',
    'val.repo_ws_same': 'repo 与 workspace 不能相同',
    'render.journal.lock': '锁：{state}',
    'render.task.updated': '已更新任务 {id}（{priority}，{status}）',
    'render.task.show': '任务 {id}（{priority}，{status}）',
  },
  ja: {
    'err.project_missing': '--project がありません。利用可能：{list}',
    'err.project_not_found': 'プロジェクトが見つかりません：{id}。利用可能：{list}',
    'err.unknown_cmd': '不明なコマンド：{cmd}',
    'err.unknown_project_sub': '不明な project サブコマンド：{sub}',
    'err.unknown_arg': '不明な引数：{arg}（コマンド {cmd}）',
    'err.workspace_missing': 'プロジェクトに workspace がありません：{id}',
    'err.script_missing': 'スクリプトが見つかりません：{script}',
    'err.unknown_help_target': '不明なコマンド：{cmd}',
    'hint.help_target': 'ヒント：carlos-flywheel --help で全コマンドを確認してください。',
    'val.id': 'id は小文字の slug（英数字とハイフン）である必要があります',
    'val.name': 'name がありません',
    'val.repo_abs': 'repo は絶対パスである必要があります',
    'val.workspace_abs': 'workspace は絶対パスである必要があります',
    'val.workflow_missing': 'workflow がありません',
    'val.workflow_unknown': '不明な workflow：{workflow}。利用可能：{available}',
    'val.timezone': 'timezone がありません（既定は Asia/Shanghai）',
    'val.repo_ws_same': 'repo と workspace は同じにできません',
    'render.journal.lock': 'ロック：{state}',
    'render.task.updated': 'タスク更新 {id}（{priority}，{status}）',
    'render.task.show': 'タスク {id}（{priority}，{status}）',
  },
  ru: {
    'err.project_missing': 'Не указан --project; доступные проекты: {list}',
    'err.project_not_found': 'Проект не найден: {id}; доступные проекты: {list}',
    'err.unknown_cmd': 'Неизвестная команда: {cmd}',
    'err.unknown_project_sub': 'Неизвестная подкоманда project: {sub}',
    'err.unknown_arg': 'Неизвестный аргумент: {arg} (команда {cmd})',
    'err.workspace_missing': 'У проекта отсутствует workspace: {id}',
    'err.script_missing': 'Скрипт не найден: {script}',
    'err.unknown_help_target': 'Неизвестная команда: {cmd}',
    'hint.help_target': 'Подсказка: выполните carlos-flywheel --help для списка команд.',
    'val.id': 'id должен быть допустимым slug (строчные буквы, цифры, дефисы)',
    'val.name': 'Отсутствует name',
    'val.repo_abs': 'repo должен быть абсолютным путём',
    'val.workspace_abs': 'workspace должен быть абсолютным путём',
    'val.workflow_missing': 'Отсутствует workflow',
    'val.workflow_unknown': 'Неизвестный workflow: {workflow}; доступно: {available}',
    'val.timezone': 'Отсутствует timezone; по умолчанию Asia/Shanghai',
    'val.repo_ws_same': 'repo и workspace не могут совпадать',
    'render.journal.lock': 'Блокировка: {state}',
    'render.task.updated': 'Задача обновлена {id} ({priority}, {status})',
    'render.task.show': 'Задача {id} ({priority}, {status})',
  },
};
for (const l of Object.keys(EXTRA)) Object.assign(M[l], EXTRA[l]);

export function t(lang, key, vars = {}) {
  const l = normalizeLanguage(lang) || 'en';
  let str = (M[l] && M[l][key]) || (M.en && M.en[key]) || key;
  for (const [k, v] of Object.entries(vars || {})) str = str.split(`{${k}}`).join(String(v));
  return str;
}

export const TOP_HELP = {
  en: `Carlos Flywheel — local auto-learning / auto-development / auto-release orchestration

Usage:
  carlos-flywheel <command> [options] [--project <id>] [--json] [--dry-run] [--lang en|zh|ja|ru]
  carlos-flywheel <command> --help | carlos-flywheel help <command>
  carlos-flywheel --version | --help

Language:
  Default: English (en). Use --lang en|zh|ja|ru or CARLOS_FLYWHEEL_LANG, or project config "language".
  Docs: README.md (en), README.zh-CN.md, README.ja.md, README.ru.md; docs/cli.*; docs/i18n.md.

Personal core (works with generic workflow):
  init --repo <git-repo> [--id <id>] [--workflow generic|public-release] [--timezone <IANA>] [--dry-run]
  project list [--json] | project show <id> [--json]
  verify --project <id> | doctor --project <id> | overview --project <id> | status --project <id>

Learning: learn, log-review, sentinel, triage, casebook, spec, review, research-safety
Development: task, journal, circuit, alert, repair-tasks, verify-alert, post-release, weekly-health, state-rollback, sandbox, worktree
Release (public-release workflow only): scan-pending-plans, release-jitter, score-pool, window-preflight, verify-release

Output & exit codes:
  Default human-readable for learn/task/journal and top-level commands; --json prints machine-readable JSON on stdout (human hints/errors on stderr).
  0 success/skipped/preview; 1 check or runtime failure; 2 usage/config/unsupported workflow; 3 lock held; 4 migration destination exists.

Environment: CARLOS_FLYWHEEL_HOME, CARLOS_FLYWHEEL_PROJECT, CARLOS_FLYWHEEL_LANG, CARLOS_FLYWHEEL_TIMEZONE (default Asia/Shanghai).
`,
  zh: `Carlos Flywheel（卡洛斯飞轮）— 本地自动学习 / 自动开发 / 自动发布编排

用法：
  carlos-flywheel <命令> [参数...] [--project <id>] [--json] [--dry-run] [--lang en|zh|ja|ru]
  carlos-flywheel <命令> --help | carlos-flywheel help <命令>
  carlos-flywheel --version | --help

语言：
  默认英语（en）；可用 --lang en|zh|ja|ru、CARLOS_FLYWHEEL_LANG 或项目配置 language 切换。
  文档：README.md (en)、README.zh-CN.md、README.ja.md、README.ru.md；docs/cli.*；docs/i18n.md。

个人主线（generic 工作流即可用）：
  init --repo <git仓库> [--id <id>] [--workflow generic|public-release] [--timezone <IANA>] [--dry-run]
  project list [--json] | project show <id> [--json]
  verify --project <id> | doctor --project <id> | overview --project <id> | status --project <id>

学习：learn、log-review、sentinel、triage、casebook、spec、review、research-safety
开发：task、journal、circuit、alert、repair-tasks、verify-alert、post-release、weekly-health、state-rollback、sandbox、worktree
发布（仅 public-release 工作流）：scan-pending-plans、release-jitter、score-pool、window-preflight、verify-release

输出约定（输出与退出码）：
  learn/task/journal 与顶层命令默认人类可读；--json 输出机器可读 JSON（stdout 仅结果，提示/错误走 stderr）。
  0 成功/跳过/预览；1 检查/运行失败；2 用法/配置/workflow 不支持；3 锁被占用；4 迁移目标已存在。

环境变量：CARLOS_FLYWHEEL_HOME、CARLOS_FLYWHEEL_PROJECT、CARLOS_FLYWHEEL_LANG、CARLOS_FLYWHEEL_TIMEZONE（默认 Asia/Shanghai）。
`,
  ja: `Carlos Flywheel — ローカル自動学習 / 自動開発 / 自動リリースのオーケストレーション

使い方：
  carlos-flywheel <command> [options] [--project <id>] [--json] [--dry-run] [--lang en|zh|ja|ru]
  carlos-flywheel <command> --help | carlos-flywheel help <command>
  carlos-flywheel --version | --help

言語：
  既定は英語（en）。--lang en|zh|ja|ru、CARLOS_FLYWHEEL_LANG、プロジェクト設定 language で切替。
  ドキュメント：README.md (en)、README.zh-CN.md、README.ja.md、README.ru.md；docs/cli.*；docs/i18n.md。

個人向けコア（generic workflow）：
  init --repo <git-repo> [--id <id>] [--workflow generic|public-release] [--timezone <IANA>] [--dry-run]
  project list [--json] | project show <id> [--json]
  verify --project <id> | doctor --project <id> | overview --project <id> | status --project <id>

学習：learn / log-review / sentinel / triage / casebook / spec / review / research-safety
開発：task / journal / circuit / alert / repair-tasks / verify-alert / post-release / weekly-health / state-rollback / sandbox / worktree
リリース（public-release workflow のみ）：scan-pending-plans / release-jitter / score-pool / window-preflight / verify-release

出力と終了コード：
  learn/task/journal とトップレベルは既定で人間向け出力；--json は stdout に機械可読 JSON（ヒント/エラーは stderr）。
  0 成功/スキップ/プレビュー；1 チェック/実行失敗；2 引数/設定/非対応 workflow；3 ロック使用中；4 移行先が存在。
環境変数：CARLOS_FLYWHEEL_HOME、CARLOS_FLYWHEEL_PROJECT、CARLOS_FLYWHEEL_LANG、CARLOS_FLYWHEEL_TIMEZONE（既定 Asia/Shanghai）。
`,
  ru: `Carlos Flywheel — локальная оркестрация автообучения / авторазработки / авторелиза

Использование:
  carlos-flywheel <command> [options] [--project <id>] [--json] [--dry-run] [--lang en|zh|ja|ru]
  carlos-flywheel <command> --help | carlos-flywheel help <command>
  carlos-flywheel --version | --help

Язык:
  По умолчанию английский (en). Переключение: --lang en|zh|ja|ru, CARLOS_FLYWHEEL_LANG или поле language в конфигурации проекта.
  Документация: README.md (en), README.zh-CN.md, README.ja.md, README.ru.md; docs/cli.*; docs/i18n.md.

Личное ядро (workflow generic):
  init --repo <git-repo> [--id <id>] [--workflow generic|public-release] [--timezone <IANA>] [--dry-run]
  project list [--json] | project show <id> [--json]
  verify --project <id> | doctor --project <id> | overview --project <id> | status --project <id>

Обучение: learn / log-review / sentinel / triage / casebook / spec / review / research-safety
Разработка: task / journal / circuit / alert / repair-tasks / verify-alert / post-release / weekly-health / state-rollback / sandbox / worktree
Релиз (только workflow public-release): scan-pending-plans / release-jitter / score-pool / window-preflight / verify-release

Вывод и коды выхода:
  learn/task/journal и основные команды по умолчанию выводят для человека; --json выводит JSON в stdout (подсказки/ошибки в stderr).
  0 успех/пропуск/предпросмотр; 1 ошибка проверки/выполнения; 2 ошибка аргументов/конфигурации/workflow; 3 блокировка занята; 4 цель миграции существует.

Переменные: CARLOS_FLYWHEEL_HOME, CARLOS_FLYWHEEL_PROJECT, CARLOS_FLYWHEEL_LANG, CARLOS_FLYWHEEL_TIMEZONE (по умолчанию Asia/Shanghai).
`,
};
