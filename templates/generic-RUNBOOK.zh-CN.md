# {{PROJECT_NAME}} 运行手册（generic 工作流）

> 由 `carlos-flywheel init` 生成；生成时间：{{CREATED_AT}}。
> 项目 ID：`{{PROJECT_ID}}` · 仓库：`{{REPO}}` · 工作区：`{{WORKSPACE}}` · 工作流：`{{WORKFLOW}}`

## 0. 约束与边界

- 本工作流不绑定特定发布平台；下方命令中的 `<build>` / `<test>` / `<release>` 需替换为项目真实命令。
- 所有状态写入由 `carlos-flywheel` 管理；不要手工编辑 `state.json`、`runs/` 锁文件或 JSONL 投影。
- 不可逆/外发动作（推送、发布、删除、账号/费用）遵循宿主授权边界；本模板不授予额外权限。
- 自动化节点运行期间不要切换入口或迁移工作区；所有变更先备份并记录回退方式。

## 1. 节点前固定自检

```bash
carlos-flywheel verify --project {{PROJECT_ID}}
carlos-flywheel doctor --project {{PROJECT_ID}}
carlos-flywheel overview --project {{PROJECT_ID}}
carlos-flywheel task list --project {{PROJECT_ID}}
carlos-flywheel learn list --project {{PROJECT_ID}} --status open
carlos-flywheel sentinel --project {{PROJECT_ID}} --dry-run
```

## 2. 每日建议节奏（由宿主调度触发，Flywheel 不常驻调度）

- **09:30 研究与准备**：运行上述自检；执行 `carlos-flywheel log-review --project {{PROJECT_ID}} --dry-run`；把值得做的方向记录为 `learn add` / `task add`；确认当日候选。
- **11:00 第一窗口**：`journal start --project {{PROJECT_ID}} --lock summary --window 11:00`（默认输出首行 `runId: <id>`）；执行项目真实构建/测试命令 `<build>` / `<test>`；更新任务 `task claim` / `task update`；收尾 `journal finish --project {{PROJECT_ID}} --run <runId> --result skipped`（无发布时按实际填 skipped/approved/failed）。
- **17:00 第二窗口**：同上，使用 `--window 17:00`；真实发布命令 `<release>` 需由项目明确配置并在宿主授权范围内执行。
- **22:00 收尾**：归档当日 `learn` / `task`；运行 `weekly-health --project {{PROJECT_ID}}`；写出次日候选；结束前确认没有遗留运行锁。

## 3. 常用命令

```bash
carlos-flywheel init --repo {{REPO}} --id {{PROJECT_ID}} --workflow {{WORKFLOW}}
carlos-flywheel project list
carlos-flywheel project show {{PROJECT_ID}}
carlos-flywheel verify --project {{PROJECT_ID}}
carlos-flywheel learn add --project {{PROJECT_ID}} --type lesson --summary "<真实复盘结论>"
carlos-flywheel task add --project {{PROJECT_ID}} --title "<可执行任务>" --priority P1
carlos-flywheel task claim --project {{PROJECT_ID}} --id <taskId> --by <runner>
carlos-flywheel task update --project {{PROJECT_ID}} --id <taskId> --status done --outcome "<真实验证结果>"
carlos-flywheel journal start --project {{PROJECT_ID}} --lock summary --window 11:00
carlos-flywheel journal finish --project {{PROJECT_ID}} --run <runId> --result skipped
carlos-flywheel weekly-health --project {{PROJECT_ID}}
carlos-flywheel sentinel --project {{PROJECT_ID}} --dry-run
```

## 4. 何时停止并升级

- 出现不可逆/外发/删除/费用/凭据授权事项：停止相关动作，记录原因与建议方案，等待用户确认。
- 同一问题连续两次用同一方法失败：停止重试，先根因诊断/独立复核，再决定修复或记录。
- 运行锁异常或交付证据不完整：写入报告并在下一次节点复核，不伪造验证结果。
