# AI 工作区与现有功能核查

2026-12-13 · 本地工作区基于 `feat/runtime-observation` 的 `9886902`。本记录描述本次实现与核查依据，路线和发布状态见 [迭代计划](../plan.md)。

## 从一个项目开始

当前实现从 **项目 → AI 配置** 进入。先选择并读取项目，无需先创建 mise 配置。首页最近项目和项目列表的 AI 快捷入口，以及 `⌘ K` 或 `Ctrl K` 搜索 MCP、Skills、提示词，也进入同一个项目流程。没有已读项目时先选择目录；切换项目会先处理未保存的草稿。

「准备环境」核对磁盘上的依赖与运行时声明及实际版本；缺项按原有工具或依赖的预览、确认流程补齐，并非一键执行。不读取 `.env` 密钥。「AI 配置」可按 Codex、Claude Code 或 Gemini CLI 查看已分发的项目配置，选择工具本身不写入文件。填写名称、稳定标识和正文，勾选目标工具，再核对相对路径和本条目的变更。没有勾选工具时，条目仅留在本机。清空已有条目的勾选会移除原来分发的内容。

「继续开发」复用当前目录的应用核对和确认。macOS 支持探测可用的终端、VS Code 与 Cursor；其他平台可复制目录后手动打开。Z.Env 不代启动 Agent；打开应用的回执也不代表工具已加载项目配置。

例如，新增标识为 `review` 的 Skill，填写单行使用场景和 Markdown 正文。选择 Codex 会同时选中 Gemini CLI。再选 Claude Code 时预览应出现两个 SKILL.md。确认后可在项目文件中核对。目标工具是否加载，还取决于版本、信任设置、上层配置、授权及重载时机。

设计参考 [CC Switch 的跨工具管理](https://github.com/farion1231/cc-switch/blob/main/README_ZH.md)。Z.Env 将配置归到当前项目。它没有读取 CC Switch 的数据库，也没有接管模型供应商、代理或账号。

| 工具 | MCP 的项目文件 | 单文件 Skill | 项目指令 |
| --- | --- | --- | --- |
| Codex | [`.codex/config.toml`](https://developers.openai.com/codex/mcp/) 中的 `mcp_servers` | [`.agents/skills/<id>/SKILL.md`](https://developers.openai.com/codex/skills/) | [`AGENTS.md`](https://developers.openai.com/codex/guides/agents-md/) |
| Claude Code | [`.mcp.json`](https://code.claude.com/docs/en/mcp) 中的 `mcpServers` | [`.claude/skills/<id>/SKILL.md`](https://code.claude.com/docs/en/skills) | [`CLAUDE.md`](https://code.claude.com/docs/en/memory) |
| Gemini CLI | [`.gemini/settings.json`](https://geminicli.com/docs/tools/mcp-server/) 中的 `mcpServers` | [`.gemini/skills/<id>/SKILL.md` 或共享目录](https://geminicli.com/docs/cli/skills/) | [`GEMINI.md`](https://geminicli.com/docs/cli/gemini-md/) |

- **MCP** 支持 Streamable HTTP 与 stdio。HTTP 地址仅允许 HTTPS 或本机 HTTP，不接受用户名、密码、查询参数和片段。本地命令逐行填写参数。Z.Env 只写配置，目标工具加载时可能运行程序或连接外部服务。请先审核来源。
- **Skills** 只写单个 SKILL.md。Gemini CLI 优先读取共享目录 `.agents/skills`，仅选 Gemini CLI 时写入 `.gemini/skills`。切换目录会预览旧文件的移除与新文件的添加。两个目录已有同名外部文件时中止变更。
- **提示词** 按标识分块写入项目指令文件，保留块外正文。多个块可以并存。文件里已经手改的受管块、同名外部配置、无效配置及 JSON 重复键均会阻止覆盖。

## 数据和恢复边界

- [编辑器与列表](../src/components/AiWorkspace.tsx) 只展示本机 Z.Env 管理的条目。不会扫描导入其他工具的个人配置。系统根目录与用户主目录不能作为项目。目录移动后需重新核对项目与配置归属。
- [原生服务](../src-tauri/src/ai_workspace/mod.rs) 按项目规范路径的 SHA-256 在应用本地数据目录的 `ai-workspaces` 下保存 JSON。每项目上限 128 项，每个文件上限 2 MiB。条目、最近一次可撤销内容及分发文件均是明文。不要填写密钥，尤其注意本地参数和可能被提交到 Git 的文件。
- 预览只展示当前条目。标准 JSON 将重新排版，TOML 使用语法树编辑。确认时只传临时预览 ID，限最近一份、5 分钟内使用一次。写锁内重新读取目标和本机配置库，内容变化须重新预览。遇到目标路径中的符号链接、目录联接、只读文件或冲突时停止写入。
- [文件提交](../src-tauri/src/ai_workspace/storage.rs) 逐文件替换，最后写本机配置库。中途失败时反向恢复本次已经写入且未再变化的文件，遇到冲突会列出须手动检查的路径。撤销恢复上一次受管配置，仍需预览确认。它可能保留空目录、空配置表或排版变化。尚无断电或进程被强制终止后的跨文件恢复日志。
- 现阶段不提供全局同步、外部配置导入、带脚本或资源的 Skill 包、密钥保管、MCP 健康检查及自动授信。浏览器演示禁用实际写入。

## 原有功能的缺口与复现依据

| 优先级 | 结论 | 如何复核与后续处理 |
| --- | --- | --- |
| 高 | 全局变量曾可能覆盖编辑期间的外部修改。本轮已补版本校验。 | [后端](../src-tauri/src/env_center.rs) 将配置路径、文件是否存在和内容合成版本。读取后从外部修改同一文件，旧版本的保存和删除均应失败。[前端](../src/components/EnvPanel.tsx) 也会拦截刷新前的旧草稿。[跨页测试](../src/components/EnvironmentView.test.tsx) 复现并验证了另一处修复，快照重建期间切换到环境变量页，结束后同步刷新已打开的变量列表。 |
| 高 | 敏感信息仍可能在本机界面或导出文件中明文出现。 | [本机环境](../src/components/EnvironmentView.tsx) 首屏现只取冲突数。打开变量页仍会读取并显示进程变量。勾选包含环境变量的[快照](../src-tauri/src/snapshot.rs)和保存含敏感值的[自定义预设](../src/lib/useUserPresets.ts)时仍需注意。建议增加默认遮挡、按需查看、导出前敏感项筛选与系统凭据引用。未发现由上述代码直接向外上传这些值的证据。 |
| 高 | 项目配方仍只读，整机预设走另一条安装路径。 | [配方汇总](../src-tauri/src/recipe.rs) 返回 `executable: false`，[v2 请求](../src-tauri/src/operation_plan/recipe_contract.rs) 校验后仍返回 `Disabled`。[整机安装](../src/components/MachinePresetSection.tsx) 的预览失败不会阻止现有安装。仍需完成父任务批准、安装、绑定、核验及部分失败恢复。 |
| 高 | 配方复用曾误拒真实清单 ID，2026-12-14 已修复解码。 | [清单](../src-tauri/src/inventory/mod.rs) 的身份由 `installation:v1:` 与长度编码字段组成。[前端解码器](../src/api/installationIdentity.ts)和 [Rust 配方校验](../src-tauri/src/operation_plan/recipe_contract.rs) 按 UTF-8 字节长度校验字段，并核对工具、来源、版本及目标目录。计划和快照 ID 仍沿用原有短格式。 |
| 高 | 配方执行的扫描凭据尚未闭合。 | [查询层](../src-tauri/src/inventory/query.rs) 的 `mark_mutating` 与最终扫描提交可能共用代次和请求 ID。写操作正式开放前，凭据须来自成功提交的实际扫描。此项是待实现的执行条件，当前配方执行仍关闭。 |
| 中 | 项目发现只推断工具，无法据此证明版本缺失。 | [项目扫描](../src-tauri/src/discover.rs) 中 `missing_tools` 固定为空。README 已校正。应结合声明、实例与实际解析路径提供缺失或不匹配结论。 |
| 中 | 跨平台、工具覆盖和迁移尚有缺口。 | Node/Python 新流程以 macOS 为主。2026-12-14 已接入已有 Python 虚拟环境的[基础解释器检查](../src-tauri/src/project_environment/venv.rs)。终端与 IDE 的解析仍需核对。Java、Go、Rust、Git、uv 作为独立工具的管理流程未齐。Windows [服务列表](../src-tauri/src/services.rs) 尚未开放。容器快照只记录运行时，已实现的 [Docker context 切换](../src-tauri/src/operation_plan/runtime_context.rs) 不包含引擎重建。 |

复现 ID 问题时，先用 [契约样例](../fixtures/operations/recipe-contract-v2.json) 的 `requests.pythonReuse` 调用 `readRecipeRequestV2`，确认原请求通过。只替换 `selection.installationId` 为以下按清单规则构造的 111 字节示例，旧解码器会拒绝该请求。修复后应接受该请求，将版本改成不匹配的值则应拒绝。该样例无需读取本机路径或执行安装。

```text
installation:v1:6:python;4:mise;6:python;7:runtime;5:macos;7:/tmp/py;18:/tmp/py/bin/python;-;7:3.13.15;5:arm64;
```

## 验证入口

- [原生临时目录测试](../src-tauri/src/ai_workspace/tests.rs) 覆盖三种 MCP 格式、未管理内容保留、重复键、标记块、Skill 路径冲突、过期快照、撤销与回滚。
- [组件测试](../src/components/AiWorkspace.test.tsx) 覆盖项目选择、传输方式、分发目标、确认前只读、撤销、过期处理及演示写入限制。
- 在隔离的 macOS Tauri WebView 中，通过 IPC 向临时项目写入 8 个文件（3 份 MCP、2 份 Skill、3 份提示词），核对已有内容保留、重复提交拒绝、撤销与变量冲突拦截。测试未使用个人 AI 配置。
- 浏览器示例检查涵盖明暗主题、快速跳转、编辑与预览、1440 × 900、1000 × 700、780 × 520 和 390 × 720 窗口。实际客户端加载、组织策略、Windows 和 Linux 文件语义均需独立验收。
