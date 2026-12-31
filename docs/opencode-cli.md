# 在 OpenCode 中通过 CLI 使用 Carlos Flywheel

> 仓库：<https://github.com/skyer-now/carlos-flywheel> · npm 包名：`carlos-flywheel`。

V1 先提供 CLI 接口，不要求 MCP。

## 调用方式

在 OpenCode 的终端/命令工具中设置数据目录，然后调用入口脚本（或已安装的 `carlos-flywheel` 命令）：

```bash
export CARLOS_FLYWHEEL_HOME="$HOME/.carlos-flywheel"
node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs verify --project <project-id>
node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs sentinel --project <project-id> --dry-run
node <path-to-carlos-flywheel>/bin/carlos-flywheel.mjs journal start --project <project-id> --lock summary --window 22:00
```

PowerShell 使用 `$env:CARLOS_FLYWHEEL_HOME = "$HOME\\.carlos-flywheel"`。

## 注意事项

- 自动化节点运行期间不要切换入口或修改工作区状态；飞轮本身不启动常驻调度器，定时由宿主负责。
- 发布、删除、外发等不可逆动作遵守宿主授权边界；MCP 导出留待 V1 完成后按需增加。
