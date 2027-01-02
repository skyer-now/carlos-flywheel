# CLI conventions and exit codes

**Languages:** English (default) · [简体中文](cli.zh-CN.md) · [日本語](cli.ja.md) · [Русский](cli.ru.md) · [i18n guide](i18n.md)

## Global options

- `carlos-flywheel --help`: global command overview and exit codes.
- `carlos-flywheel --version`: print `carlos-flywheel <version>`.
- `carlos-flywheel <command> --help`: usage and copyable examples for every `FORWARD` command.
- `--lang en|zh|ja|ru` (or `CARLOS_FLYWHEEL_LANG`, or project config `language`): switch language; default is **English (`en`)**. Invalid language returns exit code `2`.
- `--project <id>`: target project; data home defaults to `~/.carlos-flywheel` (`CARLOS_FLYWHEEL_HOME` overrides).
- `--json`: machine-readable JSON on stdout; stable field/error-code names across languages (human hints/errors go to stderr).
- `--dry-run`: preview where supported without writing state/tasks/learnings/reports.

## Journal node windows

- `journal start --lock node` accepts current loop windows `0000`, `0200`, `0800`, `1400`, `2000`, `2200` and legacy `0930`, `1100`, `1700`; invalid windows exit `2` without creating a lock file.
- Node lock files are `runs/.lock.node-<HHmm>`; locks are per window and release/refresh verifies the holder (runId).

## Exit codes

| Code | Meaning |
|---|---|
| `0` | success, explicit skip (e.g. unconfigured log source/session DB), or `--dry-run` complete |
| `1` | check failure, health error, runtime failure, or failed auxiliary action (`ok:false` + error detail) |
| `2` | usage/config error, unknown command, invalid language, or workflow does not support the adapter command |
| `3` | run lock held (`LOCK_HELD`) |
| `4` | migration destination exists without `--force` (`DEST_EXISTS`) |

`overview` is a read-only board: exit `0` when healthy (warnings allowed), exit `1` when `doctor` finds errors. `doctor` exits `1` for errors and `0` with warnings only.

## Common examples

```bash
carlos-flywheel --version
carlos-flywheel --help
carlos-flywheel --lang ja --help
carlos-flywheel task --help
carlos-flywheel init --repo <repo-path> --id demo --dry-run
carlos-flywheel verify --project demo --json
carlos-flywheel doctor --project demo --json
carlos-flywheel overview --project demo
carlos-flywheel journal start --project demo --lock node --window 0800 --json
```

## Task context and learning links

- `task update --status done` requires a non-empty `--outcome`; otherwise returns `OUTCOME_REQUIRED` (exit `2`) and leaves the task unchanged.
- `task show <id>` (or `--id`): read-only view of the task, `ready`, `deps` (including missing/pending), `dependents`, `blockers`, and `linkedLearnings`; unknown id returns `ok:false`, `code:"NOT_FOUND"`, exit `1`; missing id returns exit `2`.
- `task next` with no ready task returns `ok:true`, `task:null`, `reason:"no_ready_task"`; it also returns `blockersCount`/`blockers` (up to 20 non-ready tasks with reasons such as `status:*`, `claimed:*`, `waiting_dep:*`, `missing_dep:*`).
- `task add` validates priority (`P0/P1/P2/P3`; invalid returns `INVALID_PRIORITY`) and dependency existence (`DEP_NOT_FOUND`); both exit `2` and refuse to write `task-graph.jsonl`.
- `learn add --task-id <taskId>` stores `taskId`, validates the task exists in `task-graph.jsonl` (`TASK_NOT_FOUND`, exit `2`, no `learnings.jsonl` write), and only affects dedupe keys for new records with taskId (`learn list --task-id` filters; historical records remain compatible).

## Explicit project config and data sources

Project config `<CARLOS_FLYWHEEL_HOME>/projects/<id>.json` supports:

- Required: `id`, `name`, `repo`, `workspace`, `workflow` (`generic` | `public-release`), `timezone` (IANA, default `Asia/Shanghai`).
- Optional: `language` (`en` default, `zh`, `ja`, `ru`), `logHome`, `logSources`, `sessionDb`, `buildDir`, `installDir`.
- Unconfigured log sources make `sentinel`/`log-review` return `skipped:true`, `reason:"log_source_not_configured"`; unconfigured session DB makes `scan-pending-plans` return `skipped:true`, `reason:"session_db_not_configured"`. Flywheel never implicitly reads home-directory logs/session DBs.

`scan-pending-plans` uses `node:sqlite` (optional adapter): core CLI supports Node.js `>=20`; this adapter requires Node.js `>=22.5` and returns an actionable `node_sqlite_unavailable` error otherwise.

## Language support

- Default language: English. Switch with `--lang en|zh|ja|ru`, `CARLOS_FLYWHEEL_LANG`, or project config `language`; `init --lang <lang>` stores it in project config/state.
- `--json` fields and error codes are language-independent; human-readable CLI/help/error text follows the selected language.
- Docs: README.md / README.zh-CN.md / README.ja.md / README.ru.md; docs/cli.* and docs/i18n.md; templates/generic-RUNBOOK.*. See `docs/i18n.md`.

## sandbox and worktree boundaries

- `sandbox --cmd`: runs in a temporary copy and skips symlinks; parsed as an argument array (simple args/quotes; no shell). Shell pipes `|`, `&&`, `||`, redirects `>`/`<`, globbing, variable expansion, `$()` are unsupported. Wrap multi-step logic in a project script and run `carlos-flywheel sandbox --project <id> --cmd "node scripts/check.mjs"`; use a host shell explicitly for pipelines (outside sandbox protection). Sandbox does not replace gates/authorization; do not include credentials or external side effects.
- `worktree`: default path `<repo>/.worktrees/carlos-worktree-<name>` inside the repository; add `.worktrees/` to `.gitignore` to avoid untracked status. Explicit `--path <dir>` may point outside the repo; cleanup/permissions/disk/CI visibility are the caller's responsibility with risk of accidental deletion or out-of-tree access. `remove` failure returns `ok:false`, `code:"WORKTREE_REMOVE_FAILED"`, exit non-zero.

## State, locks and rollback

- `state.json` is the single source of truth; all core writes use `core/state-io.mjs` inter-process locks + rev/CAS + `schedulesLock` digest validation.
- `task-graph`, `learnings`, `circuit-breaker` and approvals use unified TTL file locks; stale locks are reclaimed after holder verification; `refresh`/`release` verify the holder and do not remove a taken-over lock. Default file-lock wait is 20s to absorb Windows CI contention.
- `state-rollback check` validates backup schema/structure and reports `impact.lostFields/changedFields/addedFields`; `restore --apply` validates before snapshotting, rebuilds `schedulesLock` when schedules are present. A corrupt current `schedulesLock.digest` rejects normal restore (`SCHEDULES_LOCK_CORRUPT`); use `--repair-schedules-lock` explicitly after confirmation.
- `migrate-to-flywheel --apply --force` backs up destination, merges source workspace into destination (files only in destination remain), rolls back on failure and always writes a report.

## Timezone and dates

All date/time output follows project `timezone` (default `Asia/Shanghai`). Offset-less ISO timestamps are interpreted in project timezone; timestamps with offset or `Z` are absolute.
