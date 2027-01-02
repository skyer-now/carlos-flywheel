# Carlos Flywheel

Локальная оркестрация автообучения, авторазработки и авторелиза: делает цикл проверки и релиза проекта повторяемым и аудируемым. Работает самостоятельно или с необязательным внешним провайдером проверок.

**Языки:** [English (по умолчанию)](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · Русский · [Переключение языка](docs/i18n.md)

- GitHub: <https://github.com/skyer-now/carlos-flywheel> · Лицензия: Apache-2.0
- Изменения: [CHANGELOG.md](CHANGELOG.md)

## Для кого и границы

- **Подходит:** долгоживущие проекты, команды/разработчики, которым нужен локальный аудируемый цикл обучение → задачи → проверка → релиз → ретроспектива.
- **Не подходит:** облачные coding-агенты, SaaS-панели, телеметрия, автоматическое принятие внешних публикаций за пользователя.
- Демона нет: команды запускает хост (cron/Task Scheduler). Публикация, удаление, оплата и аккаунты следуют политике проекта и вашему разрешению. Ядру нужен Node.js `>=20`; опциональный `scan-pending-plans` требует Node.js `>=22.5` (`node:sqlite`).

## Быстрый старт за 5 минут

```bash
npm install -g carlos-flywheel
carlos-flywheel --version
carlos-flywheel --help
carlos-flywheel --lang ru --help   # en / zh / ja / ru; по умолчанию en

carlos-flywheel init --repo <repo-path> --dry-run
carlos-flywheel init --repo <repo-path> --id demo
carlos-flywheel verify --project demo --json
carlos-flywheel doctor --project demo --json
carlos-flywheel overview --project demo

carlos-flywheel task add --project demo --title "Добавить приёмочные тесты" --priority P1
carlos-flywheel task next --project demo --claim --by demo-run-1
carlos-flywheel task show --project demo <taskId>
carlos-flywheel learn add --project demo --type lesson --summary "Сначала воспроизвести, затем исправить; добавить негативный контроль" --task-id <taskId>
carlos-flywheel journal start --project demo --lock summary --window 11:00
carlos-flywheel journal finish --project demo --run <runId> --result skipped
carlos-flywheel sentinel --project demo --dry-run
carlos-flywheel log-review --project demo --dry-run
carlos-flywheel weekly-health --project demo
```

## Возможности

- **Автообучение:** обзор логов, sentinel, проверка доказательств оповещений, триаж сбоев, знания/кейсы, пост-релизный обзор, недельный отчёт.
- **Авторазработка:** скан отложенных планов, оценка кандидатов, спецификации/граф задач (`task next`/`task show`), журнал/блокировки, предохранитель/одобрения, sandbox/worktree, независимая проверка.
- **Авторелиз (public-release):** релизные окна/план на день, предпроверка окна, проверка после релиза.
- **Интеграции:** внешние проверки, циклы хоста, GitHub Actions, npm.

## Конфигурация и CLI

- Конфигурация проекта: `<CARLOS_FLYWHEEL_HOME>/projects/<id>.json`; обязательны `id/name/repo/workspace/workflow/timezone`, язык по умолчанию `en` (`language`), `logHome/logSources/sessionDb` читаются только при явной настройке.
- Переменные: `CARLOS_FLYWHEEL_HOME`, `CARLOS_FLYWHEEL_PROJECT`, `CARLOS_FLYWHEEL_LANG`, `CARLOS_FLYWHEEL_TIMEZONE`.
- Коды выхода: `0` успех/пропуск/предпросмотр; `1` ошибка проверки/выполнения; `2` аргументы/конфигурация/неподдерживаемый workflow; `3` блокировка занята; `4` цель миграции существует.
- Подробности: [docs/cli.ru.md](docs/cli.ru.md), [docs/i18n.md](docs/i18n.md). `sandbox` — только массив аргументов (без shell); `worktree` по умолчанию `<repo>/.worktrees/carlos-worktree-<name>`, явный `--path` может быть вне репозитория (ответственность вызывающего).
- `state.json` — единственный источник истины: блокировки + rev/CAS + `schedulesLock`. Откат — `state-rollback`; повреждённый digest чинится `--repair-schedules-lock`.

## Документация и лицензия

[docs/automation-loop.md](docs/automation-loop.md), [docs/opencode-cli.md](docs/opencode-cli.md), [docs/license-audit.md](docs/license-audit.md), [CHANGELOG.md](CHANGELOG.md). Apache-2.0 ([LICENSE](LICENSE) / [NOTICE](NOTICE)).
