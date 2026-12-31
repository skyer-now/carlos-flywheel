# 同名命令合并记录（去重完成）

`core/` 与 `adapters/public-release/` 原有 4 组同名命令，现全部收敛为单一实现：证据核验在 `core/verify-alert-evidence.mjs`，其余三条命令以public-release行为为基准迁移到 `core/`，`bin/carlos-flywheel.mjs` 统一路由到 `core/`；适配器目录只保留共享辅助模块（`_lib.mjs`、`_evidence.mjs`）与其他工作流脚本。

| 命令 | 共享/收敛部分 | 保留的差异 | 行为验证 |
|---|---|---|---|
| `verify-alert-evidence` / `_evidence.mjs` | public-release `_evidence.mjs` 改为 `core/verify-alert-evidence.mjs` 的薄适配层，证据核验只有一份实现 | public-release CLI 输出字段保持兼容 | `test/learning.test.mjs` 覆盖 `REPEATED_FRICTION` 确认 |
| `daily-log-review` | public-release实现移入 `core/daily-log-review.mjs` 作为唯一实现；`adapters/public-release/daily-log-review.mjs` 已删除 | 保持public-release输出与 `state.daily[].logReview` 字段兼容；统一使用 `core/log-noise.mjs` 过滤测试噪声 | `test/learning.test.mjs` + 行为对照测试 |
| `realtime-log-sentinel` | public-release实现移入 `core/realtime-log-sentinel.mjs` 作为唯一实现；`adapters/public-release/realtime-log-sentinel.mjs` 已删除 | 保持public-release游标格式与告警入队字段；统一使用 `core/log-noise.mjs` 与状态锁/CAS | 行为对照测试 + `window-preflight --self-test` |
| `generate-repair-tasks` | public-release实现移入 `core/generate-repair-tasks.mjs` 作为唯一实现；`adapters/public-release/generate-repair-tasks.mjs` 已删除；证据核验复用 `core/verify-alert-evidence.mjs` | 保留 triage 自动审批、行为输出与任务模板；triage 状态写入走统一锁/CAS | `--triage-self-test`、`test/state-safety.test.mjs` + 行为对照测试 |

**结论**：四组同名命令均已收敛为单一实现；删除了 3 个重复适配器入口，并补充行为对照测试验证public-release既有输出、状态与文件写入行为保持一致。
