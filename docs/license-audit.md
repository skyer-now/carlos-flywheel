# Carlos Flywheel 许可证审计

> 日期：2026-12-31；状态：已完成内部审计，维护者已确认按 Apache-2.0 通过。

## 范围

- 审计目录：`bin/`、`core/`、`adapters/`、`lib/`、`scripts/`、`test/`、`docs/`、`package.json`。
- 目标许可证：Apache-2.0（已由维护者选定）。

## 初步结论

1. 运行时只使用 Node.js 内置模块（`node:fs`、`node:path`、`node:child_process`、`node:crypto`、`node:sqlite` 等），`package.json` 无第三方运行依赖。
2. 未发现打包的第三方源码、二进制、字体、图片或其他带独立许可证的资产。
3. `core/` 与 `adapters/public-release/` 中的自动化逻辑来自本仓库维护者自己的脚本整理；没有证据显示包含外部第三方代码。仍需维护者确认：部分业务流程与 Carlos Flow / 私有自动化脚本存在设计借鉴关系，代码实现是否全部为独立重写。
4. Carlos Flow 的 MITNC-1.0 与 Apache-2.0 不自动兼容；本仓库不应复制 Carlos Flow 的源代码或资产。未来可选集成只通过公开 CLI/接口调用，不打包其实现。
5. 本仓库不含 Carlos Flow 的遥测服务或其他联网上传器；网络访问仅出现在项目显式配置的发布核验适配器（GitHub/npm），且没有默认遥测。

## 发布前还需做的事

- [x] 维护者确认代码来源与 Apache-2.0 适用范围（2026-12-31 已确认）；
- [x] 若未来引入第三方代码或依赖，补充 NOTICE 与依赖许可证清单（当前无第三方依赖/代码）；
- [x] 对外发布前进行隐私过滤（本机路径、凭据、内部 URL）与最终法务/维护者确认（维护者已确认 Apache-2.0；发布前由 `scripts/check-public-release.mjs` 再次校验）。

## 本地自动扫描证据（2026-12-31 复核）

- 运行时导入扫描：`bin/`、`core/`、`lib/`、`scripts/`、`adapters/` 中无第三方包导入，全部为 `node:` 内置模块或相对路径模块。
- 依赖声明：`package.json` 无 `dependencies` / `devDependencies` / `optionalDependencies`。
- 源码版权头扫描：未发现第三方 Copyright / SPDX / MIT / Apache 头；`LICENSE`、`NOTICE` 为本仓库新增。
- 运行时网络调用扫描：仅 `adapters/public-release/verify-release.mjs` 在显式发布核验路径访问 GitHub Actions API；无遥测上传器。
- 打包扫描：`npm run pack:check` 通过；`npm pack` + 临时目录 `npm install` 后入口 `--help` 可运行。
- 维护者确认（2026-12-31）：本仓库代码来源/著作权归属按 Apache-2.0 发布，与 Carlos Flow / MITNC-1.0 保持隔离；本项目不打包 Carlos Flow 实现。
