//! 项目页只返回路径线索吻合的容器计数。标签和容器健康状态均不能证明服务归属。
use super::{
    digest, name, CancellationToken, Connection, ProjectServiceError, ProjectServices, Result,
    Source, CHANGED, CLI_IO, INVALID, MISSING_CLI, OFFLINE, TIMEOUT,
};
use crate::runtimes::ContextInfo;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::ErrorKind,
    os::unix::fs::MetadataExt,
    path::Path,
};
use ProjectServiceError::ProjectFiles;

type CheckResult<T> = std::result::Result<T, ProjectServiceError>;

const FILES: [&str; 4] = [
    "compose.yaml",
    "compose.yml",
    "docker-compose.yaml",
    "docker-compose.yml",
];
const DETAIL_LIMIT: usize = 64;
// 不解析面向人的 Status 文本。只投影这四项，不把健康检查日志或配置带入应用。
const DETAIL_FORMAT: &str = r#"{"id":{{json .Id}},"state":{{json .State.Status}},"health":{{with index .State "Health"}}{{json .Status}}{{else}}""{{end}},"exitCode":{{json .State.ExitCode}}}"#;
const FORMAT: &str = r#"{"id":{{json .ID}},"state":{{json .State}},"project":{{json (.Label "com.docker.compose.project")}},"service":{{json (.Label "com.docker.compose.service")}},"directory":{{json (.Label "com.docker.compose.project.working_dir")}},"files":{{json (.Label "com.docker.compose.project.config_files")}},"oneoff":{{json (.Label "com.docker.compose.oneoff")}}}"#;

fn classify(error: &str, stage: ProjectServiceError) -> ProjectServiceError {
    match error {
        MISSING_CLI | CLI_IO => ProjectServiceError::Client,
        OFFLINE => ProjectServiceError::Engine,
        TIMEOUT => ProjectServiceError::Timeout,
        CHANGED => ProjectServiceError::Changed,
        _ => stage,
    }
}

#[derive(PartialEq, Eq)]
struct Stamp {
    dev: u64,
    ino: u64,
    len: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}
fn stamp(m: &fs::Metadata) -> Stamp {
    Stamp {
        dev: m.dev(),
        ino: m.ino(),
        len: m.len(),
        modified: (m.mtime(), m.mtime_nsec()),
        changed: (m.ctime(), m.ctime_nsec()),
    }
}

#[derive(PartialEq, Eq)]
struct Project {
    root: Stamp,
    file: Stamp,
    basename: &'static str,
}

// 不打开 YAML，也绝不把标签拼入文件系统路径。拒绝链接、别名及有多个候选的根。
fn snapshot(path: &str) -> CheckResult<Project> {
    let root = Path::new(path);
    if !root.is_absolute()
        || root.parent().is_none()
        || path.contains(',')
        || path.chars().any(char::is_control)
        || !root
            .canonicalize()
            .is_ok_and(|p| p.as_os_str() == root.as_os_str())
    {
        return Err(ProjectFiles);
    }
    let dir = root.symlink_metadata().map_err(|_| ProjectFiles)?;
    if !dir.is_dir() {
        return Err(ProjectFiles);
    }
    let mut found = None;
    for basename in FILES {
        let file = root.join(basename);
        let meta = match file.symlink_metadata() {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(_) => return Err(ProjectFiles),
        };
        if found.is_some()
            || !meta.is_file()
            || meta.nlink() != 1
            || meta.dev() != dir.dev()
            || !file
                .canonicalize()
                .is_ok_and(|p| p.as_os_str() == file.as_os_str())
        {
            return Err(ProjectFiles);
        }
        found = Some(Project {
            root: stamp(&dir),
            file: stamp(&meta),
            basename,
        });
    }
    found.ok_or(ProjectFiles)
}

// 普通列表用于展示，容许跳过坏行。这里不能用半份上下文结果判断当前引擎。
fn contexts(text: &str) -> Result<Vec<ContextInfo>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Entry {
        name: String,
        docker_endpoint: String,
        current: bool,
        error: Option<String>,
    }
    text.lines()
        .map(|line| {
            let entry: Entry = serde_json::from_str(line).map_err(|_| INVALID)?;
            if entry.name.is_empty() {
                return Err(INVALID);
            }
            Ok(ContextInfo {
                name: entry.name,
                endpoint: entry.docker_endpoint,
                current: entry.current,
                error: entry.error.filter(|value| !value.is_empty()),
            })
        })
        .collect()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    id: String,
    state: String,
    project: String,
    service: String,
    directory: String,
    files: String,
    oneoff: String,
}

#[derive(Debug, Default)]
struct Matches {
    states: BTreeMap<String, usize>,
    targets: BTreeMap<String, String>,
}

fn known_state(state: &str) -> bool {
    matches!(
        state,
        "running" | "paused" | "restarting" | "created" | "exited" | "dead" | "removing"
    )
}

fn count(rows: &str, path: &str, basename: &str) -> Result<Matches> {
    let file = format!("{path}/{basename}");
    let mut seen = HashSet::new();
    let mut matches = Matches::default();
    for line in rows.lines() {
        let row: Row = serde_json::from_str(line).map_err(|_| INVALID)?;
        if !digest(&row.id)
            || !seen.insert(row.id.clone())
            || seen.len() > 2048
            || !known_state(&row.state)
            || [
                &row.project,
                &row.service,
                &row.directory,
                &row.files,
                &row.oneoff,
            ]
            .iter()
            .any(|s| s.len() > 8192 || s.chars().any(char::is_control))
        {
            return Err(INVALID);
        }
        // 逐字匹配，不按项目名归并，不拆分多配置，不追随标签里可能出现的路径。
        if row.directory == path
            && row.files == file
            && name(&row.project)
            && name(&row.service)
            && row.oneoff.eq_ignore_ascii_case("false")
        {
            if matches!(row.state.as_str(), "running" | "exited") {
                matches.targets.insert(row.id, row.state.clone());
            }
            *matches.states.entry(row.state).or_default() += 1;
        }
    }
    Ok(matches)
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(super) enum Details {
    Complete {
        // 记录独立的详情读取完成时间；没有可查目标时不伪造一次采样。
        #[serde(rename = "inspectedAt", skip_serializing_if = "Option::is_none")]
        inspected_at: Option<u64>,
        health: BTreeMap<&'static str, usize>,
        exits: BTreeMap<&'static str, usize>,
    },
    TooMany {
        limit: usize,
    },
    StateChanged,
    Unavailable,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Detail {
    id: String,
    state: String,
    health: String,
    exit_code: i32,
}

// Docker 可按不同顺序返回，也可能在出错前输出部分结果。必须与列表中的 ID、状态一一对应。
fn summarize(rows: &str, mut targets: BTreeMap<String, String>) -> Result<Details> {
    let mut health = BTreeMap::new();
    let mut exits = BTreeMap::new();
    let mut changed = false;
    for line in rows.lines() {
        let item: Detail = serde_json::from_str(line).map_err(|_| INVALID)?;
        let expected = targets.remove(&item.id).ok_or(INVALID)?;
        if !known_state(&item.state) {
            return Err(INVALID);
        }
        changed |= expected != item.state;
        match item.state.as_str() {
            "running" => {
                let key = match item.health.as_str() {
                    "healthy" => "healthy",
                    "unhealthy" => "unhealthy",
                    "starting" => "starting",
                    "" | "none" => "unreported",
                    _ => return Err(INVALID),
                };
                *health.entry(key).or_default() += 1;
            }
            "exited" => {
                let key = if item.exit_code == 0 {
                    "zero"
                } else {
                    "nonzero"
                };
                *exits.entry(key).or_default() += 1;
            }
            // 列表只选中运行中和已退出的容器。暂停等状态一定是变化后的结果。
            _ => continue,
        }
    }
    if !targets.is_empty() {
        return Err(INVALID);
    }
    // 只有整批 ID 一一对应时，才能把差异归因于同一容器的状态变化。
    if changed {
        return Ok(Details::StateChanged);
    }
    // 两次状态相同不保证期间未重启。详情只描述后一次读取，不回填到列表时间。
    Ok(Details::Complete {
        inspected_at: Some(crate::project_environment::now()),
        health,
        exits,
    })
}

fn details(connection: &Connection, targets: BTreeMap<String, String>) -> Details {
    if targets.is_empty() {
        return Details::Complete {
            inspected_at: None,
            health: BTreeMap::new(),
            exits: BTreeMap::new(),
        };
    }
    if targets.len() > DETAIL_LIMIT {
        return Details::TooMany {
            limit: DETAIL_LIMIT,
        };
    }
    // 仅用本次清单中经 digest 校验的完整 ID，一次批量调用，超限时不抽样。
    let mut args = vec!["container", "inspect", "--format", DETAIL_FORMAT];
    args.extend(targets.keys().map(String::as_str));
    connection
        .read(&args, 64 * 1024, INVALID)
        .and_then(|rows| summarize(&rows, targets))
        .unwrap_or(Details::Unavailable)
}

fn reject_overrides(present: impl Fn(&str) -> bool) -> CheckResult<()> {
    if ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]
        .into_iter()
        .any(present)
    {
        return Err(ProjectServiceError::Environment);
    }
    Ok(())
}

pub(crate) fn project_services(path: &str) -> CheckResult<ProjectServices> {
    observe(path, || {
        reject_overrides(|key| std::env::var_os(key).is_some())?;
        Source::local().map_err(|e| classify(e, ProjectServiceError::Context))
    })
}

fn observe(path: &str, local: impl Fn() -> CheckResult<Source>) -> CheckResult<ProjectServices> {
    let before = snapshot(path)?;
    let token = CancellationToken::default();
    let connect = || {
        local()?
            .connect_using(&token, contexts)
            .map_err(|e| classify(e, ProjectServiceError::Context))
    };
    let connection = connect()?;
    let rows = connection
        .read(
            &[
                "container",
                "ls",
                "--all",
                "--no-trunc",
                "--filter",
                "label=com.docker.compose.project",
                "--format",
                FORMAT,
            ],
            2 * 1024 * 1024,
            INVALID,
        )
        .map_err(|e| classify(e, ProjectServiceError::List))?;
    let observed_at = crate::project_environment::now();
    let Matches { states, targets } =
        count(&rows, path, before.basename).map_err(|_| ProjectServiceError::List)?;
    // 列表是独立的时间点快照。详情不完整时只舍弃详情，项目或引擎变化则舍弃两者。
    let details = details(&connection, targets);
    if connect()?.key != connection.key {
        return Err(ProjectServiceError::Changed);
    }
    if snapshot(path)? != before {
        return Err(ProjectFiles);
    }
    Ok(ProjectServices {
        project_directory: path.into(),
        config_file: before.basename,
        observed_at,
        states,
        details,
    })
}

#[cfg(test)]
mod tests;
