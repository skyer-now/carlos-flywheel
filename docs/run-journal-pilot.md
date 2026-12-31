# run-journal + 节点锁 3 晚试点（2026-12-31、2027-01-01、2027-01-02 22:00）

目标：在真实 22:00 收尾节点上连续 3 晚记录 `run-journal` 与 `.lock.summary` 锁行为，先影子记录、不阻断发布/收尾；3 晚后再由维护者决定升级为警告或强制。

## 每晚饭前/节点内动作

```bash
# 1) 尝试获取 22:00 收尾节点锁并创建运行记录（TTL 90 分钟）
node node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs journal start --project <project-id> --lock summary --window 22:00 --ttl-minutes 90

# 2) 若成功拿到 runId，在后续关键步骤上报步骤（可选）
node node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs journal step --project <project-id> --run <runId> --name plan-scan --status ok
node node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs journal step --project <project-id> --run <runId> --name sentinel --status ok
node node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs journal step --project <project-id> --run <runId> --name report --status ok

# 3) 收尾释放锁并写入结果（无论成功/失败都尽量 finish；结果用 skipped 表示不发版的收尾节点）
node node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs journal finish --project <project-id> --run <runId> --result skipped --report reports/YYYY-MM-DD-2200-report.md
```

## 过期锁清理

`carlos-flywheel journal recover --project <project-id>` 默认只列出过期锁；确认后加 `--apply` 仅释放已过期锁并写入 `runs.jsonl` 审计事件，不删除活跃锁。

## 影子规则（试点期不阻断）

- `journal start` 若返回 `LOCK_HELD`：在 22:00 报告记录“锁被占用 + holder”，**继续**完成原有收尾流程，不把该错误当作停止条件。
- `journal` 命令其他失败：记录命令/退出码/输出摘要，继续原流程；不修改 state 中节点业务字段。
- 锁文件位置：`~/.carlos-flywheel/workspaces/<project-id>/runs/.lock.summary`；运行记录：`runs/YYYY-MM-DD/<runId>.json` 与 `runs.jsonl`。
- 若节点异常未 finish：下次 22:00 由 TTL（90 分钟）回收陈旧锁；不要手工删除未过期锁。

## 3 晚复盘字段

每晚在 `research/2026-12-31-run-journal-pilot.md` 追加一行：日期、runId、start 退出码、是否 LOCK_HELD、finish 结果、耗时、是否影响原流程、证据路径。3 晚后由维护者决定：

- 保持影子记录；
- 升级为警告（锁异常写入告警但不阻断）；
- 升级为强制（拿不到锁禁止开始节点）。

## 回退

从运行手册 22:00 固定步骤中移除试点条目，保留已有 `runs.jsonl`/`runs/` 记录；无需改 4 条调度 cron。若需清理未释放锁，先确认进程已结束或用 `journal unlock --run <runId> --force --reason ...`。
