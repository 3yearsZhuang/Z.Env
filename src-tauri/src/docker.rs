//! Docker 容器。只读取白名单字段，避开 Env、挂载、完整标签及启动命令。
//! 先解析当前 context，再用显式本地 socket 访问同一引擎。前端不能指定端点或命令。
use crate::{
    process::probe::{run_probe, CancellationToken, ProbeError, ProbeLimits, ProbeOutput},
    runtime_context,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

#[cfg(any(target_os = "macos", target_os = "linux"))]
mod project_services;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectServices {
    project_directory: String,
    config_file: &'static str,
    observed_at: u64,
    states: std::collections::BTreeMap<String, usize>,
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    details: project_services::Details,
}

// 只把失败阶段交给项目页。错误中不携带路径、端点、标签或 CLI 输出。
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectServiceError {
    ProjectFiles,
    Environment,
    Client,
    Context,
    Engine,
    List,
    Timeout,
    Changed,
    Unavailable,
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(crate) use project_services::project_services;
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub(crate) fn project_services(
    _path: &str,
) -> std::result::Result<ProjectServices, ProjectServiceError> {
    Err(ProjectServiceError::Unavailable)
}

pub(crate) type Result<T> = std::result::Result<T, &'static str>;
const CHANGED: &str = "Docker 上下文、引擎或容器已变化，请刷新列表。";
const INVALID: &str = "Docker 返回了不完整的容器数据，请检查 CLI 版本后刷新。";
const OFFLINE: &str = "无法连接本地 Docker 引擎，请检查引擎状态和当前上下文。";
const TIMEOUT: &str = "Docker 请求超时，请刷新后核对实际状态。";
const MISSING_CLI: &str = "未找到 Docker CLI，请安装 Docker 或检查应用的 PATH。";
const CLI_IO: &str = "无法运行 Docker CLI，请检查安装和执行权限。";
const LIST_FORMAT: &str = r#"{"id":{{json .ID}},"name":{{json .Names}},"image":{{json .Image}},"state":{{json .State}},"status":{{json .Status}},"ports":{{json .Ports}},"project":{{json (.Label "com.docker.compose.project")}},"service":{{json (.Label "com.docker.compose.service")}}}"#;
const INSPECT_FORMAT: &str = r#"{"id":{{json .Id}},"name":{{json .Name}},"imageId":{{json .Image}},"state":{{json .State.Status}},"autoRemove":{{json .HostConfig.AutoRemove}},"started":{{json .State.StartedAt}},"finished":{{json .State.FinishedAt}},"restarts":{{json .RestartCount}}}"#;
const STATS_FORMAT: &str = r#"{"id":{{json .ID}},"cpu":{{json .CPUPerc}},"memory":{{json .MemUsage}},"network":{{json .NetIO}},"disk":{{json .BlockIO}},"pids":{{json .PIDs}}}"#;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerInventory {
    pub context: String,
    pub engine_key: String,
    pub containers: Vec<Container>,
    pub can_manage: bool,
    pub override_source: Option<&'static str>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub ports: String,
    pub project: String,
    pub service: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContainerRef {
    pub engine_key: String,
    pub id: String,
    pub name: String,
    pub state: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Inspection {
    pub id: String,
    pub name: String,
    image_id: String,
    pub state: String,
    pub auto_remove: bool,
    pub started: String,
    finished: String,
    restarts: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceSample {
    pub id: String,
    pub cpu: String,
    pub memory: String,
    pub network: String,
    pub disk: String,
    pub pids: String,
}

#[derive(Debug, Serialize)]
pub struct LogTail {
    pub id: String,
    pub lines: Vec<String>,
}

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}
impl ContainerRef {
    pub(crate) fn validate(&self) -> Result<()> {
        if !digest(&self.engine_key)
            || !digest(&self.id)
            || !name(&self.name)
            || self.state.is_empty()
            || self.state.len() > 32
            || !self.state.bytes().all(|c| c.is_ascii_lowercase())
        {
            return Err("容器标识无效，请刷新列表。");
        }
        Ok(())
    }
}
fn parse_list(text: &str) -> Result<Vec<Container>> {
    let mut containers = Vec::new();
    let mut seen = HashSet::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let item: Container = serde_json::from_str(line).map_err(|_| INVALID)?;
        if !digest(&item.id)
            || !name(&item.name)
            || !seen.insert(item.id.clone())
            || item.image.is_empty()
            || item.state.is_empty()
            || [
                &item.state,
                &item.status,
                &item.image,
                &item.ports,
                &item.project,
                &item.service,
            ]
            .iter()
            .any(|s| s.len() > 8192 || s.chars().any(char::is_control))
        {
            return Err(INVALID);
        }
        containers.push(item);
        if containers.len() > 2048 {
            return Err("容器数量超过 2048 个，无法完整展示。");
        }
    }
    Ok(containers)
}

#[derive(Clone)]
pub(crate) struct Source {
    program: PathBuf,
    config: PathBuf,
}

impl Source {
    pub(crate) fn local() -> Result<Self> {
        let program = std::env::split_paths(&crate::mise::build_path())
            .filter(|dir| dir.is_absolute())
            .map(|dir| {
                dir.join(if cfg!(windows) {
                    "docker.exe"
                } else {
                    "docker"
                })
            })
            .find(|p| p.is_file())
            .ok_or(MISSING_CLI)?;
        let config = runtime_context::config_path()
            .filter(|dir| dir.is_absolute())
            .ok_or("无法定位 Docker 配置目录。")?;
        Ok(Self { program, config })
    }

    #[cfg(all(test, unix))]
    pub(crate) fn fixture(root: &Path) -> Self {
        Self {
            program: root.join("docker"),
            config: root.join("config.json"),
        }
    }

    fn invoke(
        &self,
        endpoint: Option<&str>,
        args: &[&str],
        seconds: u64,
        bytes: usize,
        token: &CancellationToken,
    ) -> Result<ProbeOutput> {
        let mut command = Command::new(&self.program);
        command
            .env("DOCKER_CONFIG", self.config.parent().ok_or(INVALID)?)
            .env("PATH", crate::mise::build_path());
        if let Some(endpoint) = endpoint {
            command
                .env_remove("DOCKER_CONTEXT")
                .env_remove("DOCKER_HOST")
                .args(["--host", endpoint]);
        }
        let limits = ProbeLimits {
            timeout: Duration::from_secs(seconds),
            max_output_bytes: bytes,
        };
        run_probe(command.args(args), &limits, token).map_err(|e| match e {
            ProbeError::Timeout => TIMEOUT,
            ProbeError::OutputLimit => "Docker 输出超过读取上限，未展示不完整结果。",
            ProbeError::Cancelled => "已取消 Docker 请求，请刷新后核对实际状态。",
            ProbeError::Io(_) => CLI_IO,
        })
    }

    pub(crate) fn connect(&self, token: &CancellationToken) -> Result<Connection> {
        self.connect_using(token, |rows| {
            Ok(crate::runtimes::parse_docker_contexts(rows))
        })
    }

    fn connect_using(
        &self,
        token: &CancellationToken,
        parse: impl FnOnce(&str) -> Result<Vec<crate::runtimes::ContextInfo>>,
    ) -> Result<Connection> {
        let snapshot = runtime_context::capture_at(self.config.clone())
            .map_err(|_| "无法读取 Docker 配置。")?;
        let contexts = self.invoke(
            None,
            &["context", "ls", "--format", "{{json .}}"],
            5,
            512 * 1024,
            token,
        )?;
        if !contexts.status.success() {
            return Err("无法读取当前 Docker 上下文。");
        }
        let contexts = parse(std::str::from_utf8(&contexts.stdout).map_err(|_| INVALID)?)?;
        let mut current = contexts.into_iter().filter(|c| c.current);
        let context = current
            .next()
            .ok_or("未找到当前 Docker 上下文，请在容器运行时中核对。")?;
        if current.next().is_some()
            || context.error.is_some()
            || context.name.is_empty()
            || context.name.len() > 128
            || context.name.chars().any(char::is_control)
        {
            return Err(INVALID);
        }
        let endpoint = context.endpoint;
        let local = endpoint
            .strip_prefix("unix://")
            .is_some_and(|p| Path::new(p).is_absolute())
            || (cfg!(windows) && endpoint.starts_with("npipe:////./pipe/"));
        if !local || endpoint.chars().any(char::is_control) {
            return Err("容器管理仅连接本地 Docker 套接字。请在容器运行时中选择本地上下文。");
        }
        let info = self.invoke(
            Some(&endpoint),
            &["info", "--format", "{{.ID}}"],
            6,
            65536,
            token,
        )?;
        let engine = std::str::from_utf8(&info.stdout)
            .map_err(|_| INVALID)?
            .trim();
        if !info.status.success() || !name(engine) {
            return Err(OFFLINE);
        }
        snapshot.revalidate().map_err(|_| CHANGED)?;
        let identity = serde_json::to_vec(&(
            &context.name,
            &endpoint,
            engine,
            &self.config,
            &snapshot.fingerprint,
            self.program.canonicalize().map_err(|_| CHANGED)?,
        ))
        .map_err(|_| INVALID)?;
        let key = format!("{:x}", Sha256::digest(identity));
        Ok(Connection {
            source: self.clone(),
            context: context.name,
            endpoint,
            key,
            token: token.clone(),
        })
    }

    pub(crate) fn resolve(
        &self,
        target: &ContainerRef,
        token: &CancellationToken,
    ) -> Result<(Connection, Inspection)> {
        target.validate()?;
        let connection = self.connect(token)?;
        if connection.key != target.engine_key {
            return Err(CHANGED);
        }
        let inspection = connection.inspect(&target.id)?;
        if inspection.name != target.name || inspection.state != target.state {
            return Err(CHANGED);
        }
        Ok((connection, inspection))
    }
}

pub(crate) struct Connection {
    source: Source,
    pub context: String,
    endpoint: String,
    pub key: String,
    token: CancellationToken,
}
impl Connection {
    fn read(&self, args: &[&str], bytes: usize, failure: &'static str) -> Result<String> {
        let out = self
            .source
            .invoke(Some(&self.endpoint), args, 8, bytes, &self.token)?;
        if !out.status.success() {
            return Err(failure);
        }
        String::from_utf8(out.stdout).map_err(|_| INVALID)
    }
    pub(crate) fn inventory(&self) -> Result<DockerInventory> {
        let rows = self.read(
            &[
                "container",
                "ls",
                "--all",
                "--no-trunc",
                "--format",
                LIST_FORMAT,
            ],
            2 * 1024 * 1024,
            OFFLINE,
        )?;
        let override_source = ["DOCKER_CONTEXT", "DOCKER_HOST"]
            .into_iter()
            .find(|name| std::env::var_os(name).is_some_and(|v| !v.is_empty()));
        Ok(DockerInventory {
            context: self.context.clone(),
            engine_key: self.key.clone(),
            can_manage: cfg!(unix),
            override_source,
            containers: parse_list(&rows)?,
        })
    }
    pub(crate) fn inspect(&self, id: &str) -> Result<Inspection> {
        if !digest(id) {
            return Err(INVALID);
        }
        let text = self.read(
            &["container", "inspect", "--format", INSPECT_FORMAT, id],
            65536,
            CHANGED,
        )?;
        let mut item: Inspection = serde_json::from_str(&text).map_err(|_| INVALID)?;
        item.name = item.name.trim_start_matches('/').to_owned();
        if item.id != id || !name(&item.name) || item.started.is_empty() || item.image_id.is_empty()
        {
            return Err(CHANGED);
        }
        Ok(item)
    }
    pub(crate) fn change(&self, id: &str, action: ContainerAction) -> Result<()> {
        if !digest(id) {
            return Err(INVALID);
        }
        let out = self.source.invoke(
            Some(&self.endpoint),
            &["container", action.command(), id],
            45,
            65536,
            &self.token,
        )?;
        if !out.status.success() {
            return Err("Docker 未确认操作成功，请刷新后检查容器状态。");
        }
        Ok(())
    }
    fn stats(&self, id: &str) -> Result<ResourceSample> {
        let text = self.read(
            &[
                "stats",
                "--no-stream",
                "--no-trunc",
                "--format",
                STATS_FORMAT,
                id,
            ],
            65536,
            "读取资源失败，请检查容器是否仍在运行。",
        )?;
        let sample: ResourceSample = serde_json::from_str(&text).map_err(|_| INVALID)?;
        if sample.id != id {
            return Err(CHANGED);
        }
        Ok(sample)
    }
    fn logs(&self, id: &str) -> Result<LogTail> {
        let out = self.source.invoke(
            Some(&self.endpoint),
            &["container", "logs", "--timestamps", "--tail", "120", id],
            8,
            256 * 1024,
            &self.token,
        )?;
        if !out.status.success() {
            return Err("无法读取容器日志，请检查日志驱动和容器状态。");
        }
        Ok(LogTail {
            id: id.to_string(),
            lines: log_lines(&out.stdout, &out.stderr),
        })
    }
}

// Docker 会把输出和错误分到两条管道。按时间合并，忽略 CLI 自身无时间戳的诊断。
fn log_lines(stdout: &[u8], stderr: &[u8]) -> Vec<String> {
    let mut lines = Vec::new();
    for bytes in [stdout, stderr] {
        for line in String::from_utf8_lossy(bytes).lines() {
            let Some((time, _)) = line.split_once(' ') else {
                continue;
            };
            if time.len() < 20 || time.as_bytes().get(10) != Some(&b'T') || !time.ends_with('Z') {
                continue;
            }
            let mut plain = String::new();
            let mut escape = false;
            for c in line.chars() {
                if c == '\u{1b}' {
                    escape = true;
                    continue;
                }
                if escape {
                    if c.is_ascii_alphabetic() {
                        escape = false;
                    }
                } else if !c.is_control() || c == '\t' {
                    plain.push(c);
                }
            }
            lines.push(plain);
        }
    }
    lines.sort_by(|a, b| {
        a.split_once(' ')
            .map(|p| p.0)
            .cmp(&b.split_once(' ').map(|p| p.0))
    });
    lines.drain(..lines.len().saturating_sub(120));
    lines
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ContainerAction {
    Start,
    Stop,
    Restart,
}
impl ContainerAction {
    fn command(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Stop => "stop",
            Self::Restart => "restart",
        }
    }
}

pub fn containers() -> Result<DockerInventory> {
    Source::local()?
        .connect(&CancellationToken::default())?
        .inventory()
}
pub fn container_stats(target: ContainerRef) -> Result<ResourceSample> {
    let (connection, _) = Source::local()?.resolve(&target, &CancellationToken::default())?;
    if target.state != "running" {
        return Err("只有运行中的容器可以采样资源。");
    }
    connection.stats(&target.id)
}
pub fn container_logs(target: ContainerRef) -> Result<LogTail> {
    let (connection, _) = Source::local()?.resolve(&target, &CancellationToken::default())?;
    connection.logs(&target.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn list_rejects_partial_rows_duplicate_ids_and_unexpected_fields() {
        let row=serde_json::json!({"id":"a".repeat(64),"name":"api-1","image":"sample/api:1","state":"running","status":"Up 3 hours (healthy)","ports":"8080/tcp","project":"sample","service":"api"}).to_string();
        assert_eq!(parse_list(&row).unwrap()[0].service, "api");
        assert!(parse_list("").unwrap().is_empty());
        for invalid in [
            format!("{row}\n{row}"),
            format!("{row}\n{{"),
            row.replace(&"a".repeat(64), "short"),
            row.replace("api-1", "--help"),
            row.replace("api-1", "app\\u000aBAD"),
            row.replacen('{', "{\"Env\":[],", 1),
        ] {
            assert!(parse_list(&invalid).is_err());
        }
    }
    #[test]
    fn logs_combine_both_streams_remove_terminal_controls_and_keep_last_120() {
        let z = "2026-12-14T00:00:00.000000000Z";
        let text = format!("{z} \x1b[31mfirst\x1b[0m\n2026-12-14T00:00:02.000000000Z third\n");
        let logs = log_lines(
            text.as_bytes(),
            b"cli warning\n2026-12-14T00:00:01.000000000Z second\n",
        );
        assert_eq!(logs.len(), 3);
        assert_eq!(logs[0], format!("{z} first"));
        assert!(logs[1].ends_with("second"));
        assert_eq!(
            log_lines(format!("{z} same\n").repeat(130).as_bytes(), &[]).len(),
            120
        );
    }
    #[test]
    fn no_freeform_argv_or_partial_identity() {
        for invalid in ["rm", "prune", "exec", "start --attach"] {
            assert!(serde_json::from_value::<ContainerAction>(serde_json::json!(invalid)).is_err());
        }
        assert!(serde_json::from_value::<ContainerRef>(serde_json::json!({"id":"a".repeat(64),"engineKey":"a".repeat(64),"name":"api","state":"running","endpoint":"unix:///tmp/socket"})).is_err());
        let mut target = ContainerRef {
            engine_key: "a".repeat(64),
            id: "f".repeat(64),
            name: "api".into(),
            state: "running".into(),
        };
        assert!(target.validate().is_ok());
        for invalid in [
            "--help",
            "app",
            "abcdef123456",
            "/tmp/x",
            "A".repeat(64).as_str(),
        ] {
            target.id = invalid.into();
            assert!(target.validate().is_err());
        }
    }
}
