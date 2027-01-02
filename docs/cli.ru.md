# Соглашения CLI и коды выхода

**Языки:** [English (по умолчанию)](cli.md) · [简体中文](cli.zh-CN.md) · [日本語](cli.ja.md) · Русский · [Руководство i18n](i18n.md)

- Язык: `--lang en|zh|ja|ru`, `CARLOS_FLYWHEEL_LANG` или `language` в конфигурации проекта; по умолчанию **английский (en)**; неверное значение — код выхода 2.
- Общие параметры: `--project <id>`, `--json` (stdout — машиночитаемый JSON, подсказки/ошибки — stderr), `--dry-run`.
- `journal start --lock node` принимает окна `0000/0200/0800/1400/2000/2200` (совместимость со старыми `0930/1100/1700`); блокировки `runs/.lock.node-<HHmm>`.
- Коды выхода: 0 успех/пропуск/предпросмотр; 1 ошибка проверки/выполнения; 2 аргументы/конфигурация/неподдерживаемый workflow/язык; 3 блокировка занята; 4 цель миграции существует.
- `overview` возвращает `ok:false` и код 1 при ошибках здоровья (предупреждения — 0).
- `task update --status done` требует непустой `--outcome` (OUTCOME_REQUIRED, exit 2, состояние не меняется).
- `task next` выбирает готовую задачу, `--claim --by` захватывает её атомарно; `task show <id>` показывает зависимости, блокеры и связанные знания. `task add` проверяет priority (P0-P3) и наличие зависимостей (INVALID_PRIORITY/DEP_NOT_FOUND, exit 2, JSONL не пишется); `learn add --task-id` проверяет задачу (TASK_NOT_FOUND, exit 2).
- `sandbox --cmd` — только массив аргументов (без shell, пайпов и перенаправлений; сложное оформляйте скриптом). `worktree` по умолчанию `<repo>/.worktrees/carlos-worktree-<name>`; `--path` может быть вне репозитория под ответственность вызывающего.
- `state.json` — единственный источник истины: блокировки + rev/CAS + `schedulesLock`. `state-rollback` проверяет структуру/схему и восстанавливает; повреждённый digest чинится `--repair-schedules-lock`.
- Конфигурация проекта: `language` по умолчанию `en`; `logHome/logSources/sessionDb` читаются только при явной настройке, иначе `skipped:true`.
- Полные детали: [docs/cli.md](cli.md) (English). Документы: README.ru.md, templates/generic-RUNBOOK.ru.md.
