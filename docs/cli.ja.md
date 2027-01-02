# CLI 規約と終了コード

**言語：** [English (既定)](cli.md) · [简体中文](cli.zh-CN.md) · 日本語 · [Русский](cli.ru.md) · [i18n ガイド](i18n.md)

- `--lang en|zh|ja|ru`、環境変数 `CARLOS_FLYWHEEL_LANG`、プロジェクト設定 `language` で切替。既定は **英語（en）**、不正値は終了コード 2。
- 共通：`--project <id>`、`--json`（stdout は機械可読 JSON、エラー/ヒントは stderr）、`--dry-run`。
- `journal start --lock node` の有効ウィンドウ：`0000/0200/0800/1400/2000/2200`（旧 `0930/1100/1700` も互換）。ロックは `runs/.lock.node-<HHmm>`。
- 終了コード：0 成功/スキップ/プレビュー、1 チェック/実行失敗、2 引数/設定/非対応 workflow/不正言語、3 ロック使用中、4 移行先が存在。
- `overview` はヘルスエラー時 `ok:false` で終了コード 1（警告のみなら 0）。
- `task update --status done` には非空 `--outcome` が必要（OUTCOME_REQUIRED、終了コード 2、状態変更なし）。
- `task next` は準備完了タスクを選び、`--claim --by` で原子的に確保。`task show <id>` は依存・ブロッカー・関連学びを表示。`task add` は priority（P0-P3）と依存の存在を検証（INVALID_PRIORITY/DEP_NOT_FOUND、exit 2、JSONL 非書込）。`learn add --task-id` はタスク存在を検証（TASK_NOT_FOUND、exit 2）。
- `sandbox --cmd` は引数配列のみ（シェル構文・パイプ・リダイレクト不可、複合手順はスクリプト化）。`worktree` 既定は `<repo>/.worktrees/carlos-worktree-<name>`、`--path` は外部も可だが呼び出し側責任。
- `state.json` が唯一の正本。ロック + rev/CAS + `schedulesLock`。`state-rollback` は検証後に復元、破損 digest は `--repair-schedules-lock` で修復。
- プロジェクト設定の `language` は既定 `en`。`logHome/logSources/sessionDb` は明示設定時のみ読み込み、未設定は `skipped:true`。
- 詳細は [docs/cli.md](cli.md)（English）を参照。ドキュメント：README.ja.md、templates/generic-RUNBOOK.ja.md。
