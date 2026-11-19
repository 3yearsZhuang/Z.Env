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
