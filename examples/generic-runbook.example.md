# Demo 示例运行手册（generic 工作流 · 示例）

> 这是 `carlos-flywheel init` 生成 RUNBOOK 的示例；实际项目会用真实项目 ID、仓库和工作区替换下方占位符。

- 项目 ID：`demo`
- 仓库：`/path/to/demo-repo`
- 工作区：`~/.carlos-flywheel/workspaces/demo`
- 工作流：`generic`

## 节点前自检

```bash
carlos-flywheel verify --project demo
carlos-flywheel task list --project demo
carlos-flywheel learn list --project demo --status open
carlos-flywheel sentinel --project demo --dry-run
```

## 每日节点（由宿主调度）

```bash
# 09:30 准备
carlos-flywheel journal start --project demo --lock summary --window 09:30 --ttl-minutes 90
# 默认输出首行为 `runId: <id>`，直接用于下一步 finish
carlos-flywheel task list --project demo
# ... 研究并把真实候选入队 ...
carlos-flywheel journal finish --project demo --run <runId> --result skipped

# 11:00 / 17:00 开发验证（把 <build> / <test> 换成项目真实命令）
carlos-flywheel journal start --project demo --lock summary --window 11:00 --ttl-minutes 90
# 默认输出首行为 `runId: <id>`，直接用于下一步 finish
carlos-flywheel task add --project demo --title "真实可验证任务" --priority P1
# ... 在 demo-repo 运行 <build> 与 <test> ...
carlos-flywheel learn add --project demo --type lesson --summary "本次实测结论"
carlos-flywheel journal finish --project demo --run <runId> --result skipped

# 22:00 收尾
carlos-flywheel weekly-health --project demo
carlos-flywheel sentinel --project demo --dry-run
```

> Flywheel 不常驻调度；请用 Cindy / OpenCode / Claude Code 或系统定时器按 `docs/automation-loop.md` 每天触发 4 个节点。外发/发布动作只在项目明确授权范围内执行。
