# 5 分钟上手示例

以下命令均使用安装后的 `carlos-flywheel` CLI（发布前在源码目录可用 `node bin/carlos-flywheel.mjs` 代替；Windows PowerShell 设置 `$env:CARLOS_FLYWHEEL_HOME = "$HOME\\.carlos-flywheel"`）。

## 1. 初始化一个现有 Git 仓库

```bash
# 先用 git init 或 git clone 准备一个真实仓库
carlos-flywheel init --repo <repo-path>
# 等价于：--id <仓库目录名slug> --workspace ~/.carlos-flywheel/workspaces/<id> --workflow generic --dry-run 可先预览
```

`init` 会生成项目配置、工作区、最小 `state.json` v2 与 `RUNBOOK.md`；已存在项目/工作区会拒绝覆盖。

## 2. 查看与验证项目

```bash
carlos-flywheel project list
carlos-flywheel project show <project-id>
carlos-flywheel verify --project <project-id>
carlos-flywheel doctor --project <project-id>
carlos-flywheel overview --project <project-id>
```

## 3. 学习、任务与运行记录

```bash
carlos-flywheel learn add --project <project-id> --type lesson --summary "先复现再修复，补负对照"
carlos-flywheel learn list --project <project-id> --status open

carlos-flywheel task add --project <project-id> --title "验证基础流程" --priority P1
carlos-flywheel task list --project <project-id>

carlos-flywheel journal start --project <project-id> --lock summary --window 11:00
# 记下输出中的 runId
carlos-flywheel journal finish --project <project-id> --run <runId> --result skipped
# 如怀疑上次异常退出留下过期锁，可先 dry-run 再 --apply：
carlos-flywheel journal recover --project <project-id>
```

## 4. 周报与哨兵

```bash
carlos-flywheel weekly-health --project <project-id>
carlos-flywheel sentinel --project <project-id> --dry-run
```

## 5. 下一步

- 查看 `docs/automation-loop.md` 了解 Cindy / OpenCode / Claude Code 每日 4 节点接入模板。
- 查看 `templates/generic-RUNBOOK.md` 与 `examples/generic-runbook.example.md` 了解通用工作流 RUNBOOK。
