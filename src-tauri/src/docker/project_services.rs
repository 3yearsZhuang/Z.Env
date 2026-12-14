//! 项目页只返回路径线索吻合的数量；不把标签当作所有权，绝不据此发起操作。
use super::{
    digest, name, CancellationToken, ProjectServices, Result, Source, CHANGED, INVALID, OFFLINE,
};
use crate::runtimes::ContextInfo;
use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::ErrorKind,
    os::unix::fs::MetadataExt,
    path::Path,
};

const FILES: [&str; 4] = [
    "compose.yaml",
    "compose.yml",
    "docker-compose.yaml",
    "docker-compose.yml",
];
const PROJECT: &str = "请重新载入项目，并核对根目录中唯一的常规 Compose 文件。";
const OVERRIDE: &str = "检测到 Docker 环境覆盖，未核对本机容器线索。";
const FORMAT: &str = r#"{"id":{{json .ID}},"state":{{json .State}},"project":{{json (.Label "com.docker.compose.project")}},"service":{{json (.Label "com.docker.compose.service")}},"directory":{{json (.Label "com.docker.compose.project.working_dir")}},"files":{{json (.Label "com.docker.compose.project.config_files")}},"oneoff":{{json (.Label "com.docker.compose.oneoff")}}}"#;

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
fn snapshot(path: &str) -> Result<Project> {
    let root = Path::new(path);
    if !root.is_absolute()
        || root.parent().is_none()
        || path.contains(',')
        || path.chars().any(char::is_control)
        || !root
            .canonicalize()
            .is_ok_and(|p| p.as_os_str() == root.as_os_str())
    {
        return Err(PROJECT);
    }
    let dir = root.symlink_metadata().map_err(|_| PROJECT)?;
    if !dir.is_dir() {
        return Err(PROJECT);
    }
    let mut found = None;
    for basename in FILES {
        let file = root.join(basename);
        let meta = match file.symlink_metadata() {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(_) => return Err(PROJECT),
        };
        if found.is_some()
            || !meta.is_file()
            || meta.nlink() != 1
            || meta.dev() != dir.dev()
            || !file
                .canonicalize()
                .is_ok_and(|p| p.as_os_str() == file.as_os_str())
        {
            return Err(PROJECT);
        }
        found = Some(Project {
            root: stamp(&dir),
            file: stamp(&meta),
            basename,
        });
    }
    found.ok_or(PROJECT)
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

fn count(rows: &str, path: &str, basename: &str) -> Result<BTreeMap<String, usize>> {
    let file = format!("{path}/{basename}");
    let mut seen = HashSet::new();
    let mut states = BTreeMap::new();
    for line in rows.lines() {
        let row: Row = serde_json::from_str(line).map_err(|_| INVALID)?;
        if !digest(&row.id)
            || !seen.insert(row.id)
            || seen.len() > 2048
            || !matches!(
                row.state.as_str(),
                "running" | "paused" | "restarting" | "created" | "exited" | "dead" | "removing"
            )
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
            *states.entry(row.state).or_default() += 1;
        }
    }
    Ok(states)
}

fn reject_overrides(present: impl Fn(&str) -> bool) -> Result<()> {
    if ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]
        .into_iter()
        .any(present)
    {
        return Err(OVERRIDE);
    }
    Ok(())
}

pub(crate) fn project_services(path: &str) -> Result<ProjectServices> {
    observe(path, || {
        reject_overrides(|key| std::env::var_os(key).is_some())?;
        Source::local()
    })
}

fn observe(path: &str, local: impl Fn() -> Result<Source>) -> Result<ProjectServices> {
    let before = snapshot(path)?;
    let token = CancellationToken::default();
    let connection = local()?.connect_using(&token, contexts)?;
    let rows = connection.read(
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
        OFFLINE,
    )?;
    let observed_at = crate::project_environment::now();
    let states = count(&rows, path, before.basename)?;
    if local()?.connect_using(&token, contexts)?.key != connection.key {
        return Err(CHANGED);
    }
    if snapshot(path)? != before {
        return Err(PROJECT);
    }
    Ok(ProjectServices {
        project_directory: path.into(),
        config_file: before.basename,
        observed_at,
        states,
    })
}

#[cfg(test)]
mod tests;
