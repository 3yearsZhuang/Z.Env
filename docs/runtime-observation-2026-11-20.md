# 容器运行时只读观察（路线 A）

日期：2026-11-20（Asia/Shanghai）。状态：**只读观察层已实现，写操作未开放**。
本轮不引入自研容器引擎、不代理 VM、不改动任何引擎数据；只解决"这台机器上到底装了什么
容器运行时、它们现在什么状态、占多少磁盘"这个此前完全不可见的问题。

## 动因

Z.Env 原有能力覆盖运行时（Node/Python）、系统包管理器、服务与开发缓存，但容器这一整层是空白：
`src/data/packages.json` 里 `docker` 只是一条软件渠道映射，界面上没有任何地方能看出
本机装的是 OrbStack、Docker Desktop 还是 Podman，更看不出引擎是否在跑、有几台 Linux 机器。

另一方面，本机真实存在的 `orbstack-migration-backup/`（MySQL dump、MinIO 卷、CentOS 9 虚拟机导出）
说明"换机搬家"目前仍是纯手工 tar + dump。要把它纳入 Z.Env 的 snapshot 语义，
前提是先把容器运行时的现状读出来。

社区里没有"全平台 OrbStack"：OrbStack 本身仅 macOS（官方只发布 Apple Silicon / Intel 两个
macOS 构建），Windows 侧的对应基质是 WSL2，Linux 侧容器是原生的。因此本轮不追求
"再造一个 OrbStack"，而是把**观察**这一层打通，让三平台共用同一套只读契约。

## 范围与边界

做：

- 引擎探测：OrbStack（macOS）、Docker CLI、Podman；Windows 额外探测 WSL。
- Linux 机器清单：`orbctl list --format json`、`podman machine ls --format json`、
  `colima list --json`（macOS）、`wsl --list --verbose`（Windows）。
- Docker 上下文：`docker context ls --format '{{json .}}'`，含当前项与自报异常。
- 磁盘占用：OrbStack 数据目录，**按稀疏磁盘实际分配字节统计**（`st_blocks * 512`），
  不会把 8 TB 表观大小当成真实占用。
- 体检：`doctor` 新增 `container-runtime` 项。
- 界面：服务与缓存页新增「容器运行时」区块。

不做（有意）：

- 不启动/停止引擎、不创建/删除机器、不切换 context、不 prune。
- 不猜测未知字段。缺 `cpus` / `memory` 就是 `None`，不在界面上补 0。
- 不把"未安装容器运行时"当作环境缺陷。
- 不引入通用插件 SDK、不执行任意用户脚本。

## 状态语义

| 状态 | 含义 | 界面文案 |
| --- | --- | --- |
| `running` | 引擎 CLI 可用且守护进程应答 | 运行中 |
| `stopped` | CLI 存在但连不上引擎 | 未连接 |
| `unknown` | CLI 存在、状态读不出来（如 WSL 无"运行中"概念） | 状态未知 |
| `missing` | 本机没有该引擎 | 未安装 |

`unknown` 与 `stopped` **刻意区分**：前者是"读不到"，后者是"读到了、确实没起来"。
把两者混同会让用户误以为引擎挂了，因此前端 `engineStateView` 给它们不同色调，
并有单测锁定二者 tone 不相等。

机器状态（`MachineInfo.state`）则**原样透传引擎给出的词**，只对
`running` / `stopped` / `starting` / `stopping` / `unknown` 做中文映射，
其余（如 Podman 的 `Provisioning`）直接显示原文，不翻译、不猜。

## 实现

新增 `src-tauri/src/runtimes.rs`（约 830 行，含 14 项单测）：

- 全部解析器为**纯函数**：输入是真实 CLI 输出字符串，输出是结构体，不碰文件系统、不起进程。
- 单条探测命令 10 秒超时；引擎未启动时 CLI 偶发挂起，靠它兜底。
- 单引擎失败只影响它自己，不连坐其它引擎。
- `decode_wsl_text` 处理 `wsl --list --verbose` 的 UTF-16LE 输出。
- `allocated_size` 在 Unix 上用 `st_blocks`，非 Unix 回退到 `len()`。
- 磁盘统计有 120 000 条目预算，超出标记 `approx`（值为下限），复用 `caches.rs` 的既有约定。

接入点：

| 文件 | 改动 |
| --- | --- |
| `src-tauri/src/lib.rs` | 声明 `mod runtimes`；新增 `runtime_overview` 命令（`async`，避免冻结主线程） |
| `src-tauri/src/doctor.rs` | 新增 `check_container_runtime()`，固定排在末位；只读、`fixable: false` |
| `src/api.ts` | 新增 `RuntimeOverview` 等 5 个类型与 `runtimeOverview()` |
| `src/components/RuntimeSection.tsx` | 新区块（引擎/机器/上下文/占用/注意项） |
| `src/components/ServicesCachesView.tsx` | 挂载在「开发缓存」之后，独立 `useResource` |
| `src/components/ServicesCachesView.css` | 补 `.ops-item-icon-muted` 与 `.ops-subhead` |

前端独立维护自己的读取状态（独立的 `useResource`），因此容器运行时读取失败
**不会**影响服务或缓存区块，反之亦然。既有的「缓存读取失败不影响服务」测试
仍原样通过。

## 验证

自动：

- `cargo test`：410 项通过（新增 14 项 runtimes + 2 项 doctor）。
- `cargo clippy --all-targets -- -D warnings`：无警告。
- `cargo fmt --check`：通过。
- `npm test`：580 项通过（46 个文件；新增 `RuntimeSection.test.tsx` 9 项）。
- `npx tsc --noEmit`、`eslint`、`prettier --check`、`npm run build`：均通过。
- `npm run check:version` / `npm run check:docs`：通过。

真实环境比对（macOS，OrbStack 2.2.5）：

```
orbctl status            -> Running
orbctl version           -> Version: 2.2.5 (2020500)
docker --version         -> Docker version 29.8.2, build 7fc2dff
docker info (ServerVersion) -> 0 29.8.2
podman                   -> 未安装
```

上述输出与 `parse_orb_version` / `parse_docker_version` / 引擎状态判定的期望逐项一致；
`orb_machines_parse_real_output` 使用的 JSON 直接取自本机 `orbctl list --format json`。

未验证（明确保留）：

- **真实 WebView 内渲染**：本轮的组件测试是 jsdom，未在打包后的 Tauri 窗口里点过。
  该项与既有 Node/Python 面板的打包 IPC 验收处于同一未完成状态。
- **Windows / Linux 实机**：WSL 解析器与 Linux 下的引擎探测只有单测，
  没有实机证据。三平台 CI 会编译但不会跑真实引擎。
- **Podman / Colima 实机**：本机未安装，解析逻辑依据官方 JSON 字段，未与真实输出比对。
- 容器镜像/卷级别的用量与清理**未纳入**：本轮只统计引擎数据目录总量，
  没有 `docker system df`，也没有任何 prune 入口。

## 后续（未开工）

1. **受控写**：经 `operation_plan_v2` 增加 `Service` / `Machine` 目标类型，
   覆盖引擎启停、`machine create/delete`、context 切换。必须绑快照、指纹、
   单次消费与补偿，且只操作 Z.Env 有收据的对象。
2. **迁移意图**：把容器运行时纳入 `snapshot.rs` 的迁移语义（当前 snapshot 只含
   mise 工具 + 全局 env + brew）。这是"换机搬家"真正可用的前提。
3. **镜像/卷治理**：接入 `docker system df`，清理只走官方命令，沿用 `caches.rs` 的
   "绝无自带 rm"约定。
4. **权限边界**：macOS 的 `/var/run/docker.sock` 符号链接需要 admin、Windows 需 WSL2
   与管理员、Linux 需 docker 组或 rootless——这些必须在开写操作前先明确报错路径。

以上四项均未开始；本轮只交付只读观察层。

## 追加：快照容器层（同日第二轮）

第一轮只做了观察。这一轮把容器运行时纳入 `snapshot.rs` 的迁移语义，
但仍**不恢复任何东西**——只让"我这台机器上有哪些机器、引擎和 context"能随快照一起走。

### 设计

`Snapshot` 增加 `runtimes: SnapshotRuntimes` 字段，`#[serde(default)]`：

| 字段 | 内容 | 有意不含 |
| --- | --- | --- |
| `engines` | 已安装引擎名（OrbStack / Docker / Podman / WSL） | 版本号 |
| `machines` | 引擎、名称、发行版、OS 版本、架构、CPU、内存 | 运行状态、IP、磁盘大小 |
| `current_context` | 当前 Docker context 名 | endpoint 路径（换机后会变） |

排除运行期字段的理由：`state` / IP / 磁盘大小换机后没有意义，写进快照只会误导；
`memory_mib` 这类资源声明则属于可重建的意图，保留。

采集走 `snapshot_runtimes()`，它只做**存在性探测与清单读取**，不查运行状态、
不统计磁盘占用，因此比 `overview()` 轻，也不会因为引擎没启动而变慢。

### 向后兼容

- v2 早期快照没有 `[runtimes]` 段 → 解析为 `SnapshotRuntimes::default()`，照常可用。
- v1 旧格式同样填入空层，不猜测用户当时装了什么。
- 有单测锁定：`runtimes_layer_roundtrips_and_survives_omission`。

### 恢复语义

`restore()` **完全不碰**容器层。`merge_config` 不会写入任何容器相关内容
（有单测 `runtimes_layer_is_recorded_but_never_merged_into_config` 锁定），
且在恢复结果的报告末尾追加一句：

> 容器运行时未恢复（仅记录）：N 台机器、引擎 X；镜像、卷与机器需人工迁移

预览阶段的 `warnings` 也会加一条同样的说明，前端确认框再单独一行显示机器列表。
三处重复不是为了啰嗦，而是因为"以为搬完了"的代价远高于多读一行字。

### 校验

`validate_snapshot_runtimes` 拒绝：

- 未知引擎名（白名单四个）。
- 空机器名、超过 128 字符的机器名。
- 含 `/`、`\` 或控制字符的机器名——这些会成为后续操作的输入。

有单测 `runtimes_layer_rejects_unknown_engine_and_unsafe_machine_name` 覆盖，
包括 `../escape`、`a/b`、`a\b`、`bad\nname` 四种。

### 真实采集验证

本机（macOS，OrbStack 2.2.5）实采结果：

```toml
engines = ["OrbStack", "Docker"]
current_context = "orbstack"

[[machines]]  # centos9
distro = "centos"
os_release = "CentOS Stream 9"
cpus = 4
memory_mib = 4096

[[machines]]  # kali — 本机未设资源限制，故无 cpus/memory 字段
[[machines]]  # ubuntu — 同上
```

`kali` 与 `ubuntu` 缺少 `cpus` / `memory_mib` 是**真实情况**（这两台机器创建时没设限制），
解析器保持 `None` 而不是补 0，前端与快照都不出现假数据。

### 验证数字更新

- Rust：413 项通过（原 410 + 3 项 snapshot 新增）。
- 前端：581 项通过（原 580 + 1 项旧快照无容器层）。
- `clippy -D warnings`、`fmt --check`、`tsc`、`eslint`、`prettier`、`build` 均通过。

### 仍然没做

- 镜像与卷的迁移（需要 `docker save` / `orb` 导出，属路线 B）。
- 机器重建（`orb create` / `podman machine init`），属路线 B 且需要权限边界先定。
- 快照体积：容器层目前只存元数据，若将来存镜像清单需要重新评估 2 MiB 读取上限。

## 追加：context 切换作为路线 B 的第一个写操作

前两轮都是只读。这一轮首次开放容器相关的**写操作**，选 Docker context 切换，
因为它是唯一不创建、不删除任何实体的写：只改变"默认用哪个 endpoint"。

### 为什么不复用 inventory 计划

`StoredPlan` 的绑定字段（`target` / `context` / `config_stamp` / `files`）全部服务于
"某个 runtime 安装实例"。容器的 context 与安装实例无关，硬套会破坏清单语义，
也让 `InventoryTool` 这种二值枚举被迫承载不相干含义。因此：

- 新增独立 `OperationSubjectV2` 分支语义（`Action::SwitchContext`）。
- 计划独立存放在 `State.context_plans`，与工具计划互不干扰。
- 执行前重验的唯一依据是 `~/.docker/config.json` 的内容指纹——这正是该写操作
  真正依赖的状态，比任何间接证据都直接。

### 一个被真实测试推翻的设计

初版实现是"先手写 JSON 设置 `currentContext`，再调 `docker context use` 核对"。
隔离测试立刻暴露问题：`docker context use` 依赖 `contexts/` 目录里的端点元数据，
`DOCKER_CONFIG` 指向空目录时它必然失败——于是我的代码会触发回滚，
把**自己刚写好的、原本正确的**配置撤销掉。

更根本的问题是冗余：当 context 元数据存在时，`docker context use` 自己就会正确写入
`currentContext`（已实测确认）。所以正确设计是：

- **CLI 是唯一写入者**。
- 本应用只做：预检（目标存在、非当前、可用、配置指纹）→ 调 CLI → 验证 → 失败时回滚。
- 回滚也走 CLI（切回原 context），CLI 不可用时才退回到直接还原原文件内容。

`apply()` 因此降级为 `#[cfg(test)]`，只用于配置读写的单元测试，不再出现在生产路径。

### 安全边界

| 项 | 处置 |
| --- | --- |
| context 名 | 白名单 `[A-Za-z0-9-_.@]`，≤128 字符；拒绝 `/`、`\`、空格与控制字符 |
| argv | 由后端生成，前端不传任何命令参数；执行只提交 `planId` |
| 计划 | 单次消费、120 秒有效期、写锁互斥 |
| 配置并发 | 预览时记录 SHA-256，执行前逐字节重验；外部改动则 `Preconditions` 拒绝，不覆盖 |
| 目标可用性 | 目标 context 自报 error 时拒绝签发（切过去只会让后续命令失败） |
| 回滚 | CLI 回滚优先，失败退回原文件还原；两者都失败记 `BindingConflict` |

### 测试隔离事故（记录在案）

首版测试没有设置 `DOCKER_CONFIG`，`capture()` 直接读到了开发机真实的
`~/.docker/config.json` 并用 `atomic_write` 重写了它（同时生成 `.zenv-backup`）。

- 内容未损坏：五个键（`auths`/`credsStore`/`currentContext`/`features`/`plugins`）齐全，
  `currentContext` 仍为 `orbstack`，`docker context show` 正常。
- 文件的 mtime 与格式（`to_string_pretty` 规范化）被改变。
- 修复：所有测试用全局 `Mutex` 串行化并显式设置临时 `DOCKER_CONFIG`，
  `Drop` 时还原。修复后连续多次全量运行，真实配置 SHA-256 恒定不变（已验证）。

教训：涉及进程级环境变量与用户主目录的测试，隔离必须写在第一行，而不是等测试失败后补。

### 验证

- Rust：427 项通过（新增 9 项 `runtime_context` 单测 + 5 项计划测试，含一项真实 CLI 端到端）。
- 前端：586 项通过（新增 4 项切换交互）。
- `clippy -D warnings`、`fmt --check`、`tsc`、`eslint`、`prettier`、`build` 均通过。
- 真实 CLI 验证（隔离目录 + 复制真实 context 元数据）：
  `default → orbstack → default` 往返成功，真实 `~/.docker/config.json` 全程未变。

### 仍然没做

- 启停引擎、创建/删除机器、镜像与卷迁移：都需要各自的权限边界与更重的补偿设计。
- 打包 WebView 内的真实点击：本轮前端只有 jsdom 测试。
- Windows / Linux 实机：路径与权限语义不同（Windows 需 `%USERPROFILE%\.docker`，
  Linux 可能用 rootless socket），未验证。

## 追加：打包 WebView 实机点击验证（本轮发现的缺陷最多）

前几轮只有 jsdom 测试。这一轮在**真实打包应用**里用 macOS 辅助功能树
（`AXEnhancedUserInterface` + `AXPress`）真实点了按钮，配置与上下文元数据
全部指向临时目录，真实 `~/.docker/config.json` 全程未变（SHA-256 恒定）。

### 缺陷 1（安全）：`window.confirm` 在打包应用里根本不显示

点击"切换"后，配置立刻被改写——用户没有看到任何确认框。

原因在 wry 0.57 的 `WryWebViewUIDelegate`：它只实现了
`windowWillClose`、打开文件面板、媒体捕获权限三项，**没有实现
`runJavaScriptConfirmPanel`**。WebKit 对未实现的 confirm 静默按"确定"返回 true。

这不是我这一处的问题：项目里原有 3 处 `window.confirm`（快照恢复、预设覆盖、
预设导入）同样失效，其中快照恢复是破坏性操作。

修复：新增 `src/lib/confirm.ts`，改用 Tauri dialog 插件的 `ask()`——真正的原生
对话框。4 处全部替换。实测确认：原生 sheet 弹出、按钮为"取消/执行"，点"取消"
后配置一字节未变。

### 缺陷 2（正确性）：预检步骤被记成 `skipped`

journal 记录显示 `preflight: skipped`。原因是我在预检之后才创建记录，预检步骤
从未被标记为完成。修复：记录创建时预检已是完成态。已加回归断言。

### 缺陷 3（正确性）：切换成功后界面不刷新

`default` 仍标着"当前"，`orbstack` 仍显示"切换"按钮。原因是我给
`RuntimeSection` 加了 `onSwitched` 参数，但 `ServicesCachesView` 调用处没传。

修复后补了一条集成测试，并**验证了它确实能抓住这个缺陷**（临时移除接线 → 测试失败；
恢复 → 通过）。这类"忘记接线"的缺陷，只有跨组件断言才抓得住。

### 缺陷 4（环境）：同时存在新旧两个应用副本

`/Applications/Z.Env.app` 是 10 月 3 日的旧版，而 `open -b` 按 bundle id 激活它，
导致多次截图看到的是旧版本、点击落在后台窗口上，浪费了不少排查时间。

处置：旧版移入废纸篓（`~/.Trash/Z.Env-old-2025-10-03.app`，可恢复），
`lsregister -u` 清理指向已删除路径的陈旧注册，只保留仓库构建出的那个副本。

### 测试隔离第二次事故

首版用 `std::env::set_var("DOCKER_CONFIG", ...)` 做隔离，但并行测试中改进程环境
是未定义行为，且我的 `preview` 仍用 `capture()` 读真实路径——于是端到端测试
把 `docker context use orbstack` 打到了真实配置上（内容未变，但等于又一次碰到用户文件）。

修复：完全不再改进程环境。改为

- `capture_at(path)` / `current_context_at(path)` 显式路径；
- `OperationPlanService::set_context_config(path)` 注入；
- `docker(snapshot)` 让 CLI 也指向同一份配置（生产同样受益：校验与写入必然是同一文件）；
- 端到端测试断言 `plan.configuration.path == 注入路径`，这条断言会先于任何写入失败。

### 验证结果

在打包应用里完整走通：原生确认框 → 取消（无写入）→ 再次点击 → 执行
→ `currentContext` 变为 orbstack → 界面"当前"标记跟着移动 → journal 记录
`switchContext / completed / contextSwitched`，三步全为 `completed`。
