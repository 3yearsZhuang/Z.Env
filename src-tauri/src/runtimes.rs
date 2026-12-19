//! 容器运行时只读观察：引擎是否存在/运行、Linux 机器清单、Docker 上下文与数据占用。
//! 本模块只探测与展示，不启动或停止引擎、不创建或删除机器、不切换 context；
//! 任何写操作都必须另行经 operation_plan 签发。解析均为纯函数，便于单测。
use serde::{Deserialize, Serialize};
use std::path::Path;
#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::time::Duration;

/// 单条探测命令的上限；引擎未启动时 CLI 偶发挂起，靠它兜底。
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// 数据目录体积统计的条目预算，超出即标记为下限值。
#[cfg(any(target_os = "macos", all(test, unix)))]
const SIZE_BUDGET: usize = 120_000;

/// 引擎运行状态。Missing 表示本机没有该引擎；Unknown 表示装了但状态读不出来
/// （例如引擎 CLI 存在却在报错），二者都不等同于"已停止"。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineState {
    Running,
    Stopped,
    #[cfg(any(target_os = "macos", windows, test))]
    Unknown,
    Missing,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    /// 稳定标识，前端据此选中条目（orbstack / docker / podman / colima / wsl）。
    pub id: String,
    pub name: String,
    /// 只读说明该引擎对容器镜像的兼容口径，不据此推断任何执行能力。
    pub kind: String,
    pub present: bool,
    pub state: EngineState,
    pub version: Option<String>,
    /// 一句人话现状，例如"已安装但未运行"。
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineInfo {
    /// 机器来自哪个引擎，避免同名机器混淆。
    pub engine: String,
    pub name: String,
    pub distro: Option<String>,
    pub os_release: Option<String>,
    pub arch: Option<String>,
    /// 原样透传引擎给出的状态词，不猜 running/stopped 之外的语义。
    pub state: String,
    pub cpus: Option<u32>,
    pub memory_mib: Option<u64>,
    pub isolated: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    pub name: String,
    pub endpoint: String,
    pub current: bool,
    /// 非空表示该上下文自报异常（例如引擎未启动）。
    pub error: Option<String>,
}

/// 引擎数据目录的磁盘占用。稀疏磁盘镜像按实际分配字节统计，
/// 因此不会把 8 TB 的表观大小当成真实占用。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub engine: String,
    pub path: String,
    pub size_bytes: u64,
    /// 因条目预算提前截断，size_bytes 为下限值。
    pub approx: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum MachineCoverage {
    ReportedEmpty,
    ReportedRows,
    Unavailable,
    Invalid,
}

#[derive(Debug, Clone, Serialize)]
struct MachineReport {
    provider: &'static str,
    coverage: MachineCoverage,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeOverview {
    pub engines: Vec<EngineInfo>,
    pub machines: Vec<MachineInfo>,
    machine_reports: Vec<MachineReport>,
    pub contexts: Vec<ContextInfo>,
    pub storage: Vec<StorageInfo>,
    /// 平台边界与未知项说明，前端原样展示，不折叠成"正常"。
    pub notes: Vec<String>,
}

/// 聚合本机容器运行时现状。各引擎相互独立：单个失败只影响它自己。
pub fn overview() -> RuntimeOverview {
    let mut out = RuntimeOverview::default();

    #[cfg(target_os = "macos")]
    {
        out.engines.push(orbstack_engine());
        machine_report(
            &mut out,
            "OrbStack",
            "orbctl",
            &["list", "--format", "json"],
            parse_orb_machines,
        );
        out.storage.extend(orbstack_storage());
        machine_report(
            &mut out,
            "Colima",
            "colima",
            &["list", "--json"],
            parse_colima_machines,
        );
    }

    out.engines.push(docker_engine());
    out.contexts = docker_contexts();

    out.engines.push(podman_engine());
    machine_report(
        &mut out,
        "Podman",
        "podman",
        &["machine", "ls", "--format", "json"],
        parse_podman_machines,
    );

    #[cfg(windows)]
    {
        out.engines.push(wsl_engine());
        out.machines.extend(wsl_machines());
    }

    if out.engines.iter().all(|e| !e.present) {
        out.notes.push(
            "未检测到容器运行时。可安装 OrbStack（macOS）、Podman Desktop 或 Docker Desktop 后回来刷新。"
                .into(),
        );
    }
    out.notes.push(
        "这里只读取现状：启动引擎、创建或删除机器、切换 context 均需另行走操作计划确认。".into(),
    );
    out
}

/// OrbStack 仅在 macOS 上存在；版本取 `orbctl version` 的 Version 行。
#[cfg(target_os = "macos")]
fn orbstack_engine() -> EngineInfo {
    let version = probe_stdout("orbctl", &["version"]).and_then(|t| parse_orb_version(&t));
    let present = version.is_some() || command_exists("orbctl");
    let state = match probe_stdout("orbctl", &["status"]) {
        Some(text) => match text.trim() {
            "Running" => EngineState::Running,
            "Stopped" => EngineState::Stopped,
            _ => EngineState::Unknown,
        },
        None if present => EngineState::Unknown,
        None => EngineState::Missing,
    };
    EngineInfo {
        id: "orbstack".into(),
        name: "OrbStack".into(),
        kind: "Docker 兼容 + Linux 机器（仅 macOS）".into(),
        present,
        state,
        version,
        detail: engine_detail("OrbStack", present, state),
    }
}

fn docker_engine() -> EngineInfo {
    let version = probe_stdout("docker", &["--version"]).and_then(|t| parse_docker_version(&t));
    let present = version.is_some() || command_exists("docker");
    // docker 客户端存在不代表守护进程可用；`docker info` 成功才算运行中。
    let state = if !present {
        EngineState::Missing
    } else if probe_stdout("docker", &["info", "--format", "{{.ServerVersion}}"]).is_some() {
        EngineState::Running
    } else {
        // 客户端可用但连不上守护进程：既可能是引擎停了，也可能是 context 指向失效。
        EngineState::Stopped
    };
    EngineInfo {
        id: "docker".into(),
        name: "Docker CLI".into(),
        kind: "Docker 客户端 + 当前 context 指向的引擎".into(),
        present,
        state,
        version,
        detail: engine_detail("Docker CLI", present, state),
    }
}

fn podman_engine() -> EngineInfo {
    let version = probe_stdout("podman", &["--version"]).and_then(|t| parse_podman_version(&t));
    let present = version.is_some() || command_exists("podman");
    let state = if !present {
        EngineState::Missing
    } else if probe_stdout("podman", &["info", "--format", "{{.Version.Version}}"]).is_some() {
        EngineState::Running
    } else {
        EngineState::Stopped
    };
    EngineInfo {
        id: "podman".into(),
        name: "Podman".into(),
        kind: "无守护进程的 OCI 引擎".into(),
        present,
        state,
        version,
        detail: engine_detail("Podman", present, state),
    }
}

#[cfg(windows)]
fn wsl_engine() -> EngineInfo {
    let present = command_exists("wsl");
    let version = present
        .then(|| probe_stdout("wsl", &["--version"]))
        .flatten()
        .and_then(|t| parse_wsl_version(&t));
    let state = if !present {
        EngineState::Missing
    } else {
        // WSL 没有"运行中"这个概念，只有发行版在跑；引擎层记为 Unknown 更诚实。
        EngineState::Unknown
    };
    EngineInfo {
        id: "wsl".into(),
        name: "WSL".into(),
        kind: "Windows 上的 Linux 发行版宿主（容器引擎的常见底座）".into(),
        present,
        state,
        version,
        detail: if present {
            "WSL 已安装；发行版状态见下方机器列表".into()
        } else {
            "未检测到 WSL".into()
        },
    }
}

fn engine_detail(name: &str, present: bool, state: EngineState) -> String {
    if !present {
        return format!("未检测到 {name}");
    }
    match state {
        EngineState::Running => format!("{name} 正在运行"),
        EngineState::Stopped => format!("{name} 已安装但未连接，命令会失败直到引擎启动"),
        #[cfg(any(target_os = "macos", windows, test))]
        EngineState::Unknown => format!("{name} 已安装，但运行状态读取失败"),
        EngineState::Missing => format!("未检测到 {name}"),
    }
}

/// OrbStack 数据目录；稀疏磁盘镜像按实际分配字节统计，避免上报 8 TB 表观值。
#[cfg(target_os = "macos")]
fn orbstack_storage() -> Vec<StorageInfo> {
    let Some(home) = home_dir() else {
        return Vec::new();
    };
    let path = home.join("Library/Group Containers/HUAQ24HBR6.dev.orbstack/data");
    if !path.exists() {
        return Vec::new();
    }
    let mut budget = SIZE_BUDGET;
    let (size_bytes, approx) = allocated_size(&path, &mut budget);
    vec![StorageInfo {
        engine: "OrbStack".into(),
        path: path.display().to_string(),
        size_bytes,
        approx,
    }]
}

fn classify_machine_report(
    stdout: &[u8],
    parse: fn(&str) -> Vec<MachineInfo>,
) -> (MachineCoverage, Vec<MachineInfo>) {
    if stdout.len() > 256 * 1024 {
        return (MachineCoverage::Invalid, Vec::new());
    }
    let Some((text, count)) = std::str::from_utf8(stdout).ok().and_then(|text| {
        let value = serde_json::from_str::<serde_json::Value>(text).ok()?;
        Some((text, value.as_array()?.len()))
    }) else {
        return (MachineCoverage::Invalid, Vec::new());
    };
    let rows = parse(text);
    let mut names = std::collections::HashSet::new();
    let coverage = if rows.len() != count || !rows.iter().all(|row| names.insert(row.name.as_str()))
    {
        MachineCoverage::Invalid
    } else if rows.is_empty() {
        MachineCoverage::ReportedEmpty
    } else {
        MachineCoverage::ReportedRows
    };
    (coverage, rows)
}

#[test]
fn machine_report_coverage_never_counts_skipped_rows_as_complete() {
    for (body, expected, count) in [
        (&b"[]"[..], MachineCoverage::ReportedEmpty, 0),
        (&br#"[{"Name":"vm"}]"#[..], MachineCoverage::ReportedRows, 1),
        (&br#"[{"Name":"vm"},{}]"#[..], MachineCoverage::Invalid, 1),
        (
            &br#"[{"Name":"vm"},{"Name":"vm"}]"#[..],
            MachineCoverage::Invalid,
            2,
        ),
        (&b"null"[..], MachineCoverage::Invalid, 0),
        (&[0xff][..], MachineCoverage::Invalid, 0),
    ] {
        let (coverage, rows) = classify_machine_report(body, parse_podman_machines);
        assert_eq!((coverage, rows.len()), (expected, count));
    }
}

fn machine_report(
    overview: &mut RuntimeOverview,
    provider: &'static str,
    program: &str,
    args: &[&str],
    parse: fn(&str) -> Vec<MachineInfo>,
) {
    let (coverage, rows) = match crate::process::output(
        std::process::Command::new(program).args(args),
        PROBE_TIMEOUT,
    ) {
        Ok(out) if out.status.success() && out.stderr.iter().all(u8::is_ascii_whitespace) => {
            classify_machine_report(&out.stdout, parse)
        }
        _ => (MachineCoverage::Unavailable, Vec::new()),
    };
    overview
        .machine_reports
        .push(MachineReport { provider, coverage });
    overview.machines.extend(rows);
}

fn podman_machines() -> Vec<MachineInfo> {
    probe_stdout("podman", &["machine", "ls", "--format", "json"])
        .map(|text| parse_podman_machines(&text))
        .unwrap_or_default()
}

/// OrbStack 机器清单单独成函数，供 overview 与快照采集共用。
#[cfg(target_os = "macos")]
fn orb_machines() -> Vec<MachineInfo> {
    probe_stdout("orbctl", &["list", "--format", "json"])
        .map(|text| parse_orb_machines(&text))
        .unwrap_or_default()
}

/// Docker context 单独成函数，供 overview、快照采集与 context 切换计划共用。
pub(crate) fn docker_contexts() -> Vec<ContextInfo> {
    docker_contexts_in(None)
}

/// 指定 Docker 配置目录时，CLI 会读那份配置里的 context 列表。
/// context 切换计划用它保证"预览看到的"与"执行写入的"是同一份配置。
pub(crate) fn docker_contexts_in(config_dir: Option<&Path>) -> Vec<ContextInfo> {
    let mut command = std::process::Command::new("docker");
    command.args(["context", "ls", "--format", "{{json .}}"]);
    if let Some(dir) = config_dir {
        command.env("DOCKER_CONFIG", dir);
    }
    probe_command_stdout(command)
        .map(|text| parse_docker_contexts(&text))
        .unwrap_or_default()
}

// ---------- 快照清单：只记录"声明"，不探测运行状态 ----------

/// 快照里的单台机器。只保留可重建的声明字段，刻意不含 IP、运行状态与磁盘大小——
/// 那些是运行期观测，换机后没有意义，写进快照只会误导。
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotMachine {
    pub engine: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distro: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os_release: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cpus: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_mib: Option<u64>,
}

/// 快照里的容器运行时层。**只用于记录与预览，恢复时不重建任何东西**：
/// 机器创建、镜像与卷迁移都需要显式操作计划，本轮不做。
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotRuntimes {
    /// 用户停用容器模块时显式记录，区别于读取成功但清单为空。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub skipped: bool,
    /// 已安装引擎的名字（OrbStack / Docker / Podman / WSL）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub engines: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub machines: Vec<SnapshotMachine>,
    /// 当前 Docker context 名；换机后建议重设而非照搬。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_context: Option<String>,
}

impl SnapshotRuntimes {
    pub fn is_empty(&self) -> bool {
        self.engines.is_empty() && self.machines.is_empty() && self.current_context.is_none()
    }
}

/// 采集快照用的容器运行时声明。只做存在性探测与清单读取，不查运行状态、
/// 不读磁盘占用，因此比 `overview()` 轻，也不会因引擎未启动而变慢。
pub fn snapshot_runtimes() -> SnapshotRuntimes {
    let mut engines: Vec<String> = Vec::new();
    let mut machines: Vec<SnapshotMachine> = Vec::new();

    #[cfg(target_os = "macos")]
    if command_exists("orbctl") {
        engines.push("OrbStack".into());
        machines.extend(orb_machines().into_iter().filter_map(to_snapshot_machine));
    }

    if command_exists("docker") {
        engines.push("Docker".into());
    }
    if command_exists("podman") {
        engines.push("Podman".into());
        machines.extend(
            podman_machines()
                .into_iter()
                .filter_map(to_snapshot_machine),
        );
    }
    #[cfg(windows)]
    if command_exists("wsl") {
        engines.push("WSL".into());
        machines.extend(wsl_machines().into_iter().filter_map(to_snapshot_machine));
    }

    let current_context = docker_contexts()
        .into_iter()
        .find(|context| context.current)
        .map(|context| context.name);

    SnapshotRuntimes {
        skipped: false,
        engines,
        machines,
        current_context,
    }
}

/// 把观测到的机器裁剪成快照声明：丢掉运行状态与任何非声明字段。
fn to_snapshot_machine(machine: MachineInfo) -> Option<SnapshotMachine> {
    if machine.name.is_empty() {
        return None;
    }
    Some(SnapshotMachine {
        engine: machine.engine,
        name: machine.name,
        distro: machine.distro,
        os_release: machine.os_release,
        arch: machine.arch,
        cpus: machine.cpus,
        memory_mib: machine.memory_mib,
    })
}

/// 校验快照里的运行时声明：只允许已知引擎，名字不能是任意串，防止把快照当脚本用。
pub fn validate_snapshot_runtimes(runtimes: &SnapshotRuntimes) -> Result<(), String> {
    if runtimes.skipped && !runtimes.is_empty() {
        return Err("未采集的容器层不能同时包含运行时声明".into());
    }
    const ENGINES: [&str; 4] = ["OrbStack", "Docker", "Podman", "WSL"];
    for engine in &runtimes.engines {
        if !ENGINES.contains(&engine.as_str()) {
            return Err(format!("未知的容器引擎：{engine}"));
        }
    }
    for machine in &runtimes.machines {
        if !ENGINES.contains(&machine.engine.as_str()) {
            return Err(format!("机器 {} 的引擎未知", machine.name));
        }
        if machine.name.is_empty() || machine.name.len() > 128 {
            return Err("机器名无效".into());
        }
        // 机器名会成为后续操作的输入，拒绝路径分隔与控制字符。
        if machine
            .name
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
        {
            return Err(format!("机器名含非法字符：{}", machine.name));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn wsl_machines() -> Vec<MachineInfo> {
    // `wsl -l -v` 输出 UTF-16LE，必须先从原始字节解码。
    probe_raw("wsl", &["--list", "--verbose"])
        .map(|bytes| parse_wsl_machines(&decode_wsl_text(&bytes)))
        .unwrap_or_default()
}

// ---------- 解析：全部纯函数，输入即真实 CLI 输出 ----------

/// 解析 `orbctl list --format json`。字段缺失时保持 None，不用猜测值填充。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_orb_machines(json: &str) -> Vec<MachineInfo> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            // 空名或空白名的条目无法定位，跳过而不是给个占位名。
            item.as_object()?;
            let name = text_at(Some(item), "name")?;
            let image = item.get("image");
            let os_release = item.get("os_release");
            let config = item.get("config");
            Some(MachineInfo {
                engine: "OrbStack".into(),
                name,
                distro: text_at(image, "distro"),
                os_release: text_at(os_release, "pretty_name"),
                arch: text_at(image, "arch"),
                state: text_at(Some(item), "state").unwrap_or_else(|| "unknown".into()),
                cpus: number_at(config, "cpu_limit").and_then(|n| u32::try_from(n).ok()),
                memory_mib: number_at(config, "memory_limit_mib"),
                isolated: config
                    .and_then(|c| c.get("isolated"))
                    .and_then(serde_json::Value::as_bool),
            })
        })
        .collect()
}

/// `orbctl version` 形如 `Version: 2.2.5 (2020500)`；只取版本号本身。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_orb_version(text: &str) -> Option<String> {
    let line = text.lines().find(|l| l.starts_with("Version:"))?;
    let version = line.trim_start_matches("Version:").trim();
    let version = version.split_whitespace().next()?;
    (!version.is_empty()).then(|| version.to_string())
}

/// `docker --version` 形如 `Docker version 29.8.2, build 7fc2dff`。
fn parse_docker_version(text: &str) -> Option<String> {
    let rest = text.trim().strip_prefix("Docker version ")?;
    let version = rest.split(',').next()?.trim();
    (!version.is_empty()).then(|| version.to_string())
}

/// `podman --version` 形如 `podman version 5.4.1`。
fn parse_podman_version(text: &str) -> Option<String> {
    let rest = text.trim().strip_prefix("podman version ")?;
    let version = rest.split_whitespace().next()?;
    (!version.is_empty()).then(|| version.to_string())
}

/// `wsl --version` 是键值行；取 WSL 版本那一行。
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_wsl_version(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        key.trim()
            .eq_ignore_ascii_case("WSL version")
            .then(|| value.trim().to_string())
            .filter(|v| !v.is_empty())
    })
}

/// 解析 `docker context ls --format '{{json .}}'`：每行一个 JSON 对象。
pub(crate) fn parse_docker_contexts(text: &str) -> Vec<ContextInfo> {
    text.lines()
        .filter_map(|line| {
            let value: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
            let obj = value.as_object()?;
            let name = obj.get("Name")?.as_str()?.to_string();
            let endpoint = obj
                .get("DockerEndpoint")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_string();
            let current = obj
                .get("Current")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            let error = obj
                .get("Error")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|e| !e.is_empty())
                .map(str::to_string);
            Some(ContextInfo {
                name,
                endpoint,
                current,
                error,
            })
        })
        .collect()
}

/// 解析 `podman machine ls --format json`。不同版本字段名不一致（State / Running），
/// 二者都读，都不在时记为 unknown。
fn parse_podman_machines(json: &str) -> Vec<MachineInfo> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let obj = item.as_object()?;
            let name = text_at(Some(item), "Name").or_else(|| text_at(Some(item), "NameRaw"))?;
            let state = text_at(Some(item), "State")
                .or_else(|| text_at(Some(item), "Status"))
                .or_else(|| {
                    obj.get("Running")
                        .and_then(serde_json::Value::as_bool)
                        .map(|running| if running { "running" } else { "stopped" }.to_string())
                })
                .unwrap_or_else(|| "unknown".into());
            Some(MachineInfo {
                engine: "Podman".into(),
                name,
                distro: text_at(Some(item), "VMType"),
                os_release: None,
                arch: text_at(Some(item), "Arch"),
                state,
                cpus: number_at(Some(item), "CPUs").and_then(|n| u32::try_from(n).ok()),
                memory_mib: number_at(Some(item), "Memory"),
                isolated: None,
            })
        })
        .collect()
}

/// 解析 `colima list --json`。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_colima_machines(json: &str) -> Vec<MachineInfo> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    let Some(items) = value.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            // 非对象条目直接跳过，避免把脏输出当机器。
            item.as_object()?;
            let name = text_at(Some(item), "name")?;
            Some(MachineInfo {
                engine: "Colima".into(),
                name,
                distro: None,
                os_release: None,
                arch: text_at(Some(item), "arch"),
                state: text_at(Some(item), "status").unwrap_or_else(|| "unknown".into()),
                cpus: number_at(Some(item), "cpus").and_then(|n| u32::try_from(n).ok()),
                memory_mib: number_at(Some(item), "memory"),
                isolated: None,
            })
        })
        .collect()
}

/// 解析 `wsl --list --verbose`（已从 UTF-16 解码）。首行是标题，`*` 标记默认发行版。
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_wsl_machines(text: &str) -> Vec<MachineInfo> {
    text.lines()
        .skip_while(|line| {
            let t = line.trim();
            t.is_empty() || t.contains("NAME") || t.contains("名称")
        })
        .filter_map(|line| {
            let trimmed = line.trim_start_matches('*').trim();
            // 名称可能含空格；状态与版本固定是最后两个 token。逐字符切分会把连续空格
            // 当成空 token，因此必须按空白整体切分再回拼名称。
            let tokens: Vec<&str> = trimmed.split_whitespace().collect();
            if tokens.len() < 3 {
                return None;
            }
            let version = tokens[tokens.len() - 1];
            let state = tokens[tokens.len() - 2];
            let name = tokens[..tokens.len() - 2].join(" ");
            Some(MachineInfo {
                engine: "WSL".into(),
                name,
                distro: Some(version.to_string()),
                os_release: None,
                arch: None,
                state: state.to_lowercase(),
                cpus: None,
                memory_mib: None,
                isolated: None,
            })
        })
        .collect()
}

// ---------- 工具函数 ----------

fn text_at(value: Option<&serde_json::Value>, key: &str) -> Option<String> {
    value?
        .get(key)?
        .as_str()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
}

fn number_at(value: Option<&serde_json::Value>, key: &str) -> Option<u64> {
    value?.get(key)?.as_u64()
}

#[cfg(target_os = "macos")]
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// 运行探测命令取 stdout；命令缺失、失败或超时都返回 None，由调用方决定如何表达未知。
fn probe_stdout(prog: &str, args: &[&str]) -> Option<String> {
    let out =
        crate::process::output(std::process::Command::new(prog).args(args), PROBE_TIMEOUT).ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).to_string())
}

/// 直接跑一条已构造好的命令；与 probe_stdout 同口径（成功才返回 stdout）。
fn probe_command_stdout(mut command: std::process::Command) -> Option<String> {
    let out = crate::process::output(&mut command, PROBE_TIMEOUT).ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).to_string())
}

#[cfg(windows)]
fn probe_raw(prog: &str, args: &[&str]) -> Option<Vec<u8>> {
    let out =
        crate::process::output(std::process::Command::new(prog).args(args), PROBE_TIMEOUT).ok()?;
    out.status.success().then_some(out.stdout)
}

/// 命令是否存在于 PATH（不执行它，只查文件）。
fn command_exists(prog: &str) -> bool {
    let sep = if cfg!(windows) { ';' } else { ':' };
    let exts: Vec<&str> = if cfg!(windows) {
        vec!["", ".exe", ".cmd", ".bat"]
    } else {
        vec![""]
    };
    let Ok(path) = std::env::var("PATH") else {
        return false;
    };
    for dir in path.split(sep).filter(|d| !d.is_empty()) {
        for ext in &exts {
            if Path::new(dir).join(format!("{prog}{ext}")).is_file() {
                return true;
            }
        }
    }
    false
}

/// WSL 的 `--list --verbose` 输出是 UTF-16LE；含大量 NUL 字节时按 UTF-16 解码。
#[cfg_attr(not(windows), allow(dead_code))]
fn decode_wsl_text(bytes: &[u8]) -> String {
    let has_nul = bytes.iter().take(64).any(|b| *b == 0);
    if !has_nul {
        return String::from_utf8_lossy(bytes).to_string();
    }
    // 尾部奇数字节不构成完整码元，按 UTF-16 规则丢弃。
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .collect();
    String::from_utf16_lossy(&units)
}

/// 递归统计实际分配字节数：稀疏镜像按块数计，不按表观长度。
#[cfg(any(target_os = "macos", all(unix, test)))]
fn allocated_size(dir: &Path, budget: &mut usize) -> (u64, bool) {
    use std::os::unix::fs::MetadataExt;
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (0, false);
    };
    let mut total = 0u64;
    let mut approx = false;
    for entry in entries.flatten() {
        if *budget == 0 {
            return (total, true);
        }
        *budget -= 1;
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            let (size, truncated) = allocated_size(&entry.path(), budget);
            total += size;
            approx = approx || truncated;
        } else if let Ok(meta) = entry.metadata() {
            total += meta.blocks() * 512;
        }
    }
    (total, approx)
}

#[cfg(all(not(unix), test))]
fn allocated_size(dir: &Path, budget: &mut usize) -> (u64, bool) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (0, false);
    };
    let mut total = 0u64;
    let mut approx = false;
    for entry in entries.flatten() {
        if *budget == 0 {
            return (total, true);
        }
        *budget -= 1;
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            let (size, truncated) = allocated_size(&entry.path(), budget);
            total += size;
            approx = approx || truncated;
        } else if let Ok(meta) = entry.metadata() {
            total += meta.len();
        }
    }
    (total, approx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orb_machines_parse_real_output() {
        // 取自本机 orbctl list --format json 的真实结构。
        let json = r#"[
          {
            "id": "01M7TMKVVSTA0E2ADASPP24M22",
            "name": "centos9",
            "image": {"distro": "centos", "version": "9-Stream", "arch": "arm64"},
            "config": {"isolated": false, "memory_limit_mib": 4096, "cpu_limit": 4},
            "os_release": {"name": "CentOS Stream", "pretty_name": "CentOS Stream 9"},
            "builtin": false,
            "state": "stopped"
          },
          {
            "name": "kali",
            "image": {"distro": "kali", "arch": "arm64"},
            "config": {"isolated": true},
            "state": "running"
          }
        ]"#;
        let machines = parse_orb_machines(json);
        assert_eq!(machines.len(), 2);
        assert_eq!(machines[0].name, "centos9");
        assert_eq!(machines[0].engine, "OrbStack");
        assert_eq!(machines[0].distro.as_deref(), Some("centos"));
        assert_eq!(machines[0].os_release.as_deref(), Some("CentOS Stream 9"));
        assert_eq!(machines[0].cpus, Some(4));
        assert_eq!(machines[0].memory_mib, Some(4096));
        assert_eq!(machines[0].isolated, Some(false));
        assert_eq!(machines[1].state, "running");
        assert_eq!(machines[1].isolated, Some(true));
        // 缺字段保持 None，不猜。
        assert_eq!(machines[1].cpus, None);
        assert_eq!(machines[1].os_release, None);
    }

    #[test]
    fn orb_machines_reject_garbage_and_skip_nameless() {
        assert!(parse_orb_machines("not json").is_empty());
        assert!(parse_orb_machines("{\"a\":1}").is_empty());
        assert!(parse_orb_machines(r#"[{"id":"x"},{"name":""}]"#).is_empty());
    }

    #[test]
    fn orb_version_takes_number_only() {
        let text =
            "Version: 2.2.5 (2020500)\nCommit: bf842321f95fc3ca7cda3227bf0cd41cb188c471 (v2.2.5)\n";
        assert_eq!(parse_orb_version(text).as_deref(), Some("2.2.5"));
        assert_eq!(parse_orb_version("Commit: abc"), None);
        assert_eq!(parse_orb_version("Version: "), None);
    }

    #[test]
    fn docker_and_podman_versions_parse() {
        assert_eq!(
            parse_docker_version("Docker version 29.8.2, build 7fc2dff\n").as_deref(),
            Some("29.8.2")
        );
        assert_eq!(parse_docker_version("podman version 5.4.1"), None);
        assert_eq!(
            parse_podman_version("podman version 5.4.1\n").as_deref(),
            Some("5.4.1")
        );
        assert_eq!(parse_podman_version(""), None);
    }

    #[test]
    fn docker_contexts_parse_jsonl_and_keep_current_flag() {
        let text = concat!(
            r#"{"Current":false,"Description":"Current DOCKER_HOST based configuration","DockerEndpoint":"unix:///var/run/docker.sock","Error":"","Name":"default"}"#,
            "\n",
            r#"{"Current":true,"Description":"OrbStack","DockerEndpoint":"unix:///Users/dev/.orbstack/run/docker.sock","Error":"","Name":"orbstack"}"#,
            "\n",
            r#"{"Current":false,"DockerEndpoint":"unix:///nope.sock","Error":"Cannot connect","Name":"broken"}"#,
            "\nnot json",
        );
        let contexts = parse_docker_contexts(text);
        assert_eq!(contexts.len(), 3);
        assert_eq!(contexts[0].name, "default");
        assert!(!contexts[0].current);
        assert!(contexts[1].current);
        assert!(contexts[1].endpoint.ends_with(".orbstack/run/docker.sock"));
        // 空字符串不算错误；非空才算。
        assert_eq!(contexts[0].error, None);
        assert_eq!(contexts[2].error.as_deref(), Some("Cannot connect"));
    }

    #[test]
    fn podman_machines_handle_state_and_running_fields() {
        let json = r#"[
          {"Name":"podman-machine-default","State":"running","CPUs":4,"Memory":8589934592,"VMType":"applehv"},
          {"Name":"stopped-box","Running":false},
          {"Name":"legacy","Running":true,"CPUs":2}
        ]"#;
        let machines = parse_podman_machines(json);
        assert_eq!(machines.len(), 3);
        assert_eq!(machines[0].state, "running");
        assert_eq!(machines[0].cpus, Some(4));
        assert_eq!(machines[0].distro.as_deref(), Some("applehv"));
        assert_eq!(machines[1].state, "stopped");
        assert_eq!(machines[2].state, "running");
        assert_eq!(machines[2].cpus, Some(2));
    }

    #[test]
    fn colima_machines_parse() {
        let json = r#"[{"name":"default","status":"Running","arch":"aarch64","cpus":2,"memory":4294967296}]"#;
        let machines = parse_colima_machines(json);
        assert_eq!(machines.len(), 1);
        assert_eq!(machines[0].engine, "Colima");
        assert_eq!(machines[0].state, "Running");
        assert_eq!(machines[0].memory_mib, Some(4294967296));
        assert!(parse_colima_machines("{}").is_empty());
    }

    #[test]
    fn wsl_machines_skip_header_and_mark_state() {
        let text = "  NAME              STATE           VERSION\n* Ubuntu-24.04      Running         2\n  docker-desktop    Stopped         2\n";
        let machines = parse_wsl_machines(text);
        assert_eq!(machines.len(), 2);
        assert_eq!(machines[0].name, "Ubuntu-24.04");
        assert_eq!(machines[0].state, "running");
        assert_eq!(machines[0].distro.as_deref(), Some("2"));
        assert_eq!(machines[1].state, "stopped");
    }

    #[test]
    fn wsl_text_decodes_utf16le() {
        let text = "  NAME  STATE  VERSION\n* Ubuntu  Running  2\n";
        let utf16: Vec<u8> = text
            .encode_utf16()
            .flat_map(|unit| unit.to_le_bytes())
            .collect();
        assert_eq!(decode_wsl_text(&utf16), text);
        // 已是 UTF-8 时原样返回。
        assert_eq!(decode_wsl_text(text.as_bytes()), text);
    }

    #[cfg(unix)]
    #[test]
    fn allocated_size_counts_real_blocks_not_apparent_length() {
        let tmp = tempfile::tempdir().unwrap();
        let sparse = tmp.path().join("sparse.img");
        // 造一个表观很大、实际分配很小的文件。
        let file = std::fs::File::create(&sparse).unwrap();
        file.set_len(8 * 1024 * 1024 * 1024).unwrap();
        drop(file);
        let mut budget = SIZE_BUDGET;
        let (size, approx) = allocated_size(tmp.path(), &mut budget);
        assert!(!approx);
        assert!(
            size < 64 * 1024 * 1024,
            "稀疏文件应按实际分配统计，实际得到 {size}"
        );
    }

    #[cfg(not(unix))]
    #[test]
    fn allocated_size_counts_logical_length_without_unix_block_metadata() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("data"), b"abc").unwrap();
        assert_eq!(allocated_size(tmp.path(), &mut 10), (3, false));
    }

    #[test]
    fn allocated_size_truncates_at_budget() {
        let tmp = tempfile::tempdir().unwrap();
        for i in 0..10 {
            std::fs::write(tmp.path().join(format!("f{i}")), b"x").unwrap();
        }
        let mut budget = 3;
        let (_, approx) = allocated_size(tmp.path(), &mut budget);
        assert!(approx);
    }

    #[test]
    fn engine_detail_never_claims_running_when_missing() {
        assert_eq!(
            engine_detail("Podman", false, EngineState::Missing),
            "未检测到 Podman"
        );
        assert!(engine_detail("Podman", true, EngineState::Stopped).contains("未连接"));
        assert!(engine_detail("Podman", true, EngineState::Unknown).contains("读取失败"));
    }

    #[test]
    fn overview_never_panics_without_tools() {
        // 真实环境探测：只要求结构自洽，不要求装了任何引擎。
        let overview = overview();
        assert!(!overview.notes.is_empty());
        for engine in &overview.engines {
            if !engine.present {
                assert_eq!(engine.state, EngineState::Missing);
            }
        }
    }

    #[test]
    fn overview_marks_absent_engines_missing_and_keeps_detail_readonly() {
        // 未安装的引擎必须是 Missing，且 detail 不得暗示可执行。
        for engine in overview().engines {
            if !engine.present {
                assert_eq!(engine.state, EngineState::Missing, "{}", engine.name);
                assert!(engine.detail.contains("未检测到"), "{}", engine.name);
                assert!(engine.version.is_none(), "{}", engine.name);
            }
        }
    }
}
