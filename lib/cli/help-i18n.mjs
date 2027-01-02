// 多语言命令帮助摘要与边界说明（完整用法/示例语法保持命令本身可复制）。
export const SUMMARY_I18N = {
  en: {
    learn: 'Manage learnings (add/list/search/render/mark/prune)', task: 'Manage task graph (sync/add/list/next/show/claim/update/render)',
    journal: 'Record node runs, steps, submissions and manage run locks', circuit: 'Circuit breaker and approval queue',
    alert: 'Alert queue (raise/list/ack)', casebook: 'Case library (list/show/verify/reject/archive/recommend/add)',
    triage: 'Failure triage and next-step guidance', spec: 'Version specifications (create/check/list)',
    review: 'Independent review records and precheck', 'log-review': 'Daily log review (skipped if log source unconfigured)',
    sentinel: 'Realtime log sentinel (P0/P1 alerts; skipped if log source unconfigured)', 'repair-tasks': 'Generate actionable repair tasks from alerts/failures',
    'verify-alert': 'Read-only verification of alert evidence', 'scan-pending-plans': 'Scan explicitly configured session DB for pending plans (skipped if unconfigured)',
    'release-jitter': 'Generate/reuse randomized release window target time (public-release)', 'score-pool': 'Candidate pool scoring (public-release)',
    'window-preflight': 'Release window preflight checks (public-release)', 'verify-release': 'Verify tag/main/npm/CI after release (public-release)',
    'post-release': 'Post-release effect review', 'weekly-health': 'Weekly health report (tasks/learnings/runs/post-release)',
    'state-rollback': 'Check or restore state.json backup (schema checks, lost fields, schedulesLock rebuild)', sandbox: 'Run a command in a temporary copy (argument array, no shell)',
    'research-safety': 'Sanitize research material', worktree: 'Git worktree isolation (create/remove/list)',
  },
  ja: {
    learn: '学びを管理（add/list/search/render/mark/prune）', task: 'タスクグラフを管理（sync/add/list/next/show/claim/update/render）',
    journal: 'ノード実行・手順・提出を記録し実行ロックを管理', circuit: 'サーキットブレーカーと承認キュー',
    alert: 'アラートキュー（raise/list/ack）', casebook: 'ケースライブラリ', triage: '障害トリアージと次の一手',
    spec: 'バージョン仕様（create/check/list）', review: '独立レビュー記録と事前確認',
    'log-review': '日次ログレビュー（未設定なら skipped）', sentinel: 'リアルタイムログ監視（未設定なら skipped）',
    'repair-tasks': 'アラート/失敗から修復タスクを生成', 'verify-alert': 'アラート証拠の読み取り専用検証',
    'scan-pending-plans': '明示設定のセッション DB から未実施計画を走査', 'release-jitter': 'リリース窓のランダム目標時刻を生成/再利用',
    'score-pool': '候補プール採点（public-release）', 'window-preflight': 'リリース窓の事前チェック（public-release）',
    'verify-release': 'リリース後の tag/main/npm/CI 検証', 'post-release': 'リリース後効果レビュー',
    'weekly-health': '週次ヘルスレポート', 'state-rollback': 'state.json バックアップの検査・復元',
    sandbox: '一時コピーでコマンド実行（引数配列、シェルなし）', 'research-safety': '研究資料のサニタイズ', worktree: 'Git worktree による分離（create/remove/list）',
  },
  ru: {
    learn: 'Управление знаниями (add/list/search/render/mark/prune)', task: 'Управление графом задач (sync/add/list/next/show/claim/update/render)',
    journal: 'Запись запусков, шагов, отправок и управление блокировками', circuit: 'Предохранитель и очередь одобрений',
    alert: 'Очередь оповещений (raise/list/ack)', casebook: 'Библиотека кейсов', triage: 'Сортировка сбоев и рекомендации',
    spec: 'Спецификации версий (create/check/list)', review: 'Независимая проверка и предпроверка',
    'log-review': 'Ежедневный обзор логов (иначе skipped)', sentinel: 'Мониторинг логов в реальном времени (иначе skipped)',
    'repair-tasks': 'Создание задач исправления из оповещений/сбоев', 'verify-alert': 'Проверка доказательств оповещений (только чтение)',
    'scan-pending-plans': 'Сканирование явно заданной БД сессий на отложенные планы', 'release-jitter': 'Генерация/переиспользование случайного времени релизного окна',
    'score-pool': 'Оценка пула кандидатов (public-release)', 'window-preflight': 'Предпроверка релизного окна (public-release)',
    'verify-release': 'Проверка tag/main/npm/CI после релиза', 'post-release': 'Обзор эффекта после релиза',
    'weekly-health': 'Недельный отчёт о здоровье', 'state-rollback': 'Проверка/восстановление резервной копии state.json',
    sandbox: 'Запуск команды во временной копии (без shell)', 'research-safety': 'Очистка исследовательских материалов', worktree: 'Изоляция Git worktree (create/remove/list)',
  },
};

export const NOTES_I18N = {
  en: {
    task: [
      'task next selects a queued, unclaimed task whose dependencies are all done by priority (P0 > P1 > P2 > others) and creation time; --claim --by claims atomically under the file lock.',
      'No ready task returns ok:true, task:null, reason:"no_ready_task" (exit 0); blockers/blockersCount list reasons (status/claimed/waiting_dep/missing_dep); --claim requires --by.',
      'task show <id> shows deps, dependents, blockers and linked learnings; unknown id returns NOT_FOUND (exit 1). task update accepts queued|in_progress|blocked|done|cancelled.',
      'task add validates priority (P0-P3) and dependency existence: invalid priority returns INVALID_PRIORITY, missing deps return DEP_NOT_FOUND (exit 2, no JSONL write).',
      'task update --status done requires a non-empty --outcome (OUTCOME_REQUIRED, exit 2, state unchanged).',
    ],
    learn: [
      '--task-id links a learning to a task (stored as taskId); learn list --task-id filters, and task show collects linked learnings.',
      'taskId only affects dedupe keys for new records with taskId; historical records and dedupe results remain compatible.',
      'learn add --task-id validates the task exists in task-graph.jsonl; missing task returns TASK_NOT_FOUND (exit 2, no learnings write).',
    ],
    sandbox: [
      'Runs as an argument array (simple arguments and single/double quotes supported; node resolves to the current Node executable).',
      'No shell syntax: pipes |, &&, ||, redirects, globbing, variable expansion, $() are not supported. Wrap multi-step logic in a project script and run "node scripts/check.mjs".',
      'Runs in a temporary copy and skips symlinks; does not replace gates/authorization; do not put credentials or external side effects in sandbox commands.',
    ],
    worktree: [
      'Default path: <repo>/.worktrees/carlos-worktree-<name> (inside the repository); name allows letters, digits, dot, underscore, hyphen.',
      'Explicit --path <dir> may point outside the repository; cleanup, permissions, disk usage and CI visibility are caller responsibilities, with risk of accidental deletion or out-of-tree access. Prefer the default.',
      'Default .worktrees/ may appear untracked; add it to .gitignore. remove failure returns ok:false, code WORKTREE_REMOVE_FAILED and exit 1.',
    ],
  },
  ja: {
    task: ['task next は依存が完了した未割り当ての queued タスクを優先度と作成時刻で選びます。--claim --by でファイルロック内で原子的に割り当てます。', '実行可能なタスクがない場合は ok:true, task:null, reason:"no_ready_task"（終了コード 0）。blockers に理由（status/claimed/waiting_dep/missing_dep）を返します。', 'task show <id> は依存・被依存・ブロッカー・関連学びを表示します。task add は priority P0-P3 と依存の存在を検証し、不正は INVALID_PRIORITY/DEP_NOT_FOUND（終了コード 2、JSONL 非書込）。task update は queued|in_progress|blocked|done|cancelled のみ受け付け、done には非空 --outcome が必要（OUTCOME_REQUIRED exit 2）。'],
    learn: ['--task-id は学びをタスクに関連付けます（taskId）。learn list --task-id で絞り込み、task show で関連学びを表示します。', 'learn add --task-id は task-graph.jsonl の存在を検証し、無い場合は TASK_NOT_FOUND（終了コード 2、learnings 非書込）。'],
    sandbox: ['引数配列で実行し、シンプルな引数と引用符に対応します。シェルは経由しません。', 'パイプ、&&、リダイレクト、ワイルドカード、変数展開、$() は未対応です。複合手順はプロジェクト内スクリプトにまとめて実行してください。', '一時コピーで実行しシンボリックリンクをスキップします。認証や外部副作用を入れないでください。'],
    worktree: ['既定パスは <repo>/.worktrees/carlos-worktree-<name>（リポジトリ内）。', '明示 --path はリポジトリ外も指定できますが、削除・権限・CI 可視性は呼び出し側の責任です。既定パスを推奨します。', 'remove 失敗時は ok:false、WORKTREE_REMOVE_FAILED、終了コード 1 を返します。'],
  },
  ru: {
    task: ['task next выбирает queued-задачу без исполнителя, все зависимости которой выполнены, по приоритету и времени создания; --claim --by атомарно захватывает её под файловой блокировкой.', 'Если готовых задач нет: ok:true, task:null, reason:"no_ready_task" (exit 0); blockers/blockersCount показывают причины (status/claimed/waiting_dep/missing_dep); --claim требует --by.', 'task show <id> показывает зависимости, зависимых, блокеры и связанные знания; неизвестный id даёт NOT_FOUND (exit 1). task add проверяет priority (P0-P3) и наличие зависимостей: INVALID_PRIORITY/DEP_NOT_FOUND (exit 2, JSONL не пишется). task update принимает queued|in_progress|blocked|done|cancelled; для done нужен непустой --outcome (OUTCOME_REQUIRED, exit 2).'],
    learn: ['--task-id связывает знание с задачей (поле taskId); learn list --task-id фильтрует, task show собирает связанные знания.', 'taskId влияет только на ключ дедупликации новых записей с taskId; старые записи и результаты дедупликации совместимы.', 'learn add --task-id проверяет наличие задачи в task-graph.jsonl; иначе TASK_NOT_FOUND (exit 2, learnings не пишется).'],
    sandbox: ['Запуск через массив аргументов (простые аргументы и кавычки поддерживаются; node заменяется текущим Node).', 'Без shell: |, &&, ||, перенаправления, маски, подстановки переменных и $() не поддерживаются. Сложные шаги оформите скриптом проекта и запустите "node scripts/check.mjs".', 'Работает во временной копии и пропускает symlink; не заменяет гейты/авторизацию; не помещайте секреты и внешние побочные эффекты.'],
    worktree: ['Путь по умолчанию: <repo>/.worktrees/carlos-worktree-<name> (внутри репозитория); имя: буквы, цифры, точка, подчёркивание, дефис.', 'Явный --path <dir> может указывать вне репозитория; очистка, права, диск и видимость в CI — ответственность вызывающего, есть риск удаления/выхода за пределы. Предпочитайте путь по умолчанию.', 'Каталог .worktrees/ может быть неотслеживаемым; добавьте его в .gitignore. Ошибка remove: ok:false, code WORKTREE_REMOVE_FAILED, exit 1.'],
  },
};

export const SPECIAL_HELP_I18N = {
  en: {
    init: { summary: 'Initialize project config, workspace, state.json and RUNBOOK', usage: 'init --repo <git-repo> [--id <id>] [--workspace <dir>] [--workflow generic|public-release] [--timezone Asia/Shanghai] [--dry-run] [--json] [--lang en|zh|ja|ru]', example: 'carlos-flywheel init --repo <repo-path> --id demo --dry-run' },
    project: { summary: 'View project configuration (project list / project show <id>)', usage: 'project list [--json] | project show <id> [--json]', example: 'carlos-flywheel project list --json' },
    verify: { summary: 'Read-only checks for config, repo, state, RUNBOOK contract and kernel scripts', usage: 'verify --project <id> [--json]', example: 'carlos-flywheel verify --project demo --json' },
    status: { summary: 'Show project status, task/learning/run counts and latest report', usage: 'status --project <id> [--json]', example: 'carlos-flywheel status --project demo' },
    doctor: { summary: 'Read-only health checks (state, JSONL, locks, RUNBOOK, reports, schedulesLock)', usage: 'doctor --project <id> [--json]', example: 'carlos-flywheel doctor --project demo --json' },
    overview: { summary: 'One-screen status board; exit 1 when health checks have errors', usage: 'overview --project <id> [--json]', example: 'carlos-flywheel overview --project demo' },
  },
  zh: {
    init: { summary: '初始化项目配置、工作区、state.json 与 RUNBOOK', usage: 'init --repo <git仓库> [--id <项目id>] [--workspace <目录>] [--workflow generic|public-release] [--timezone Asia/Shanghai] [--dry-run] [--json]', example: 'carlos-flywheel init --repo <repo-path> --id demo --dry-run' },
    project: { summary: '查看项目配置（project list / project show <id>）', usage: 'project list [--json] | project show <id> [--json]', example: 'carlos-flywheel project list --json' },
    verify: { summary: '只读校验项目配置、仓库、状态、RUNBOOK 契约与内核脚本', usage: 'verify --project <id> [--json]', example: 'carlos-flywheel verify --project demo --json' },
    status: { summary: '查看项目状态、任务/经验/运行计数与最近报告', usage: 'status --project <id> [--json]', example: 'carlos-flywheel status --project demo' },
    doctor: { summary: '只读健康检查（状态、JSONL、锁、RUNBOOK、报告与 schedulesLock）', usage: 'doctor --project <id> [--json]', example: 'carlos-flywheel doctor --project demo --json' },
    overview: { summary: '一屏状态看板；健康检查有错误时退出码 1', usage: 'overview --project <id> [--json]', example: 'carlos-flywheel overview --project demo' },
  },
  ja: {
    init: { summary: 'プロジェクト設定・ワークスペース・state.json・RUNBOOK を初期化', usage: 'init --repo <git-repo> [--id <id>] [--workspace <dir>] [--workflow generic|public-release] [--timezone Asia/Shanghai] [--dry-run] [--json] [--lang en|zh|ja|ru]', example: 'carlos-flywheel init --repo <repo-path> --id demo --dry-run' },
    project: { summary: 'プロジェクト設定を表示（project list / project show <id>）', usage: 'project list [--json] | project show <id> [--json]', example: 'carlos-flywheel project list --json' },
    verify: { summary: '設定・リポジトリ・状態・RUNBOOK 契約・カーネルを読み取り専用検証', usage: 'verify --project <id> [--json]', example: 'carlos-flywheel verify --project demo --json' },
    status: { summary: '状態・タスク/学び/実行数・最新レポートを表示', usage: 'status --project <id> [--json]', example: 'carlos-flywheel status --project demo' },
    doctor: { summary: '読み取り専用ヘルスチェック（状態・JSONL・ロック・RUNBOOK・レポート・schedulesLock）', usage: 'doctor --project <id> [--json]', example: 'carlos-flywheel doctor --project demo --json' },
    overview: { summary: 'ワン画面の状態ボード。ヘルスエラー時は終了コード 1', usage: 'overview --project <id> [--json]', example: 'carlos-flywheel overview --project demo' },
  },
  ru: {
    init: { summary: 'Инициализация конфигурации проекта, рабочей области, state.json и RUNBOOK', usage: 'init --repo <git-repo> [--id <id>] [--workspace <dir>] [--workflow generic|public-release] [--timezone Asia/Shanghai] [--dry-run] [--json] [--lang en|zh|ja|ru]', example: 'carlos-flywheel init --repo <repo-path> --id demo --dry-run' },
    project: { summary: 'Просмотр конфигурации проекта (project list / project show <id>)', usage: 'project list [--json] | project show <id> [--json]', example: 'carlos-flywheel project list --json' },
    verify: { summary: 'Проверка конфигурации, репозитория, состояния, контракта RUNBOOK и ядра', usage: 'verify --project <id> [--json]', example: 'carlos-flywheel verify --project demo --json' },
    status: { summary: 'Статус проекта, счётчики задач/знаний/запусков и последний отчёт', usage: 'status --project <id> [--json]', example: 'carlos-flywheel status --project demo' },
    doctor: { summary: 'Проверка здоровья (состояние, JSONL, блокировки, RUNBOOK, отчёты, schedulesLock)', usage: 'doctor --project <id> [--json]', example: 'carlos-flywheel doctor --project demo --json' },
    overview: { summary: 'Обзор состояния на одном экране; код 1 при ошибках проверки', usage: 'overview --project <id> [--json]', example: 'carlos-flywheel overview --project demo' },
  },
};
