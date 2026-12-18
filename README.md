<p align="center">
  <img src="./public/zenv-icon.png" alt="Z.Env 图标" width="88">
</p>

<h1 align="center">Z.Env</h1>

<p align="center"><strong>打开项目，先把开发环境理清楚。</strong></p>

<p align="center">
  <a href="#快速开始">开始使用</a> ·
  <a href="#现在可以做什么">功能一览</a> ·
  <a href="./docs/README.md">文档导航</a> ·
  <a href="./agent.md">产品规划</a>
</p>

Z.Env 是一个以本机为中心的桌面开发工具。选一个项目目录，就能看到它要求什么版本、机器上有哪些可用工具、还有哪些地方没核对。准备好以后，可以从同一处打开终端或编辑器，也可以单独管理运行时、AI 工具配置和本机容器。

**使用前看一眼版本：** 下文描述的是主分支上的实现，已发布安装包不一定包含最新功能。Node.js、Python 的受控写入以 macOS 已验收的渠道为主，Windows 和 Linux 按功能区分能力。安装包见 [GitHub Releases](https://github.com/3yearsZhuang/Z.Env/releases/latest)，实现、实机验证和发布进度见 [plan.md](./plan.md)。

## 从一个项目开始

### 接到新仓库：先看要求，再决定装什么

载入目录后打开「项目体检」，分开看 Node.js、Python、依赖、AI 与容器的文件线索。遇到版本冲突或多个锁文件时，先看是哪几个文件冲突。「准备开发」会重新读取声明，给出下一步入口。打开项目和查看预览不会运行仓库脚本。

### 回到熟悉的项目：现有环境能用，就先别重装

安装前可以核对本机已有的同版本记录。两个入口指向同一规范可执行文件时，只算一份安装；版本相同但来源、架构或用途不同，不急着合并。体检可以并排查看符合条件的安装路径和已知绑定；没有独占空间的证据，就不报能腾出多少。详见 [重复安装核对](./docs/installation-reuse-review.md)。

### 开工之前：从这里打开工具，写入前看清差异

在 macOS 项目页，可核对目录和 Git 基线后请求打开终端、VS Code 或 Cursor。系统接收打开请求不代表环境已生效。可在目标终端里手动核对 Node.js 或 Python，将单行结果贴回 Z.Env 与项目声明比较；这不能证明结果来自指定进程，也不覆盖 IDE 扩展或调试器。

收到打开回执后，可点「[登记开发会话](./docs/project-readiness.md#开发会话)」。在项目页展开「切换开发会话」，可按完整目录找回本窗口登记的其他项目。切换前会提示处理未保存的草稿。「核对 Git 基线」可将当前分支和提交与首次、最近一次请求比较，不检查未提交的改动。结束会话只清除该项目的内存记录，不会关闭终端或编辑器。

项目根目录有一个标准 Compose 文件时，macOS 和 Linux 用户可在「项目体检」或「准备开发」点「[核对 Compose 服务](./docs/project-readiness.md#核对-compose-服务)」。对路径标签匹配的容器，可以查看运行状态、Docker 健康检查结果和退出码统计。检查通过不保证服务可用。核对不会登记或启停容器。

需要给 Codex、Claude Code 或 Gemini CLI 准备项目配置时，也可以先预览每个目标文件的差异，再确认写入。

## 现在可以做什么

| 你想做的事 | Z.Env 能帮你做什么 |
| --- | --- |
| 看清项目能不能开工 | 查看版本声明、锁文件、冲突与未采集项；核对单包 npm 项目的直接依赖，符合条件时可在 macOS/Linux 确认首装，Windows 仅核对。已有 `node_modules` 不覆盖，首装跳过生命周期脚本。[准备开发](./docs/project-readiness.md) |
| 管好多版本工具 | 用 mise 等现有工具和系统渠道管理版本；查看来源、路径和健康状态，对支持的安装、卸载、绑定分别生成计划。[运行时与操作计划](./docs/README.md) |
| 整理几个 AI 客户端的项目配置 | 从「项目 → AI 配置」维护 MCP、单文件 Skills 和项目提示词，按客户端预览、分发和撤销 Z.Env 写入的条目。选择客户端不会启动 Agent，配置写入不代表客户端已加载或服务已连接。[AI 工作区](./docs/ai-workspace-2026-12-13.md) |
| 找容器、看日志或处理本地服务 | 查看 Docker 容器、Compose 分组、资源与日志，macOS/Linux 的本地单容器启停与重启需确认，Windows 仅查看；另有容器运行时观察和 Docker context 核对。[Docker 容器](./docs/docker-containers.md) · [运行时观察](./docs/runtime-observation-2026-11-20.md) |
| 打理自己的机器 | 核对 PATH、环境变量、本地服务和缓存，查看操作历史（Windows 暂不列出系统服务）；只需要某一部分时，可在「功能模块」关闭不用的入口与探测。[模块开关](./docs/feature-modules.md) |
| 把环境带到另一台机器 | 手动导入或分享 `*.zenv.toml` 预设，描述需要哪些工具和版本；迁移前用整机快照保存本机配置。两者用途不同，快照也不包含容器镜像或卷。 |

## 快速开始

### 下载桌面应用

在 [GitHub Releases](https://github.com/3yearsZhuang/Z.Env/releases/latest) 选对应架构的安装包：

| 平台 | 安装包 |
| --- | --- |
| macOS（Apple Silicon） | `.dmg` |
| Windows（x64） | `-setup.exe` 或 `.msi` |
| Linux（x86_64） | `.AppImage`、`.deb` 或 `.rpm` |

目前最新已发布版是 **v0.7.1**。安装后从「项目配置」查看或编辑项目。下方的功能模块、项目体检与准备开发流程需要主分支构建，不在 v0.7.1 安装包里。没有 Intel Mac 安装包。应用可在「设置 → 应用更新」检查已发布的签名更新。安装 Z.Env 不会自动安装 mise、Docker 或任一 AI 客户端；按你启用的模块准备所需工具即可。

### 第一次打开主分支构建

1. 选择要用的功能模块，打开一个本地项目。
2. 查看「项目体检」和「准备开发」，先处理明确的版本冲突或缺失项。
3. 如需安装、绑定或改配置，先看操作预览，确认后再执行。完成后，到实际使用的终端或 IDE 核对版本与路径。

## 配置留在本机，写入由你确认

- **预设与快照。** 共享预设前检查版本请求。整机快照默认不导出环境变量；勾选后可能包含密钥，别直接分享。快照里的容器引擎、机器和 context 只作记录，不会重建容器数据。
- **AI 配置。** 当前项目配置以明文保存，不要填 API Key。客户端的授信、凭据和服务连接仍由各客户端负责。
- **操作记录。** 支持的变更会显示影响范围，在执行前重验目标。过期计划需要重新预览；应用重启不会自动重放中断的任务。

## 下一步想做到什么

[产品规划](./agent.md)以一次开发任务为主线：打开项目，准备工具与服务，在终端、IDE 或 Agent 中工作，留下可复现的检查结果，最后只回收这次任务拥有的资源。

这条链路还没有全部打通。接下来计划补齐会话资源登记、IDE 扩展及 Agent 的实际环境验证、服务归属与健康核对，再做隔离的 Git worktree、多 Agent 协作、测试与交付记录。**独立虚拟机管理、AI 沙箱、SSH 与团队远程能力仍在规划中。** 管理本地 Docker 不需要先创建虚拟机。具体完成范围和验证状态以 [当前计划](./plan.md) 为准。

## 从源码运行

Z.Env 使用 Tauri 2、Rust、React 和 TypeScript。先准备 Node.js 22、稳定版 Rust 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)，然后在仓库根目录运行：

```bash
git clone https://github.com/3yearsZhuang/Z.Env.git
cd Z.Env
npm ci
npm run tauri dev
```

只看界面时用 `npm run dev`。浏览器示例使用模拟数据，不对本机执行安装、绑定或容器写入。

提交前建议运行：

```bash
npm run check:version
npm run check:docs
npm run lint
npm run format:check
npm test
npm run build
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## 继续了解

| 想看什么 | 从这里开始 |
| --- | --- |
| 界面、架构和模块边界 | [界面设计](./DESIGN.md) · [文档索引](./docs/README.md) |
| 三平台的能力和验收范围 | [跨平台实施方案](./docs/cross-platform-implementation.md) · [当前计划](./plan.md) |
| 产品为什么这样做 | [产品规划与开发指引](./agent.md) |
| 如何开发、验证和提 PR | [仓库协作指引](./AGENTS.md) · [开发流程](./docs/development-workflow.md) |
| 当前版本变更和发布流程 | [更新日志](./CHANGELOG.md) · [发布文档](./docs/release.md) |

## 许可

Z.Env 的项目原创代码和技术文档使用 [MIT 许可](./LICENSE)。第三方依赖、图标、商标和其他外部素材沿用各自条款。部分运行时图标来自 [Devicon](https://devicon.dev/)、[Simple Icons](https://simpleicons.org/) 和 [Iconify](https://iconify.design/)，权利归各自作者。
