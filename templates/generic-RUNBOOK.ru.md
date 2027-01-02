# {{PROJECT_NAME}} — RUNBOOK (workflow generic)

> Создано `carlos-flywheel init`; время: {{CREATED_AT}}.
> ID проекта: `{{PROJECT_ID}}` · Репозиторий: `{{REPO}}` · Рабочая область: `{{WORKSPACE}}` · Workflow: `{{WORKFLOW}}`

## 0. Область и границы

- Workflow не привязан к платформе; замените `<build>` / `<test>` / `<release>` реальными командами.
- Состояние изменяйте только через `carlos-flywheel`; не редактируйте `state.json`, блокировки `runs/` и JSONL вручную.
- Необратимые/внешние действия (push, публикация, удаление, аккаунты/оплата) требуют разрешения хоста; шаблон не даёт дополнительных прав.
- Не меняйте точку входа и рабочую область во время автоматического запуска; сначала сделайте резервную копию и план отката.

## 1. Обязательная предпроверка

```bash
carlos-flywheel verify --project {{PROJECT_ID}}
carlos-flywheel doctor --project {{PROJECT_ID}}
carlos-flywheel overview --project {{PROJECT_ID}}
carlos-flywheel task list --project {{PROJECT_ID}}
carlos-flywheel learn list --project {{PROJECT_ID}} --status open
carlos-flywheel sentinel --project {{PROJECT_ID}} --dry-run
```

## 2. Ежедневный цикл (запускает хост; демона нет)

- **00:00 исследование и подготовка**: предпроверка, `log-review --dry-run`, `learn add` / `task add`, выбор кандидатов.
- **08:00 / 14:00 / 20:00 релизные окна**: `journal start --lock summary --window <08:00|14:00|20:00>` (первая строка `runId: <id>`), реальные `<build>` / `<test>`, `task claim/update`, `journal finish --result skipped|approved|failed`; `<release>` только при явной настройке и разрешении.
- **22:00 итог**: `weekly-health`, кандидаты на следующий день, проверка оставшихся блокировок.

## 3. Частые команды

```bash
carlos-flywheel init --repo {{REPO}} --id {{PROJECT_ID}} --workflow {{WORKFLOW}}
carlos-flywheel project show {{PROJECT_ID}}
carlos-flywheel verify --project {{PROJECT_ID}}
carlos-flywheel task next --project {{PROJECT_ID}} --claim --by <runner>
carlos-flywheel journal start --project {{PROJECT_ID}} --lock summary --window 08:00
carlos-flywheel weekly-health --project {{PROJECT_ID}}
```

## 4. Остановка и эскалация

- Необратимые/внешние/удаление/секреты: остановите действие, запишите причину и предложение, ждите подтверждения пользователя.
- Два одинаковых сбоя подряд: остановите повторы, найдите причину/проведите независимую проверку, затем исправьте или запишите.
- Аномалия блокировки или неполные доказательства: отчёт и проверка на следующем узле; не выдумывайте результаты проверок.
