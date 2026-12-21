# 文档索引

本目录收录 Z.Env 的架构方案、实施记录、发布运维与历史接手档案。
**阶段进度只以 [`../plan.md`](../plan.md) 为单一事实源**；本索引只负责导航与记录约定，
不重复维护完成状态。

## 建议阅读顺序

1. [`../README.md`](../README.md)：产品定位、当前能力与平台边界。
2. [`../agent.md`](../agent.md)：产品方向、长期分阶段验收，不用来判断功能已经实现。
3. [`../plan.md`](../plan.md)：当前进度、平台证据、未完成边界和下一步。
4. 需要了解实现或验证细节时，按下表进入对应领域文档。
5. [`../CHANGELOG.md`](../CHANGELOG.md) 和 [GitHub Releases](https://github.com/3yearsZhuang/Z.Env/releases/latest)：区分未发布变更和已发布版本。

## 架构与方案

| 文档 | 用途 |
| --- | --- |
| [跨平台实施方案](./cross-platform-implementation.md) | 七类工具、三平台完成线、十二个工作包与验收门槛（当前实施契约） |
| [功能模块：选择、停用与验收](./feature-modules.md) | 首次选择、升级兼容、停用边界、项目体检和隔离验收 |
| [项目体检与准备开发](./project-readiness.md) | 按领域核对、npm 直接依赖对比和首装、终端与编辑器、开发会话、Compose 容器状态与健康检查 |
| [Node.js 与 Python 重复安装核对](./installation-reuse-review.md) | 安装前的同版本提示、体检中的别名和已知绑定、空间估算边界 |
| [重构规划](./refactor-plan.md) | 从 mise 图形界面转向本机工具中心的领域模型与六阶段路线 |
| [发布 Runbook](./release.md) | 版本、标签、三平台打包、更新元数据与历次踩坑 |
| [开发流程](./development-workflow.md) | pstack 工作流、角色隔离、验证证据与 PR 准入 |

## 实施记录（按工作包）

| 文档 | 覆盖范围 |
| --- | --- |
| [AI 工作区与功能核查 2026-12-13](./ai-workspace-2026-12-13.md) | 「项目 → AI 配置」的 MCP、Skills、提示词分发与恢复，变量外改保护和已有功能缺口 |
| [P9 / 38 审计修复](./audit-fixes.md) | 项目绑定、TOML 配置、任务互斥、包 ID、Linux、快照、托管与日志脱敏 |
| [P10 / 39 前端优化](./frontend-polish.md) | 项目搜索分页、状态反馈、键盘操作、任务取消、按需加载 |
| [前端体系收敛与开销优化](./frontend-optimization.md) | 死规则与覆盖规则清理、令牌与刻度统一、采样/编辑器开销、提示与空态统一、无障碍与组件测试 |
| [前端玻璃卡片材质重构](./material-redesign.md) | 参考玻璃卡片质感重做表面令牌与基础组件（半透明底、斜向高光、细亮描边、柔光与悬停抬升）；保留原配色与排版 |
| [工作区与 PR 审核 2026-11-06](./workspace-audit-2026-11-06.md) | PR #7 回退、验证证据、工作区整理、能力/配方缺口与迭代切片 |
| [开发依赖维护 2026-11-06](./dependency-maintenance-2026-11-06.md) | Vitest、undici、minimatch 修复与完整依赖审计阻断 |
| [P11 契约与合并器](./p11-inventory-contracts.md) | 工具/来源/实例身份、证据合并、alias 与 Rust/TS 契约 |
| [P11 Node 来源与探针](./p11-node-sources.md) | mise / brew / nvm / PATH 的只读发现、受限探针与预算 |
| [P11 查询与详情](./p11-inventory-ui.md) | 清单查询/取消、来源重试、过期缓存与 Node 详情 |
| [P12 操作计划与中断记录](./p12-operation-plans.md) | 计划签发、单次消费、写锁重验、最小 journal 与取消 |
| [P12 Node 安装/卸载](./p12-node-operations.md) | mise / Homebrew 渠道、结果核验与失败/取消后重扫 |
| [P12 Node 绑定与补偿](./p12-node-bindings.md) | 直连、托管、项目 PATH 绑定与冲突补偿 |
| [P13 Node 项目环境](./p13-project-environment.md) | 声明、候选、配置选择与受控/应用 PATH/终端状态分别判断 |
| [P14 工具目录与导航](./p14-tool-catalog.md) | 七项工具定义、来源账本、实例投影与入口收敛 |
| [P14 Python 五来源](./p14-python-sources.md) | mise / Homebrew / pyenv / uv / PATH 的 Python 只读清单 |
| [P14 Python 计划与重验](./p14-python-plans.md) | 四渠道安装意图预览、受控重新验证与工具隔离 |
| [P14 Python mise 安装/卸载](./p14-python-mise.md) | core:python 精确预编译安装、受控设置与隔离实机闭环 |
| [P14 Python uv 安装/卸载](./p14-python-uv.md) | uv 托管 CPython、别名识别、受控环境与真实安装/卸载验收 |
| [P14 Python 项目与绑定](./p14-python-project.md) | 声明解析、mise 绑定/解绑、实际解析核验与补偿 |
| [P14 Python Homebrew](./p14-python-brew.md) | core formula 写渠道、依赖门禁与可丢弃前缀验收 |
| [P14 Python pyenv](./p14-python-pyenv.md) | 受控源码编译、安装/卸载与可丢弃环境验收 |
| [P14 项目配方](./p14-project-recipes.md) | 只读预览、当前边界与后续执行编排 |
| [Python 补偿安全 2026-11-07](./python-compensation-safety-2026-11-07.md) | 完整写后状态、收据清理与取消后终态扫描 |
| [配方执行设计 2026-11-07](./recipe-execution-design-2026-11-07.md) | 第 51 项最小范围、父任务阶段、部分成功与恢复契约 |
| [配方契约底座 2026-11-07](./recipe-contract-foundation-2026-11-07.md) | 严格 Recipe 请求/计划/记录模型、固定阶段与 v1 journal 预算 |
| [配方父作用域 2026-11-07](./recipe-parent-stage-core-2026-11-07.md) | 内部阶段核心、父互斥与取消、唯一查询身份；执行仍关闭 |
| [配方未签发准备 2026-11-07](./recipe-unissued-preparation-2026-11-07.md) | 准备/签发分离、原子清单身份核对、冻结项目与 Node 请求匹配 |
| [Node/Python 卡片入口 2026-11-06](./tool-card-actions-2026-11-06.md) | 清单导航、渠道计划、读取会话与交互验收 |
| [跨平台执行底座](./cross-platform-foundation.md) | macOS 子进程并发启动、Windows 有界探针、Job 对象、稳定文件身份与显式环境策略 |
| [原生 launcher](./cross-platform-launcher.md) | 按实例启动、显式环境与 shim/桌面接入边界 |
| [统一操作计划 v2](./operation-plan-v2.md) | tagged subject、步骤图投影、v1 兼容与执行边界 |
| [Docker 容器管理](./docker-containers.md) | Compose 分组、端口搜索、日志、资源采样和单容器启停 |
| [容器运行时观察与 context 切换 2026-11-20](./runtime-observation-2026-11-20.md) | 引擎与机器探测、稀疏磁盘实测、快照记录与 Docker context 切换 |

## 历史档案（只增不改）

| 文档 | 说明 |
| --- | --- |
| [开发志 P0–P8](./archive/devlog-P0-P8.md) | 2026-09-29 → 2026-10-02 的完整执行档案；条目编号被 `plan.md` 引用 |
| [接手记录 2026-10-19](./archive/workspace-handoff-2026-10-19.md) | 规划接手、对话汇总与验证边界 |
| [接手记录 2026-10-20](./archive/workspace-handoff-2026-10-20.md) | 三平台扩展接手、恢复包与归档核实 |
| [活计划历史状态快照 2026-11-06](./archive/plan-status-2026-11-06.md) | 整理前的历史状态与测试基线；当前进度移回活计划 |

## 记录约定

- 状态标记：✅ 已完成 · 🚧 进行中 · ⬜ 待办；完成一项就更新 [`../plan.md`](../plan.md)。
- 阶段收口时在 `plan.md`「当前状态」补一行，并在 `CHANGELOG.md` 补对应版本条目（可随发版补）。
- 实施记录沿用「动因 / 落地 / 验证记录」结构，分别写明自动验证、实机验证与未覆盖边界。
- **实施记录中的「未提交 / 未推送 / 未发布」及测试数字反映撰写时的状态**。是否合入、各平台是否实机验收以及是否发布，分别查阅活计划与对应发布记录。
- 历史档案（`docs/archive/`）只增不改；需要更正时在新记录中说明，不回写旧档案。
- `npm run check:docs` 校验站内文档链接、标题锚点及 HTML 导航和图片（不包含根目录的本地 `.dsh/` 工具文件）。移动文件或改标题时同步更新引用。
