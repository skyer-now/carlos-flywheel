# {{PROJECT_NAME}} ランブック（generic workflow）

> `carlos-flywheel init` が生成；作成日時：{{CREATED_AT}}。
> プロジェクト ID：`{{PROJECT_ID}}` · リポジトリ：`{{REPO}}` · ワークスペース：`{{WORKSPACE}}` · Workflow：`{{WORKFLOW}}`

## 0. 範囲と境界

- プラットフォーム非依存です。`<build>` / `<test>` / `<release>` は実際のコマンドに置き換えてください。
- 状態は `carlos-flywheel` のみで更新します。`state.json`・`runs/` ロック・JSONL を手動編集しないでください。
- 外部への公開・削除・課金・アカウント操作はホストの許可に従います。このテンプレートは追加権限を与えません。
- 自動実行中にエントリやワークスペースを切り替えないでください。先にバックアップと戻し手順を記録してください。

## 1. 固定の事前点検

```bash
carlos-flywheel verify --project {{PROJECT_ID}}
carlos-flywheel doctor --project {{PROJECT_ID}}
carlos-flywheel overview --project {{PROJECT_ID}}
carlos-flywheel task list --project {{PROJECT_ID}}
carlos-flywheel learn list --project {{PROJECT_ID}} --status open
carlos-flywheel sentinel --project {{PROJECT_ID}} --dry-run
```

## 2. 1 日の流れ（ホストが起動、常駐デーモンなし）

- **00:00 調査・準備**：事前点検、`log-review --dry-run`、`learn add` / `task add`、候補確定。
- **08:00 / 14:00 / 20:00 リリース窓**：`journal start --lock summary --window <08:00|14:00|20:00>`（既定の先頭行 `runId: <id>`）、`<build>` / `<test>`、`task claim/update`、`journal finish --result skipped|approved|failed`。`<release>` は明示設定と許可がある場合のみ。
- **22:00 締め**：`weekly-health`、翌日候補、残存ロック確認。

## 3. よく使うコマンド

```bash
carlos-flywheel init --repo {{REPO}} --id {{PROJECT_ID}} --workflow {{WORKFLOW}}
carlos-flywheel project show {{PROJECT_ID}}
carlos-flywheel verify --project {{PROJECT_ID}}
carlos-flywheel task next --project {{PROJECT_ID}} --claim --by <runner>
carlos-flywheel journal start --project {{PROJECT_ID}} --lock summary --window 08:00
carlos-flywheel weekly-health --project {{PROJECT_ID}}
```

## 4. 停止とエスカレーション

- 不可逆・外部・削除・認証情報：停止して理由と提案を記録し、ユーザー確認を待つ。
- 同じ方法で 2 回失敗：再試行を止め、原因調査/独立レビュー後に修正または記録。
- ロック異常・証拠不足：レポートに書き次回確認。検証結果を捏造しない。
