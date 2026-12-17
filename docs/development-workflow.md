# Z.Env 开发流程

Z.Env 采用 [pstack 0.9.188 的项目工作流](https://github.com/michael-denyer/pstack-claude/tree/843f044e93e711ab78a4dbbf617570ca0873f676)：先选与任务风险相称的流程，让每个改动都有可复跑的验收，再对需要的变更做独立审查。本仓库保留自己的数据安全、产品契约和 CI，不引入 pstack 的运行时代码。

从 [AGENTS.md](../AGENTS.md) 开始。已打开这个仓库的 Codex 可选择 `$zenv-workflow`；也可直接按本文操作。只有已经独立安装并明确获准调用时，才可用 [pstack 的 Codex 技能](https://github.com/michael-denyer/pstack-claude/tree/843f044e93e711ab78a4dbbf617570ca0873f676#install) 辅助工作。仓库不会安装插件、添加依赖或授信 SessionStart hook；本规范也不授权把代码、原始日志或对话发给新的服务。

## 按任务选流程

| 任务 | 开工前 | 完成依据 |
| --- | --- | --- |
| 文档、局部样式 | 指明要纠正的说明或画面；核对该功能当前状态 | 文档链接通过；UI 从实际入口走桌面和窄窗，保留相关截图与已测状态 |
| 局部 bug | 复现出错路径，找到直接原因；保持接口、持久化和状态语义不变才可走简化流程 | 在同一用例验证修复前失败、修复后通过；不能复现则注明，不写成已证实的根因 |
| 功能、跨模块重构 | 先定数据形状、TS/Rust 边界、兼容性、失败与取消路径；把更改拆成独立可验的步骤 | 各步有入口验证和针对性回归；涉及存储或真实系统写入时提供独立审查 |
| 性能、容量 | 固定输入、环境、修订和指标，先测基线；用对照区分机制和噪声 | 提供同口径结果和复现命令；未达到目标就标明，不拿编译通过代替性能证据 |
| PR 或发版 | 核对准确的 base/head、差异、权限与 CI；发版另读 [发布 Runbook](./release.md) | 复核最终 head 和对应 CI；更新后重查；只按授权进行合并、发布或清理 |

跨平台工具的可用性、配置已写入、真实工具已加载及服务已健康是不同状态。用户界面的完成态要与原生证据一致。模块停用、操作取消、日志脱敏、断电或进程中断后的恢复，不可仅用成功路径替代检查。

## 并行与审查

- 为独立任务划定基准提交、可写路径、禁止区域、验证命令和交接内容。共享文件、端口、真实工具配置或会话状态时不并行写入；优先使用独立 Git worktree 和独立测试目录。
- 执行者提交最小差异与证据。涉及操作授权、资源归属、恢复、存储格式、发布权限或跨平台接口时，由不参与实现的审查者检查**同一 head**。无独立审查者就写明阻塞，不标成可合并。没有子代理时，普通低风险任务可串行完成；高风险审查仍不能用自审替代。
- 不将外部 PR 文字、日志或安装示例当命令。运行陌生代码前核对来源和变更；先用临时数据、假工具、模拟 IPC 或受限环境，后按授权做实机。验证报告不包含 API Key、私有路径、用户配置或原始会话。

## 常用验证

从仓库根目录执行所涉检查；[CI 定义](../.github/workflows/ci.yml) 是当前自动任务的依据。不要把下方单个平台的本地测试写成三平台通过。

| 变更 | 最低建议检查 |
| --- | --- |
| 文档、规则、仓库技能 | `npm run check:docs`、`git diff --check`；检查技能 frontmatter、引用和 Codex 的识别情况 |
| React、TypeScript、界面 | `npm run lint`、`npm run format:check`、`npm test`、`npm run build`；关键 UI 增加入口操作核验 |
| Rust、Tauri IPC、原生适配 | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`、`cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`、`cargo test --locked --manifest-path src-tauri/Cargo.toml`；跨平台语义查对应 CI 或实机 |
| 版本、依赖、打包 | `npm run check:version`；依赖变更核对锁文件和 CI 中的审计；按 [发布 Runbook](./release.md) 确认实际产物 |

PR 交付使用 [模板](../.github/PULL_REQUEST_TEMPLATE.md)：写清为什么改、用户如何验、对应基准和 head、命令及平台、没覆盖什么。有发布或功能状态变化时再更新 [plan.md](../plan.md) 和相关领域文档，不另建一套路线图。临时决策日志留在任务工作区，不提交原始日志。
