# Z.Env 迭代计划

> 迭代单一事实源，只维护当前能力、未完成边界与下一步。状态标记：✅ 已完成 · 🚧 进行中 · ⬜ 待办。
> 实现、自动验证、实机验证与发布分别记录；测试数量不作为渠道或平台完成证明。
> 文档导航见 [docs/README.md](./docs/README.md)，历史状态见 [2026-11-06 快照](./docs/archive/plan-status-2026-11-06.md)，
> P0–P8 条目 17 / 24 / 37 等仍指 [原开发志](./docs/archive/devlog-P0-P8.md)。

## 当前状态（2026-11-07）

- 本切片主线基线 `c6214837b1ec3920349ca4316feb0bb76d99d410`：第 48–50 项、[Python 补偿安全 PR #11](https://github.com/3yearsZhuang/Z.Env/pull/11)、[Recipe 契约 PR #12](https://github.com/3yearsZhuang/Z.Env/pull/12) 和 [父作用域 PR #13](https://github.com/3yearsZhuang/Z.Env/pull/13) 已合并，[基线主线 CI](https://github.com/3yearsZhuang/Z.Env/actions/runs/42278461417) 全部通过。
  [第 50 项主线 CI](https://github.com/3yearsZhuang/Z.Env/actions/runs/42255298931) 全部通过；[PR #10](https://github.com/3yearsZhuang/Z.Env/pull/10) 的本地前端 44 文件 / 370 项、18 项浏览器模拟交互和 12 组布局检查通过。真实 WebView 交互仍未完成；确认桌面解锁并重建捕获会话后，macOS ScreenCaptureKit 仍返回内部错误 `-3811`。
- 第 51 项的 [契约模型](./docs/recipe-contract-foundation-2026-11-07.md) 与 [父作用域](./docs/recipe-parent-stage-core-2026-11-07.md) 已合并；当前 [未签发准备](./docs/recipe-unissued-preparation-2026-11-07.md) 保留旧 Tool wire 和 v1 记录，分离准备/批准，冻结项目目标并核对 Node 请求声明。验证与合并状态以独立 PR 为准。Recipe 纯校验后仍禁用；父批准、提交扫描凭证、父记录和配方执行尚未接入。
- 本轮审查主线基线：`fe9130fd55b23ca6b7ad4e6afe69c7bcb294f049`。[PR #7](https://github.com/3yearsZhuang/Z.Env/pull/7)
  初审版本为 `28d1783ae5097c917ec73bc2ba89b8667fc715ed`；两项 P2 回退及相关 Python 账本已修正并通过独立复核。
  最终提交、三平台 CI 与合并记录以 PR 为准。
- 修正后本地验证：前端 43 文件 / 287 项、Rust macOS 291 项通过；lint、格式、构建、版本和文档检查通过。
  本轮没有新增打包桌面 IPC、真实渠道写入或 updater 验收。
- 第 49 项继续推进后的本地验证：前端 43 文件 / 288 项、Rust macOS 313 项通过；独立复核通过。
  新增实际计划门禁、项目声明与并发失效回归；远端三平台结果见独立 PR，实机发布边界保持单独验收。
- 最新公开版仍是 **v0.7.1**（北京时间 2026-10-03 发布）；本轮审查主线基线比该标签多 61 个提交。
  工作区版本字段仍为 0.7.1，新能力尚未随新版发布。
- 第 48 项开发依赖维护本地完成：生产与完整依赖审计均为 0 漏洞；CI 与发布均恢复完整依赖 high 阻断。
  前端 287 项及现有门禁通过；远端验证见独立 PR，详情见 [维护记录](./docs/dependency-maintenance-2026-11-06.md)。
- ✅ **46 — 工作区整理、PR 审核与计划收口**：清理并备份历史本地分支、清理增量编译缓存、
  归档活计划历史状态、同步 README/文档索引与发布边界。详情见 [审核记录](./docs/workspace-audit-2026-11-06.md)。

### 已有能力与完成边界

| 范围 | 实现 | 自动验证 | 实机验证 | 发布 |
| --- | --- | --- | --- | --- |
| macOS Node 清单、计划、绑定与项目核对 | 限定范围已接入 | 当前 CI / 本地门禁通过 | mise 安装卸载与三种绑定已有隔离证据；Homebrew 写入/托管、打包 IPC 待补 | 新流程未发布 |
| macOS Python 五来源及四渠道安装/卸载 | 已接入 | 当前 CI / 本地门禁通过 | mise/uv 闭环、brew 可丢弃前缀、pyenv 受控编译已有证据；更多 formula/失败取消与 IPC 待补 | 未发布 |
| Python 声明、mise 绑定/解绑与补偿 | 已接入 `mise which` 核验 | 执行器补偿与冲突测试已有覆盖 | 临时项目与真实 mise 绑定/解绑已有证据；已有 `.venv`、终端/IDE 与其他平台待补 | 未发布 |
| 工具目录与前端收敛 | 七工具登记、目录重试、全来源能力展开与旧渠道入口已接入 | 前端回归及 Python 目录三平台契约通过；CI 见 PR | 打包桌面 IPC 待补 | 未发布 |
| 项目配方 | 分工具快照、请求版本/项目要求与既有安装门禁只读汇总；真实计划缓存隔离 | 生产入口与真实查询扫描、声明/失效/缓存回归及前端 IPC 参数验证；远端结果见 PR | 打包 WebView IPC 与执行闭环待验收 | 未发布 |
| 执行底座 / v2 / launcher | Windows probe 与文件保护、Node/Python v2、原生 launcher 已接入 | 三平台完整 CI 通过 | macOS 原生 Node 启动已有证据；Windows launcher、shim、provider 环境及 IPC 待补 | 未发布 |
| Java/Go/Rust/Git/uv 与 Windows/Linux 新流程 | 目录登记或旧兼容入口；新适配待实施 | 现有 CI 不代表新渠道验证完成 | 七工具三平台闭环未完成 | 未发布 |
| 容器运行时只读观察（路线 A） | 引擎/机器/context/磁盘占用探测与 doctor 项已接入；**无任何启停写操作** | Rust 410 项（含 runtimes 14 + doctor 2）、前端 580 项（含 RuntimeSection 9）通过 | 仅 macOS 真实 CLI 比对；Windows/Linux、Podman、Colima 无实机证据，打包 WebView 待补 | 未发布 |

以上实机证据来自各工作包实施记录，保留当时工具版本与范围；本轮未重新执行这些真实写入。
Python 能力账本已校准至现有实现；第 49 项已修正配方默认 Node 快照和项目要求判断，详情见 [配方记录](./docs/p14-project-recipes.md)。

## 近期切片

| 优先级 / 条目 | 交付 | 验收与依赖 |
| --- | --- | --- |
| ✅ 已完成 / 47 | PR #7 恢复目录失败提示/重试，保留目录来源及安装/卸载/绑定/项目核对能力；校准 Python 后端账本 | 新增 4 项前端回归结果与 1 项 Rust 来源/平台矩阵测试；独立审核通过，最终 CI/合并记录见 PR |
| ✅ 已合并 / 48 | [PR #8](https://github.com/3yearsZhuang/Z.Env/pull/8)：Vitest/undici 补丁维护、限定 minimatch 修复与完整依赖 high 阻断 | 287 项前端测试与门禁通过，完整/生产审计均为 0；三平台 CI 通过；上游修复后移除限定 override |
| ✅ 已合并 / 49 | [PR #9](https://github.com/3yearsZhuang/Z.Env/pull/9)：分工具快照重验、项目要求、Node/Python 安装摘要与临时计划隔离 | 前端 288 / Rust macOS 313 项通过，独立审核与三平台 CI 通过；配方 executable 始终 false |
| 🚧 已合并，实机验收待补 / 50 | [PR #10](https://github.com/3yearsZhuang/Z.Env/pull/10)：Node/Python 卡片对称连接本机实例与现有操作计划；保留工具/渠道/原生包身份 | 当前激活成功读取才消费意图；单份跨工具弹窗协调、键盘/焦点、失败重试与窄窗验证分别记录在 [实施记录](./docs/tool-card-actions-2026-11-06.md) |
| 🚧 本地完成，待审核 / 58 | 容器运行时只读观察（路线 A）：`runtimes` 域、`runtime_overview` 命令、doctor `container-runtime` 项、服务与缓存页区块、**快照容器层（只记录不重建）**；不含任何启停/创建/删除 | 本地 Rust 413 / 前端 581 项与全部门禁通过；macOS 真实 CLI 与快照采集比对一致；详见 [实施记录](./docs/runtime-observation-2026-11-20.md)。退出条件：Windows/Linux 与 Podman/Colima 实机解析核对、打包 WebView IPC 通过 |
| 🚧 本地完成，待审核 / 59 | Docker context 切换（路线 B 首个写操作）：独立 `SwitchContext` 目标、`runtime_context_plan` / `runtime_context_execute`、配置指纹重验、单次消费、CLI 优先回滚；**同时修复全应用的 `window.confirm` 失效**（打包 WKWebView 里静默按"确定"返回 true，改用 Tauri 原生对话框） | 本地 Rust 427 / 前端 587 项与全部门禁通过；打包 WebView 中已验证原生确认框、取消不写入、执行后 journal 三步 completed；真实 `~/.docker/config.json` 全程未变。未验证：切换后界面刷新仅有 jsdom 集成测试（已确认移除接线即失败）；Windows/Linux 路径与权限语义仍未实机核对。详见 [实施记录](./docs/runtime-observation-2026-11-20.md) |

48–50 分别以独立 PR 推进，按各项实现、本地与远端验证记录状态。主视图换位与后续工具扩展依赖现有能力/动作一致。

## 后续切片与退出条件

| 顺序 / 条目 | 交付 | 退出条件 |
| --- | --- | --- |
| 51，准备/签发底座已实现 | macOS Node/Python 配方最小执行；限定显式单项目、原生 mise、各一个精确版本与 project/direct；[未签发准备](./docs/recipe-unissued-preparation-2026-11-07.md) 之后接父批准、提交扫描凭证、唯一实际实例、NoChange 与混合 journal | 依赖 49 与真实 WebView 验收；一个后端写任务串接安装→配置→验证，成功项保留；失败/未执行项重扫重签；部分失败、取消、外改、补偿冲突、重启中断及真实 WebView IPC 通过 |
| 52，与 49–51 的只读工作可并行 | Python 已有虚拟环境与现有渠道验收 | `.venv` 基础解释器引用、全局作用域与终端/IDE分别核对；Node Homebrew 写入/托管、更多 formula 和真实失败取消证据补齐 |
| 53，可独立推进底座 | launcher shim 与 Windows provider 环境 | 自有收据/文件指纹/安装删除闭环；Windows 原生 argv/cwd/env/退出码及回收验证通过；新增入口纳入统一任务 |
| 54 | Node Windows/Linux 纵向推广 | 依赖 53 相关底座；逐平台安装、绑定、解除、卸载、实际路径、失败/取消与桌面 IPC 通过 |
| 55 | 其余工具逐个适配 | Java/Go→Rust→Git/uv；固定既定渠道、身份、作用域和副作用，逐工具记录三平台实现/自动/实机/发布 |
| 56–57 | P15/P16 与发布收口 | 手动诊断与恢复先稳定，再接定时巡检；快照迁移、旧入口替代矩阵、Intel Mac 产物、真实安装启动及 updater 独立验收 |

## 保留的阶段路线

既定目标与十二个工作包继续以 [三平台实施方案](./docs/cross-platform-implementation.md) 为实施契约；
下面标记对应扩展范围，已有 macOS Node/Python 限定样板保留。

| 状态 | 阶段 | 剩余重点 |
| --- | --- | --- |
| 🚧 | P11 / 40 多来源只读清单 | Windows/Linux 与其余工具的实际来源逐项接入 |
| 🚧 | P12 / 41 统一操作与验证 | Homebrew Node 真实写入/托管与打包 IPC；三平台执行、取消和实际结果核验 |
| 🚧 | P13 / 42 项目环境 | Python 已有 `.venv`、作用域/终端核对；其余工具与平台扩展 |
| 🚧 | P14 / 43 工具目录与配方 | 能力账本校准、实例/计划导航、配方正确输入及执行、其余工具适配 |
| ⬜ | P15 / 44 诊断与运维 | doctor v2、PATH 治理、服务/缓存归属与统一计划；Windows 服务先只读 |
| ⬜ | P16 / 45 快照迁移与收口 | 迁移意图、旧格式读取、旧入口替代、Intel Mac 与三平台发布产物验收 |

## 范围与记录约定

- Python 覆盖解释器与已有虚拟环境；虚拟环境创建、依赖安装/同步、conda、复杂 uv workspace
  与动态 Poetry 配置不纳入当前完成线，未知配置保持未知。
- 配置修改保留 TOML AST、差异预览、备份、外部修改检测与恢复边界；不自动运行项目 task/hook。
- 计划由后端签发，绑定快照、实例、配置与文件指纹，单次消费、写锁内重验；失败重试重新签发，重启不自动重放。
- Windows 服务与 Intel Mac 分别在 P15/P16 开放；手动流程稳定后再做定时巡检。
- 完成条目后只在本文件更新阶段状态；实施记录保存动因/落地/验证边界，CHANGELOG 随交付或发版更新。
  历史档案只增不改。代码、自动检查、实机验证与发布证据分别绑定版本，链接改动运行 `npm run check:docs`。
