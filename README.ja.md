# Carlos Flywheel

ローカルファーストの自動学習・自動開発・自動リリース・オーケストレーション。プロジェクトの検証とリリースの流れを再現可能かつ監査可能に保ちます。

**言語：** [English (default)](README.md) · [简体中文](README.zh-CN.md) · 日本語 · [Русский](README.ru.md) · [実行時の言語切替](docs/i18n.md)

- GitHub: <https://github.com/skyer-now/carlos-flywheel> · License: Apache-2.0
- 変更履歴: [CHANGELOG.md](CHANGELOG.md)

## 対象と境界

- **対象**：長期メンテナンスするコードベース、学習→タスク→検証→リリース→振り返りをローカルで監査可能にしたい個人・小チーム。
- **対象外**：クラウド型コーディングエージェント、SaaS ダッシュボード、テレメトリ配信、ツールが外部公開を独断で承認する使い方。
- 常駐スケジューラはありません（ホストの cron やタスクから CLI を実行）。外部公開・削除・課金・認証はプロジェクト方針とユーザー許可に従います。コアは Node.js `>=20`、任意の `scan-pending-plans` は Node.js `>=22.5`（`node:sqlite`）が必要です。

## 5 分クイックスタート

```bash
npm install -g carlos-flywheel
carlos-flywheel --version
carlos-flywheel --help
carlos-flywheel --lang ja --help   # en / zh / ja / ru、既定は en

carlos-flywheel init --repo <repo-path> --dry-run
carlos-flywheel init --repo <repo-path> --id demo
carlos-flywheel verify --project demo --json
carlos-flywheel doctor --project demo --json
carlos-flywheel overview --project demo

carlos-flywheel task add --project demo --title "受け入れテスト追加" --priority P1
carlos-flywheel task next --project demo --claim --by demo-run-1
carlos-flywheel task show --project demo <taskId>
carlos-flywheel learn add --project demo --type lesson --summary "再現してから修正し、負の対照を追加" --task-id <taskId>
carlos-flywheel journal start --project demo --lock summary --window 11:00
carlos-flywheel journal finish --project demo --run <runId> --result skipped
carlos-flywheel sentinel --project demo --dry-run
carlos-flywheel log-review --project demo --dry-run
carlos-flywheel weekly-health --project demo
```

## 主な機能

- **自動学習**：ログレビュー、リアルタイム監視、アラート証拠検証、障害トリアージ、学び/ケース、リリース後レビュー、週次ヘルス。
- **自動開発**：未実施計画スキャン、候補採点、仕様/タスクグラフ（task next / task show）、実行ログ/ロック、サーキットブレーカー/承認、sandbox/worktree、独立レビュー。
- **自動リリース（public-release）**：リリース窓/今日の計画、事前チェック、リリース後検証。
- **オプション統合**：外部ゲート/検証、ホストの自動ループ、GitHub Actions、npm。

## 設定・CLI 規約

- プロジェクト設定は `<CARLOS_FLYWHEEL_HOME>/projects/<id>.json`（`id/name/repo/workspace/workflow/timezone` が必須、`language` 既定 `en`、`logHome/logSources/sessionDb` は明示設定時のみ読取）。
- 環境変数：`CARLOS_FLYWHEEL_HOME`、`CARLOS_FLYWHEEL_PROJECT`、`CARLOS_FLYWHEEL_LANG`、`CARLOS_FLYWHEEL_TIMEZONE`。
- 終了コード：`0` 成功/スキップ/プレビュー、`1` チェック/実行失敗、`2` 引数/設定/非対応 workflow、`3` ロック使用中、`4` 移行先が存在。
- 詳細は [docs/cli.ja.md](docs/cli.ja.md) と [docs/i18n.md](docs/i18n.md)。sandbox は引数配列のみ（シェル構文なし）、worktree の既定は `<repo>/.worktrees/carlos-worktree-<name>`、`--path` はリポジトリ外も指定可能ですが依頼者責任です。
- 状態は `state.json` が唯一の正本で、ロック + rev/CAS + `schedulesLock` 検証を通します。ロールバックは `state-rollback`、破損ダイジェストは `--repair-schedules-lock` で修復します。

## ドキュメント・ライセンス

[docs/automation-loop.md](docs/automation-loop.md)、[docs/opencode-cli.md](docs/opencode-cli.md)、[docs/license-audit.md](docs/license-audit.md)、[CHANGELOG.md](CHANGELOG.md)。Apache-2.0（[LICENSE](LICENSE) / [NOTICE](NOTICE)）。
