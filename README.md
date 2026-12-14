# Z.Env

**整机环境管理中心** —— 跨平台 **mise** 图形化管理器。安装交给 brew / winget 等系统包管理器，
项目绑定交给 mise，Z.Env 做两者之间的**托管接入层**，并用可视化界面统合系统监控、运行时管理、
环境变量、AI 工具配置、服务与缓存。目标是让新机装好 Z.Env + mise 后，通过图形界面完成软件安装、shell 接入与项目配置。
当前能力与平台边界见下文；配置存在、安装完成和实际环境生效分别验证。

[![CI](https://github.com/3yearsZhuang/Z.Env/actions/workflows/ci.yml/badge.svg)](https://github.com/3yearsZhuang/Z.Env/actions/workflows/ci.yml)

> 原名 EnvForge，现更名为 **Z.Env**。

## 下载安装

从 [GitHub Releases](https://github.com/3yearsZhuang/Z.Env/releases/latest) 下载对应平台的安装包：

| 平台                   | 安装包                               |
| ---------------------- | ------------------------------------ |
| macOS（Apple Silicon） | `Z.Env_<ver>_aarch64.dmg`            |
| Windows（x64）         | `Z.Env_<ver>_x64-setup.exe` / `.msi` |
| Linux（x86_64）        | `.AppImage` / `.deb` / `.rpm`        |

- 应用内置**自动更新**（更新包经 minisign 签名验证）：设置 → 应用更新 → 检查更新，
  下载完成后自动换包重启，无需手动重装。
- 已知平台缺口：Windows 服务列表暂缺（待实机验证后提供）、Intel Mac 产物未覆盖。
- 各版本变更摘要见 [CHANGELOG.md](./CHANGELOG.md)。

## ✨ 功能

「环境概览」顶部可以直接进入运行时版本、项目、AI 工作区和容器。点击右上角的菜单查看所有功能。工具页保留按任务分组的侧栏，点击「环境概览」回到首页。

| 分组 | 页面 | 常见任务 |
| --- | --- | --- |
| 本机环境 | 软件安装 · 运行时版本 · 环境变量 · 预设与快照 | 安装软件、切换版本、处理变量冲突、迁移整机环境 |
| 项目与 AI | 项目配置 · AI 工作区 | 核对项目环境、打开终端或编辑器、同步 AI 工具配置 |
| 系统维护 | 环境体检 · 服务与容器 · 缓存清理 · 操作历史 | 排查异常、管理服务和 Docker 容器、切换 context、清理缓存、查看记录 |

按 `⌘ K` 或 `Ctrl K` 可以搜索功能、最近项目名和路径。输入「Python」可查看本机实例，输入「安装 Python」会打开筛选后的软件目录。选好渠道和版本后，再确认安装。

在「项目配置」中载入目录，展开[项目体检](./docs/project-readiness.md)查看版本要求、依赖锁、AI 和容器配置线索。点击「准备开发」可预览影响范围，再选择版本核对、项目 AI 配置或本机容器。打开项目和预览均只读取磁盘声明。

单包 npm 项目可点「核对 npm 依赖」比较直接依赖的锁定版本和本机版本。已有 `node_modules` 会保留。符合条件的首次安装可在核对工具、下载源及脚本提示后单独确认。详见[支持范围](./docs/project-readiness.md#npm-依赖核对与首次安装)。

启用「开发环境」后，可从项目页或「准备开发」进入[打开终端或 IDE](./docs/project-readiness.md#打开终端或-ide)。macOS 会列出标准位置中识别到的终端、VS Code 和 Cursor。核对目录和 Git 基线后，选择应用并确认。其他平台可复制项目路径。未保存的编辑保留在 Z.Env 中。

点击「核对环境」切换 Node.js 或 Python，也可以在体检中直接选择要核对的版本。Python 页会对照磁盘上的版本声明、已有 `.venv` 的基础解释器和本机实例。点击匹配的 mise 实例旁的「预览项目绑定」可看到目标文件、字段和版本差异。空项目无需先保存空文件，已有编辑则需先保存或重新读取。确认绑定只会修改所选项目的 mise 配置，保留原有虚拟环境。

**环境概览**

- 左侧显示本机时间和日期。点击「打开项目」选择目录，或点击旁边的放大镜快速搜索。右上角「外观」可以切换主题、关闭背景插画。插画随应用安装，可离线显示。
- 在「常用操作」安装软件、切换版本、配置 AI 工具或进行环境体检。首页仅显示已启用模块的入口。
- 桌面端在本机保留最近成功打开的三个项目目录。点击项目名继续编辑，点击「AI 配置」管理同一目录的工具。移除记录只影响列表，项目文件保持不变。浏览器示例记录仅在当前页面有效。
- 启用「系统监控与维护」后，环形仪表显示本机内存占比。点击仪表或 CPU、内存、磁盘、网络读数，展开最近 1 分钟或 5 分钟的曲线。悬停或聚焦后用方向键查看单次读数，网络同时显示上下行速率。停用监控时，这里改为当前模块摘要。
- 默认每 2 秒采样，窗口失焦后每 10 秒采样。隐藏窗口、离开概览或手动暂停会停止自动采样。刷新失败时保留上次读数并提示。
- 在「硬件详情」查看存储、显卡与网络接口。「开发环境」显示 mise、Git 和可用包管理器，支持刷新和进入运行时版本管理。

**软件安装**

- 搜索软件和运行时并查看可用安装渠道。Node.js 和 Python 可直接跳转到对应的本机实例。
- mise 可安装运行时 + 官方下载软件；已建立包 ID 映射的渠道（brew/winget/apt/pacman）原生安装；无映射时提供 mise 或官方下载入口
- 已安装状态按规范包 ID 探测（brew 包含 formula/cask，winget 使用 JSON 导出）+ 10 分钟 TTL 缓存，安装/卸载后自动失效

**运行时版本**

- **Node.js 只读清单（macOS 试点）**：独立读取 mise、Homebrew、nvm 和 PATH；按目录保留实例、版本、归属与文件证据，来源失败明确未知并可单独重试。支持取消、过期数据与同文件关联；查看和刷新不触发修复。其它平台新清单明确未支持，既有管理入口继续保留。
- **Python 只读清单（macOS 试点）**：分别读取 mise、Homebrew、pyenv、uv 和 PATH 的 CPython 3；uv 次版本别名只作观测，不冒充精确实例。不会执行未知 PATH 文件或项目中的虚拟环境程序。系统链接、别名和未验证实例单独列出，来源不完整时标明名称。
- **已有虚拟环境**。对照 `.venv/pyvenv.cfg`、解释器链接和清单中的健康实例。缺失、引用失效、记录与解释器不一致都会单独提示。副本、外部目录链接、过期或多重来源等无法确认的情况保留原因。核对不会激活、重建或改写 `.venv`。
- **Python 项目声明与绑定**：解析 `mise.toml`、`.python-version`、`pyproject.toml` 的 `requires-python` 与 `.tool-versions`，按 PEP 440 子集匹配本机 Python 候选；健康 mise 实例可预览并写入项目/全局 `[tools] python`，显示配置差异、拒绝外部修改；已绑定项可解除并恢复原值，失败回滚带私有收据，写入后用 `mise which` 核对实际解析路径。
- **Node / Python 操作计划（macOS 试点）**：Node 的 mise/Homebrew 安装、受支持卸载、绑定与项目环境已接入；Python 的 mise/uv 精确安装、Homebrew core formula 安装/卸载（依赖/归属门禁）与项目绑定已接入，并在可丢弃前缀完成真实 formula 安装/卸载；pyenv 受控源码编译也已在可丢弃环境完成真实 CPython 编译/卸载。执行前按快照、目标、配置和文件指纹重验，计划过期或外部变化须重新预览；重新验证记录步骤状态，应用重启后未完成任务标为中断，不自动重放。
- 「切换与接管」汇总 mise 管理和其他渠道托管的运行时（nvm/pyenv/asdf/brew 等，带渠道标签），支持
  安装（流式进度 + CLI 输出）、卸载、设为全局、接管外部版本（自动选策略，并校验注册、目标可执行文件和版本探针）
- 切换页面可保留会话。任务栏按需出现，可展开查看步骤、日志及取消进度。断连时保留上次结果，重连后再开放取消。

**环境变量**

- 侧栏显示冲突数。打开页面后可编辑全局 mise `[env]`，查看应用启动时继承的进程变量。配置在编辑期间被外部修改时，保存或删除前需重新读取。

**预设与快照**

- 分别选择「环境预设」或「整机快照」，具体范围见下文对照表。
- 「装到整机」与「快照重建」共用同一条流式安装通道；所有变更入口由后端**互斥**；整套预设占用一个任务，日志以任务 ID 隔离，
  全局任务面板可查看进度并请求取消，超时/取消时回收子进程

**项目配置**

- 项目发现会根据项目文件推断工具，支持名称与路径搜索和分页。版本是否满足要求需单独核对。保存时会对照读取时的原文，拒绝覆盖外部修改。
- CodeMirror 编辑器查看/编辑项目 `mise.toml`（语法高亮、主题自适应、⌘/Ctrl + S 保存，切换项目或替换未保存内容前提示确认）；空项目可创建配置，`.tool-versions` 会转换为 TOML，保留原文件
- 内置技术栈预设 + 自定义用户预设；先读取项目，再将预设应用到配置并一键安装全套环境到**该项目**
- 预设可导出为 `.zenv.toml` 分享给他人，也可导入他人分享的预设文件（兼容纯 `mise.toml`）
- 整机环境绑定：通过 TOML 语法树把 brew/scoop 运行时 PATH 合并进项目配置，支持 Windows 路径、多行数组和去重

**AI 工作区**

- 从「项目与 AI」选择项目文件夹，或直接点击项目列表中的「AI 配置」。使用「项目配置」可返回当前目录的编辑器。统一维护 Codex、Claude Code 和 Gemini CLI 的 MCP 服务、单文件 Skills 与项目提示词。
- 勾选工具后先预览文件和条目差异，再确认写入。支持取消分发、撤销上次更改和检测外部修改。不选工具时仅保存在本机。
- 当前仅管理 Z.Env 创建的项目条目。配置为明文，请勿填写密钥。加载、授信和服务连接由各工具负责。[使用方式、目标文件与限制](./docs/ai-workspace-2026-12-13.md)

**环境体检**

- 检查 mise 可用性、shell 集成、PATH 重复与失效目录、托管接入健康度。支持修复 shell 接入和同版本托管记录。检查不执行用户 rc 脚本，实际生效仍需在新终端验证。

**服务与容器**

选择「本地服务」「Docker 容器」或「容器运行时」后，页面才读取对应数据。每次进入 Docker 容器页会重新确认当前引擎。按 `⌘ K` 或 `Ctrl K` 输入 `Docker` 可直接打开容器列表。

- 本地开发服务：brew services（macOS / Linuxbrew）启停与重启；systemd 用户级服务（Linux）
- **[Docker 容器](./docs/docker-containers.md)** 按 Compose 项目分组，可搜索镜像、端口、服务名和容器 ID。「需关注」可定位异常退出或健康检查失败。点击名称查看资源采样，点击「日志」查看和筛选最近 120 行。
- **容器启停** 在本地引擎上，可单独启动、停止或重启已有容器。确认前核对目标，执行后检查容器状态。使用 `--rm` 的容器只允许查看。Windows 和浏览器示例不提供写入。
- **容器运行时**：读取 OrbStack / Docker / Podman 与 Windows WSL 的存在与运行状态、
  Linux 机器清单、Docker context 及引擎数据目录占用；稀疏磁盘按实际分配统计，不报表观大小。
  切换 context 前会检查配置指纹及目标端点，确认后执行。启停引擎、创建或删除机器、镜像与卷迁移仍未开放。
  当前只在 macOS 做过真实 CLI 比对，Windows / Linux 无实机证据

**缓存清理**

- 独立统计 brew、mise、npm、yarn、pip、uv、Go 和 cargo registry 并按占用排序。大目录达到扫描上限时显示已统计的下限。支持清理的项目会先列出官方命令，确认后执行。

**操作历史**

- 在「系统维护」查看已接入历史记录的管理动作及成败状态。历史保存在本机 `~/.zenv/history.jsonl`，不记录环境变量值。错误详情在对应操作页面展示。

**设置**

- 深浅色主题（跟随系统/浅色/深色）、开机自启、应用内检查更新与自动重启
- 彩蛋 🥚：版本号连点 6 次解锁

## 环境预设 vs 整机快照

在「本机环境 → 预设与快照」中，选择环境预设来搭建环境，或选择整机快照来保存和恢复当前配置。

|          | 环境预设                                          | 整机快照                                                  |
| -------- | ------------------------------------------------- | --------------------------------------------------------- |
| 是什么   | 一份配方：**我要装什么**                          | 一张照片：**我这台机器现在是什么样**                      |
| 内容     | 工具 + 版本请求（`20` / `latest` / `temurin-21`） | mise 全局激活的全部版本 + 可选全局 `[env]` + brew formula/cask 清单 + 容器运行时声明（仅记录） |
| 内容来源 | 内置技术栈 / 自己保存 / **他人导入**              | 本机实测采集                                              |
| 主要场景 | 起一个新环境、接收同事的配置                      | 换机迁移、重装系统前备份                                  |
| 安装去向 | 整机（环境页）或项目（项目配置页）                | 仅整机                                                    |
| 可分享   | 是，`.zenv.toml` 单文件                           | 是，同一个快照文件                                        |

- **预设**：`[preset]` 元数据 + `[tools]` 工具段，人类可读可手改。别人即便不用 Z.Env，把 `[tools]` 段当普通 `mise.toml` 用也可以。导入时也接受纯 `mise.toml`（无 Z.Env 标记时按文件名命名）。
- **快照 v2**：保存上述明确范围，兼容应用此前生成的 v1。默认不导出环境变量；勾选后可能包含密钥，分享前需检查。重建先预览工具、变量键及平台警告，安装成功后原子合并全局配置并验证激活，验证失败回滚配置。成功下载的工具保留。brew 软件生成区分 formula/cask 的 Brewfile，交由你执行 `brew bundle`。快照另记录**容器运行时声明**（已装引擎、Linux 机器与当前 Docker context），但**只记录不重建**：恢复不会创建引擎、机器、镜像或卷，预览与恢复结果都会明确标注这一点
- 两者的 mise 工具安装走**同一条流式通道**（实时进度 + 单个失败不中断）。

## 托管接入（整机环境 → mise）

安装交给系统包管理器，项目绑定交给 mise，Z.Env 负责两者之间的托管接入：

| 策略      | 适用来源                                         | 机制                                                                 |
| --------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| 直连接管  | nvm / pyenv / asdf / sdkman / volta 等用户级目录 | `mise link` 直连 + 注册校验                                          |
| 托管接管  | brew                                             | 软链指向 `~/.zenv/managed/`；只自动修复同 formula、同版本链接，升级需显式选择新版本 |
| PATH 绑定 | brew / scoop                                     | 项目 `mise.toml` 写入 `[env] _.path`，零链接零侵入                   |

- openjdk 系列自动修正到真实 Home 布局（`libexec/openjdk.jdk/Contents/Home`）
- 接入动作校验目标目录、受支持运行时的可执行文件及版本输出，再校验 mise 注册；拒绝覆盖已有同版本安装，清单写失败不会报告成功
- 扫描发现来源升级/删除时保留精确版本引用与托管记录，并标为待处理；不静默跨主版本、不删除原项目绑定。支持稳定跟随的场景可选项目 PATH 绑定。

## 设计

页面布局、配色、组件状态和验收方法见 [Z.Env 界面设计](./DESIGN.md)。

- 分组侧栏可以折叠，窄窗口自动切换图标栏或导航抽屉。外观支持浅色、深色和跟随系统。
- 用 `⌘ K` 或 `Ctrl K` 搜索页面、工具和设置。方向键选择，回车打开，Esc 取消。可直接搜索 Python、快照、体检或软件渠道。
- Tailwind CSS v4 和 shadcn 组件共用中性色、蓝色强调色与间距变量。图标使用 lucide-react，弹窗用 Radix Dialog 管理焦点，编辑器使用 CodeMirror。

## 技术栈

- [Tauri 2](https://v2.tauri.app/) + [Rust](https://www.rust-lang.org/)
- [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/) + [Vite](https://vitejs.dev/) + [Tailwind CSS v4](https://tailwindcss.com/)
- [mise](https://mise.jdx.dev) · ASDF · GitHub Releases · 官方生态源 · brew/winget/apt/pacman

## 开发

```bash
npm ci                 # 按锁文件安装前端依赖
npm run tauri dev      # 启动桌面开发模式，连接真实本机环境
npm run dev            # 单独启动浏览器预览，使用只读示例数据
npm run build          # 构建前端（tsc + vite）
npm run lint           # ESLint
npm run format         # Prettier 格式化 src（CI 有 format:check 门禁）
npm test               # vitest 单测
npm run check:version  # 校验三处版本号一致（package.json / tauri.conf.json / Cargo.toml）

cd src-tauri
cargo test             # 后端单测
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

浏览器预览和桌面开发模式共用 1420 端口，二选一启动。浏览器打开 `http://localhost:1420/` 可查看示例界面，附加 `?preview=off` 可检查无桌面连接时的状态。示例数据仅用于开发浏览器，生产构建不打包预览数据。

### 构建目录维护

在项目根运行 `npm run clean -- --dry-run` 预览前端生成目录，运行 `npm run clean` 释放对应输出。`npm run clean -- --native` 另清理 Rust debug/release 及跨平台目标的 deps/build/incremental/.fingerprint 缓存。再次构建会重建这些缓存。

开发配置为第三方 Rust 依赖保留回溯行号信息。应用自身使用完整调试信息与增量编译。需要调试依赖的局部变量时，可运行 `cargo build --manifest-path src-tauri/Cargo.toml --config 'profile.dev.package."*".debug=2'` 恢复依赖完整调试信息，后续正常构建会使用项目配置。

先停止开发服务和原生构建，再运行清理。macOS/Linux 会检查打开的输出文件，Windows 需自行确认进程已停止。原生 bundle 和目标目录中的可执行文件保留在原位置，交付包可在确认用途后单独归档。任务结束前检查生成目录和实际磁盘可用空间，记录保留项的原因。

清理回归随 `npm test` 执行。测试工作进程显式关闭 Node 实验性 Web Storage，以兼容 jsdom。

### 平台与验证边界

- Linux apt/pacman 的 GUI 安装/卸载需要 `pkexec`、polkit 桌面授权代理和对应包管理器；未配置时明确报错，不在无终端场景调用 sudo。
- shell 修复按当前 zsh/bash/fish 选择配置，Windows 为 PowerShell 配置文件追加激活；配置检查不等价于新终端执行验证。
- 软件映射来自 `src/data/packages.json`，发行版仓库仍决定具体包是否可安装。快照不包含操作系统、项目文件、所有外部管理器数据或软件包二进制；容器层只记录引擎名、机器声明与当前 context，不含镜像、卷或任何容器数据。
- 已通过的自动检查与待执行的真实平台验收分开记录于 [修复记录](./docs/audit-fixes.md)。

### 环境要求

- [Node.js](https://nodejs.org/)（推荐用 [mise](https://mise.jdx.dev) 管理）
- [Rust](https://www.rust-lang.org/) toolchain
- Linux 需系统依赖：`libwebkit2gtk-4.1-dev`、`libxdo-dev`、`libssl-dev` 等

## 代码约定

- 注释统一使用中文；单行／行内用 `//`，模块级说明用 `///`（Rust）。
- Rust 按 `rustfmt` 规范排版；前端经 ESLint（typescript-eslint）与 Prettier 约束。
- 后端按域分模块：`sources/`（版本源）、`managed.rs`（托管接入）、`env_center.rs`（环境变量中心）、
  `discover.rs`（项目发现）、`doctor.rs`（环境体检）、`services.rs`/`caches.rs`（服务与缓存）、
  `runtimes.rs`（运行时观察）、`docker.rs`（Docker 容器）、`preset.rs`（预设解析）、`snapshot.rs`（整机快照）、
  `history.rs`（操作历史）、
  `cache.rs`/`syscache.rs`（双层缓存）、`net.rs`（网络）、`error.rs`（错误模型）。
- 前端基础组件在 `src/components/ui/`，共享目录数据在 `src/data/`，纯函数工具在 `src/lib/`
  （预设库、项目编辑会话等）。TOML 修改统一使用后端 `toml_edit`，写入前校验、检查外部修改并原子替换；修改前内容保留在相邻 `.zenv-backup` 文件。

## CI / 发布

- **ci.yml**：版本一致性与文档链接校验 → 前端 lint / test / build + prettier 门禁；完整依赖 npm audit（含开发依赖）的 high 及以上阻断，与发布门禁一致；
  后端在 macOS / Windows / Linux 上执行 fmt + clippy（-D warnings）+ test + build。
- **release.yml**：推送 `v*` 标签触发，tauri-action 在 macOS / Windows / Linux 三平台打包，
  生成应用内更新所需的 `latest.json` 与 minisign 签名工件。
- **发布操作**：完整步骤与历次实踩的坑见 [docs/release.md](./docs/release.md)
  （版本号三处同步 → 本地全量门禁 → tag → 草稿资产核对 → Publish → 验证 `latest.json`）。
- 更新包使用 minisign 签名，公钥位于 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`；
  签名私钥经 GitHub Secrets 注入（`TAURI_SIGNING_PRIVATE_KEY`，密码项留空）。

## 迭代计划

文档索引见 [docs/README.md](./docs/README.md)，当前状态与下一步统一维护在 [plan.md](./plan.md)。
既定目标是 [七类工具三平台闭环](./docs/cross-platform-implementation.md)，现有 macOS Node/Python 样板继续扩展。

Node 多来源清单、统一操作与限定项目环境已接入；Python 五来源清单、mise/uv/Homebrew/pyenv 安装卸载、
项目声明、已有 `.venv` 基础解释器核对、mise 绑定/解绑及补偿已接入。各渠道的隔离实机证据见实施记录。
终端与 IDE 的实际解析、Node Homebrew 写入/托管、更多渠道失败取消场景和打包桌面 IPC 仍需补齐。
[项目配方](./docs/p14-project-recipes.md)按 Node/Python 独立快照和项目要求提供只读预览，安装能力沿用既有门禁；执行编排及重试继续按计划推进。
Java/Go/Rust/Git/uv 新适配、Windows/Linux 新流程、诊断运维和快照迁移尚未完成。
[容器运行时](./docs/runtime-observation-2026-11-20.md)已支持查看引擎、机器、磁盘占用和通过操作计划切换 Docker context。[Docker 容器](./docs/docker-containers.md)支持本地查看、排障和单容器启停。整机快照可记录容器环境，重建时跳过这一层。引擎启停和机器管理仍待接入。

2026-11-06 的 [工作区与 PR 审核](./docs/workspace-audit-2026-11-06.md)记录当前代码、CI、实机与发布边界。
最新公开版本仍为 v0.7.1，新能力尚未随新版发布。历史执行与接手记录保留在 [docs/archive/](./docs/archive/)。

## 相关链接

- [GitHub: 3yearsZhuang](https://github.com/3yearsZhuang)
- [mise 官方文档](https://mise.jdx.dev) · [mise 安装指南](https://mise.jdx.dev/getting-started.html)
- [GitHub: jdx/mise](https://github.com/jdx/mise)

## 开源协议

本项目基于 **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 (CC BY-NC-SA 4.0)** 开源，详见 [LICENSE](./LICENSE)。

> 使用约定：需署名、非商业用途、相同方式共享。完整法律文本见
> [CC BY-NC-SA 4.0 法律文本](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode)。

部分运行时图标准由 [devicon](https://devicon.dev) / [Simple Icons](https://simpleicons.org) / [iconify](https://iconify.design) 提供，版权归各自作者所有。
