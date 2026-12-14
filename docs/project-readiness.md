# 项目体检与准备开发

在「项目与 AI → 项目配置」载入目录。路径栏下方会显示一行摘要，展开「项目体检」可查看各领域的需求、观察、文件依据和下一步。空目录也能进入编辑器。

## 如何判断结果

| 领域 | 打开项目时看到的线索 | 需要进一步确认的内容 |
| --- | --- | --- |
| Node.js | mise、`.tool-versions`、`.nvmrc`、`.node-version`、`package.json` 中支持的版本声明 | 点「核对 Node.js」读取本机实例。不同版本范围没有交集时先核对声明 |
| Python | mise、`.tool-versions`、`.python-version`、`pyproject.toml` 中支持的声明 | 点「核对 Python」查看本机实例与已有虚拟环境 |
| 项目依赖 | 项目清单和锁文件名 | 有 `package.json` 与 `package-lock.json` 时，可进一步对比直接依赖。多种 Node 锁同时存在时先核对文件 |
| AI 配置 | 项目指令、MCP、Codex、Claude Code 或 Gemini CLI 配置文件名 | 点「查看 AI 配置」进入对应项目。体检不读取这些文件的内容 |
| 容器配置 | Compose、Dockerfile 或 Dev Container 文件名 | 点「查看本机容器」才会进入容器列表。发现文件不能证明某个容器属于该项目或服务正在运行 |

「待核对」表示找到了项目线索。本机版本、依赖安装情况、凭据和服务健康仍需核实。符号链接、不可读路径和无法解析的版本会提示核对文件。未发现支持的声明时，不推断项目无需该工具。停用[功能模块](./feature-modules.md)后，相应领域的本机信息标为「未采集」，仍可看到磁盘上的项目线索。

## 预览范围

点击「准备开发」或「重新预览」时，应用会重新读取磁盘声明。有未保存的编辑时会显示提醒，预览不会保存草稿。预览按领域列出可能复用的工具、需要检查的文件、潜在影响范围和授权要求。遇到冲突先提示核对文件，已停用的模块会标为「已跳过」。读取失败时会清除旧预览，可以重试。

打开预览时不运行仓库脚本、不安装依赖、不读写 AI 配置、不连接容器引擎，也不签发可执行的计划。选择某一行后才进入对应功能。工具安装、绑定、AI 配置分发、容器启停仍需分别确认。

## npm 依赖核对与首次安装

在「项目体检」或「准备开发」选择「核对 npm 依赖」。需要启用开发环境模块。本步按需读取锁文件和已安装包的清单，尚未启动 Node.js 或 npm。

| 当前目录 | 核对结果与可用操作 |
| --- | --- |
| 已有 `node_modules` | 比较直接依赖的包名和精确版本。发现差异时展开版本表。即使目录为空或只有部分依赖也保留原状 |
| 尚无 `node_modules` | 核对声明后选择本机 mise 中版本最高的匹配项，显示 Node.js 路径、npm 版本、下载源、写入范围及安装脚本提示。确认前可直接返回 |
| 链接、文件冲突、工具缺失或格式不支持 | 提示核对原因，无法安装时可返回预览继续其他步骤 |

核对支持单包 npm 项目的 `package-lock.json` v3、标准公共源与 SHA-512 校验记录。根清单的 `dependencies` 和 `devDependencies` 必须与锁文件一致，直接依赖要能解析为受支持的稳定版本。最多核对 256 个直接依赖、16,000 条包记录，锁文件上限 8 MiB。根清单的同伴或可选依赖、链接、Git 和私有源需手动核对。

首装入口适用于 macOS 与 Linux 的原生 mise 版本目录及其随附的 npm 10 或更高版本。Windows 只开放核对。未声明 Node.js 版本时也会展示实际选中的版本，由用户决定是否使用。工作区、项目 `.npmrc`、自定义覆盖规则、双锁文件和未保存的编辑会阻止安装。浏览器示例只展示版本一致或差异，不提供写入。

点击「确认下载并安装」后，应用在临时目录中核对工具版本，向 `registry.npmjs.org` 请求依赖，使用独立的用户目录和缓存。采用 [npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/) 并跳过安装脚本、审计和资助提示。脚本提示来自根清单的生命周期名称和[锁文件标志](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json/)，不会展示脚本正文。某些包依赖安装脚本才能构建。核对通过仅表示直接依赖版本匹配，尚未验证应用运行、间接依赖完整性、终端或 IDE。

执行中可取消。移入前再次核对版本、项目文件和工具。仅当目标仍不存在时才将整个依赖目录移入项目，跨文件系统时停止。提交完成后不会自动删除已安装的目录。中断或提示结果不明时，先重新核对磁盘状态。已有任务可以在任务列表查看，重启不会重放批准。

## 打开终端或 IDE

启用「开发环境」，在项目页或「准备开发」中点「打开终端或 IDE」。只有成功载入的项目才有入口。更改路径后先重新读取。此时尚未启动应用，编辑器里的草稿也不会被保存。

1. 核对实际目录。macOS 同时显示当前目录的 Git 分支和短提交号。再次打开时会与本次载入项目以来最近一次系统接收的请求对照，提醒分支或提交变化。重新读取、关闭或更换项目后清除这条记录。
2. 选择识别到的应用。macOS 检查系统终端及 `/Applications` 下的 VS Code、Cursor。没有可用应用或正在使用其他平台时，可复制目录手动打开。浏览器仅提供示例。
3. 确认后，Z.Env 将目录交给所选应用。**只打开信任的项目。** 终端可能运行启动脚本或目录钩子，编辑器可能加载扩展、工作区设置和自动任务。外部应用使用自己的环境，Z.Env 不注入版本、变量或凭据。
4. 系统回执仅说明已接收打开请求。在 macOS 的回执下可选择「核对 Node.js」或「核对 Python」，到目标窗口的项目根目录手动执行固定命令，并在两分钟内粘贴单行结果。应用把回传版本与本次重新读取的磁盘声明比较；目录不符、非稳定三段版本或过期结果不会用于比较。声明缺失、冲突或无法解析时不判定满足。

只在可信窗口和项目中执行命令。终端别名、版本管理器或 `NODE_OPTIONS` 可能加载额外代码。Z.Env 不替你运行命令或读取剪贴板，只处理你粘贴的结果。回传路径和版本可编辑，不是实际进程的认证凭证；VS Code 和 Cursor 仅核对集成终端，不代表扩展或调试器已生效。核对结果不写入配置或操作历史，关闭后清除。退出或停用模块不会关闭外部窗口。

Git 基线只读取项目根目录内的 `.git/HEAD`、对应的本地分支引用及必要时的 `packed-refs`，支持分离的 HEAD。不会运行 Git、遍历父目录或跟随指向其他位置的 `gitdir`。链接工作树、引用不可读或尚无提交时可能无法取得基线。读到的引用不证明工作区干净，也不核验对象库。不会把上次请求写入项目文件或操作历史。

## 开发会话

1. 在 macOS 上从已载入的项目发送打开请求。系统接收后，可在这次弹窗里点「登记开发会话」。只打开工具不会自动创建会话，登记也不会再次打开工具。登记须在本次打开计划的两分钟时限内完成，关闭弹窗后不能用上次请求补登。
2. 点「完成」回到项目页，查看登记时间、目录和最近一次请求。已登记的项目再次收到新的有效回执时，保留首次请求，更新最近一次的目标、时间和打开时的 Git 基线。基线不是当前工作区状态，回执不证明外部进程仍在运行。
3. 同一窗口内，按成功读取并经原生回执核对的实际目录区分项目。同名目录互不影响。切换时只显示当前项目，重新载入原目录可以找回它的摘要。输入框中的路径、未读取成功的目录和迟到的旧回执都不能更新摘要。
4. 「结束会话」只忘记当前项目的摘要，不影响其他项目或打开弹窗原有的「上次请求」提示。停用开发环境或退出应用会清空本窗口的全部会话。不会关闭外部应用或停止服务。

[会话摘要](../src/components/ProjectSession.tsx)不写入项目、操作历史或持久化存储，不保存授权、核对命令、粘贴的解释器路径和版本。它不登记服务资源，也不判断容器归属或健康状态。其他平台和浏览器示例无法登记。

## 接口与复查

原生 [`project_readiness`](../src-tauri/src/lib.rs) 接受项目绝对目录，保留[原始声明](../src-tauri/src/project_environment/readiness.rs)，并按本机模块设置生成[领域汇总](../src-tauri/src/project_environment/readiness/summary.rs)。`domains` 数组中每项包含 `domain`、`required`、`observed`、`status`、`evidence`、`scope` 和 `nextAction`。最后一项只表达界面导航或人工核对建议。[前端](../src/api/projectReadiness.ts)核对项目目录、领域完整性、模块状态及动作类型，拒绝混用不同项目或不同模块选择的结果。

[依赖计划](../src-tauri/src/operation_plan/project_npm.rs)使用 `project_npm_plan` 和 `project_npm_execute`。两者都受开发环境模块限制。首次安装计划有效期为两分钟，执行只接受一次性 ID。重新核对、退出核对页、停用开发环境或重启都会使未使用的批准失效。任务记录仅保存动作、步骤状态和结果，不存储锁文件、环境值或 npm 输出。

[打开工具](../src-tauri/src/operation_plan/project_launch.rs)由 `project_launch_plan` 返回可用目标及两分钟有效的一次性 ID。核对标准路径、应用标识（见 [Cursor 的应用标识说明](https://forum.cursor.com/t/cursor-bundle-identifier/779)）、应用目录、配置文件和可执行文件的元数据，不验证签名。`project_launch_execute` 只接受该 ID 与清单内的应用类型，执行前重新核对项目目录身份、可读取的 Git 基线和目标应用。关闭确认窗口会撤销待用请求。停用模块或退出应用会清空未使用的计划。系统调用使用固定的 `/usr/bin/open`，目录作为一个独立参数传递，不运行 Shell 命令。

运行时核对调用 [project_compare_runtime](../src-tauri/src/lib.rs)，只接收项目目录、工具与版本号。后端重新读取该目录的版本声明，核对文件在读取期间是否变化；不接收终端回传的可执行路径或原始粘贴内容，不启动解释器，不生成操作计划。

可在仓库根目录运行以下测试。

```sh
npm test -- src/components/ProjectReadiness.test.tsx src/components/ProjectNpmReview.test.tsx src/components/ProjectLaunch.test.tsx src/components/ProjectSession.test.tsx src/api/projectTargetRuntime.test.ts src/components/ProjectsView.test.tsx
cargo test --manifest-path src-tauri/Cargo.toml --lib operation_plan::project_launch
cargo test --manifest-path src-tauri/Cargo.toml --lib operation_plan::project_npm
cargo test --manifest-path src-tauri/Cargo.toml --lib project_environment::readiness
cargo test --manifest-path src-tauri/Cargo.toml --lib modules::tests
```

手工复查可在临时目录放入 `.nvmrc`、`package.json`、`pnpm-lock.yaml`、`.mcp.json` 和 `compose.yaml`。先仅启用 AI，检查未采集标记和预览中跳过的领域。再启用全部模块，将 `.nvmrc` 和 `package.json` 的 Node 版本设为不相容的两个主版本，并增加 `yarn.lock`。重新预览应提示两处冲突。只操作体检和预览时，核对项目文件前后内容一致，工具探针日志为空。

打开工具的隔离验收使用包含空格、中文、引号和 `$HOME` 的临时目录。在测试构建中将一个应用目标改为只记录收到的目录并立即退出的测试应用。确认前改动测试仓库的分支引用，应拒绝旧请求。重新核对并确认后，接收方应只收到原样目录。再次变更引用并打开确认窗口，应显示提交变化提醒。真实终端和编辑器内的目录、解释器与扩展加载情况需单独验证。
