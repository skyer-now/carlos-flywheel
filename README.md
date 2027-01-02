# Carlos Flywheel

Local-first orchestration for auto-learning, auto-development and auto-release: keep your project's verification and release loop repeatable and auditable. Works standalone or with an optional external gate/verification provider.

**Languages:** English (default) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Русский](README.ru.md) · [Change language at runtime](docs/i18n.md)

- GitHub: <https://github.com/skyer-now/carlos-flywheel>
- License: Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE))
- Changes: [CHANGELOG.md](CHANGELOG.md)

## Who it is for / boundaries

**Good for:** long-lived codebases, individuals/small teams that want a local, auditable loop from learning → tasks → verification → release → retrospective, and projects that want one CLI driven by host cron/tasks.

**Not for:** hosted cloud coding agents, SaaS dashboards, telemetry platforms, or letting a tool decide external publishing authorization for you.

**Boundaries:**

- No built-in daemon; trigger commands from a host (Cindy, OpenCode, Claude Code) or system cron / Task Scheduler / launchd.
- Publishing, pushing, deletion, billing and account actions always follow project policy and your authorization; the tool records and verifies, it never bypasses authorization.
- Runtime data defaults to `~/.carlos-flywheel` (`CARLOS_FLYWHEEL_HOME` overrides it), separate from source repos; back it up before upgrades/migrations.
- Core CLI requires Node.js `>=20`; optional `scan-pending-plans` session-DB support needs Node.js `>=22.5` (`node:sqlite`) and returns an actionable error if unavailable.

## Five-minute quickstart

```bash
npm install -g carlos-flywheel
carlos-flywheel --version        # default language: English
carlos-flywheel --help
carlos-flywheel --lang zh --help # runtime switch: en / zh / ja / ru
```

Without installing, use `node bin/carlos-flywheel.mjs` from the source directory. With a real Git repository:

```bash
# 1) Preview config, RUNBOOK/state/subdirectories and next step (no writes)
carlos-flywheel init --repo <repo-path> --dry-run

# 2) Initialize project config, workspace, state.json v2 and RUNBOOK
carlos-flywheel init --repo <repo-path> --id demo

# 3) Check project and health
carlos-flywheel project list
carlos-flywheel project show demo
carlos-flywheel verify --project demo --json
carlos-flywheel doctor --project demo --json
carlos-flywheel overview --project demo

# 4) One learning/task/run loop (no external integration needed)
carlos-flywheel learn add --project demo --type lesson --summary "Reproduce first, then fix with a negative control"
carlos-flywheel learn list --project demo --status open
carlos-flywheel task add --project demo --title "Add acceptance tests" --priority P1
carlos-flywheel task next --project demo --claim --by demo-run-1
carlos-flywheel task show --project demo <taskId>
carlos-flywheel learn add --project demo --type lesson --summary "Retrospective for this task" --task-id <taskId>
carlos-flywheel journal start --project demo --lock summary --window 11:00
# default human output first line is `runId: <id>` (copy it):
carlos-flywheel journal finish --project demo --run <runId> --result skipped

# 5) Read-only log/release checks (explicitly skipped when unconfigured)
carlos-flywheel sentinel --project demo --dry-run
carlos-flywheel log-review --project demo --dry-run
carlos-flywheel weekly-health --project demo
```

`verify` checks config, repository, state structure, RUNBOOK command contract and kernel scripts; `doctor` also checks JSONL, run locks, reports and `schedulesLock.digest`. `overview` shows tasks/learnings/runs/post-release plus run locks and alerts; it exits `1` when health checks have errors. `task next` selects a ready task by priority/dependencies (no ready task returns `no_ready_task`); `task show` shows dependencies, blockers and linked learnings.

## Features

- **Auto-learning:** log review, realtime sentinel, alert evidence verification, failure triage, learning/case library, post-release effect review, weekly health.
- **Auto-development:** pending-plan scan (explicit session DB), candidate scoring, specs/task graph with `task next`/`task show`, run journal/locks, circuit breaker/approvals, sandbox/worktree, independent review.
- **Auto-release (public-release workflow):** release windows/today plan, window preflight, post-release verification.
- **Optional integrations:** external gate/verification provider, host loops, GitHub Actions, npm.

## Configuration and explicit data sources

Project config lives at `<CARLOS_FLYWHEEL_HOME>/projects/<id>.json`:

- Required: `id`, `name`, `repo` (absolute Git repo path), `workspace` (absolute data workspace path), `workflow` (`generic` or `public-release`), `timezone` (IANA, default `Asia/Shanghai`).
- Optional: `language` (`en` default, `zh`, `ja`, `ru`), `logHome`, `logSources`, `sessionDb`, `buildDir`, `installDir`. Unconfigured sources produce explicit `skipped:true` with a reason; Flywheel does not implicitly read home-directory logs or session databases.

Environment: `CARLOS_FLYWHEEL_HOME`, `CARLOS_FLYWHEEL_PROJECT`, `CARLOS_FLYWHEEL_LANG`, `CARLOS_FLYWHEEL_TIMEZONE`. Use `init --timezone <IANA>` and `--lang <en|zh|ja|ru>`.

## CLI conventions

- `carlos-flywheel --version`, `--help`, `<command> --help`, `--lang en|zh|ja|ru` (also `CARLOS_FLYWHEEL_LANG` or project `language`).
- Common flags: `--project <id>`, `--json`, `--dry-run`.
- Exit codes: `0` success/skip/preview; `1` check or runtime failure; `2` usage/config/unsupported workflow; `3` lock held; `4` migration destination exists.
- Full conventions, output contract, journal node windows, i18n, timezone, locks and rollback are in [docs/cli.md](docs/cli.md).

## sandbox and worktree boundaries

- `sandbox --cmd`: runs in a temporary copy and skips symlinks; commands are parsed as an **argument array** (simple args and quotes; no shell). Pipes `|`, `&&`, `||`, redirects, globbing, variable expansion and `$()` are **not supported**. Wrap multi-step logic in a project script and run `carlos-flywheel sandbox --project demo --cmd "node scripts/check.mjs"`; if you need a shell pipeline, run it explicitly in the host shell outside sandbox protection. Sandbox does not replace gates/authorization; do not place credentials or external side effects in it.
- `worktree`: default path is `<repo>/.worktrees/carlos-worktree-<name>` inside the repository (add `.worktrees/` to `.gitignore`); explicit `--path <dir>` may point outside the repository, and cleanup/permissions/CI visibility are the caller's responsibility with risk of accidental deletion or out-of-tree access. `remove` failure returns non-zero with `WORKTREE_REMOVE_FAILED`.

## State, locks and rollback

- `state.json` is the single source of truth; writes go through `core/state-io.mjs` locks + rev/CAS + `schedulesLock` digest checks.
- Task graph, learnings, circuit breaker and approvals use unified TTL file locks with stale-lock reclamation and holder checks; concurrent updates do not lose data.
- `state-rollback check` validates schema/structure and reports lost/changed fields; `restore --apply` validates first, writes a snapshot, and rebuilds `schedulesLock`. A corrupt digest can be repaired explicitly with `--repair-schedules-lock`.
- The public-release adapter keeps only snapshot-fingerprint compatibility and delegates writes to the core state layer.

## Repository layout

- `bin/carlos-flywheel.mjs`: unified CLI entry.
- `core/`: shared kernel (state/locks, task graph, learnings, logs, evidence, release support, npm runner).
- `lib/cli/`: command table, help, i18n renderers, project config, verification/health/overview.
- `adapters/public-release/`: optional release workflow adapters.
- `scripts/migrate-to-flywheel.mjs`: legacy data directory migration (dry-run by default; `--apply` writes report and rolls back on failure).
- `templates/`, `examples/`: localized generic RUNBOOK templates and minimal examples.
- `docs/`: CLI conventions, automation loop, OpenCode usage, license notes, i18n guide; `CHANGELOG.md` records releases.

## Automation

Flywheel has no daemon; call the CLI from host scheduled tasks. Daily node templates and host integration are in [docs/automation-loop.md](docs/automation-loop.md); OpenCode examples in [docs/opencode-cli.md](docs/opencode-cli.md); language switching in [docs/i18n.md](docs/i18n.md).

## License

Apache-2.0; see [LICENSE](LICENSE) and [docs/license-audit.md](docs/license-audit.md).
