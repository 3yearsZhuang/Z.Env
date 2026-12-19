//! 项目体检只解析项目根目录中的版本声明。其余文件只查名称与类型，尤其不读取 AI 配置内容。
use super::{
    files::{directory_stamp, Reader},
    load_project, python, Declaration, RequirementState,
};
use serde::Serialize;
use std::{io::ErrorKind, path::Path};
mod summary;
mod target;
pub(crate) use summary::ReadinessReport;
pub(crate) use target::{compare_target, TargetComparison};

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectReadiness {
    pub project_directory: String,
    node: Requirements,
    python: Requirements,
    manifests: Vec<&'static str>,
    locks: Vec<&'static str>,
    ai: Vec<&'static str>,
    containers: Vec<&'static str>,
    unknown: Vec<&'static str>,
    lock_conflict: bool,
}

#[derive(Serialize, Debug)]
struct Requirements {
    state: RequirementState,
    declarations: Vec<Evidence>,
}
#[derive(Serialize, Debug)]
struct Evidence {
    file: String,
    version: Option<String>,
}
impl Requirements {
    fn new(state: RequirementState, items: Vec<Declaration>) -> Self {
        let declarations = items
            .into_iter()
            .map(|item| {
                let file = Path::new(&item.path)
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                // 无法解析的字段可能是模板或私有地址，不回传原文。
                let version = item
                    .requirement
                    .filter(|value| item.supported && !value.chars().any(char::is_control));
                Evidence { file, version }
            })
            .collect();
        Self {
            state,
            declarations,
        }
    }
}

// 路径来自固定列表。中间的链接目录也不得穿过。
fn present(root: &Path, name: &str) -> Result<bool, ()> {
    let mut path = root.to_path_buf();
    let mut parts = name.split('/').peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        let metadata = match path.symlink_metadata() {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(false),
            Err(_) => return Err(()),
            Ok(m) => m,
        };
        if parts.peek().is_none() {
            return if metadata.is_file() {
                Ok(true)
            } else {
                Err(())
            };
        }
        if !metadata.is_dir() {
            return Err(());
        }
    }
    Ok(false)
}

const MANIFESTS: &[&str] = &[
    "package.json",
    "pyproject.toml",
    "requirements.txt",
    "Cargo.toml",
    "go.mod",
];

const LOCKS: &[&str] = &[
    "package-lock.json",
    "npm-shrinkwrap.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
    "uv.lock",
    "poetry.lock",
    "Pipfile.lock",
    "Cargo.lock",
    "go.sum",
];

const AI: &[&str] = &[
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    ".mcp.json",
    ".codex/config.toml",
    ".claude/settings.json",
    ".gemini/settings.json",
];

const CONTAINERS: &[&str] = &[
    "compose.yaml",
    "compose.yml",
    "docker-compose.yaml",
    "docker-compose.yml",
    "Dockerfile",
    ".devcontainer/devcontainer.json",
    ".devcontainer.json",
];

pub fn project_readiness(path: &str) -> Result<ProjectReadiness, &'static str> {
    if !Path::new(path).is_absolute() {
        return Err("请选择项目目录");
    }
    let root = Path::new(path)
        .canonicalize()
        .map_err(|_| "项目目录不可读取")?;
    if !crate::project::matches_directory(Path::new(path), &root) {
        return Err("项目目录已变化，请重新读取项目配置。");
    }
    let before = directory_stamp(&root).map_err(|_| "无法核对项目目录")?;
    let mut reader = Reader::local();
    let (node, _) = load_project(&root, &mut reader);
    let (python_state, python) = python::local_declarations(&root, &mut reader);
    let mut unknown = Vec::new();
    let mut find = |names: &[&'static str]| -> Vec<&'static str> {
        names
            .iter()
            .copied()
            .filter(|&name| match present(&root, name) {
                Ok(true) => true,
                Ok(false) => false,
                Err(()) => {
                    unknown.push(name);
                    false
                }
            })
            .collect()
    };
    let manifests = find(MANIFESTS);
    let locks = find(LOCKS);
    let ai = find(AI);
    let containers = find(CONTAINERS);
    let managers = [
        &["package-lock.json", "npm-shrinkwrap.json"][..],
        &["pnpm-lock.yaml"],
        &["yarn.lock"],
        &["bun.lock", "bun.lockb"],
    ];
    let lock_conflict = managers
        .iter()
        .filter(|group| group.iter().any(|name| locks.contains(name)))
        .count()
        > 1;
    if !reader.unchanged() || directory_stamp(&root).ok() != Some(before) {
        return Err("读取期间项目文件发生变化，请重新体检");
    }
    Ok(ProjectReadiness {
        project_directory: root.to_string_lossy().into_owned(),
        node: Requirements::new(node.state(), node.declarations),
        python: Requirements::new(python_state, python),
        manifests,
        locks,
        ai,
        containers,
        unknown,
        lock_conflict,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn empty_project_is_readable_and_does_not_inherit_versions() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("empty");
        fs::create_dir(&project).unwrap();
        fs::write(root.path().join(".node-version"), "22").unwrap();
        let result = project_readiness(project.canonicalize().unwrap().to_str().unwrap()).unwrap();
        assert_eq!(result.node.state, RequirementState::Unspecified);
        assert!(result.manifests.is_empty());
        assert_eq!(fs::read_dir(project).unwrap().count(), 0);
    }
    #[test]
    fn local_declarations_lock_conflict_and_file_markers_only() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        for (file, text) in [
            (
                "package.json",
                r#"{"engines":{"node":"22"},"scripts":{"prepare":"PRIVATE"}} "#,
            ),
            (".nvmrc", "18"),
            (".python-version", "3.13"),
            ("pnpm-lock.yaml", "PRIVATE"),
            ("uv.lock", "PRIVATE"),
            (".mcp.json", "PRIVATE"),
            ("AGENTS.md", "PRIVATE"),
            ("compose.yaml", "PRIVATE"),
        ] {
            fs::write(dir.join(file), text).unwrap();
        }
        let result = project_readiness(dir.to_str().unwrap()).unwrap();
        assert_eq!(result.node.state, RequirementState::Conflict);
        assert_eq!(result.python.state, RequirementState::Supported);
        assert!(!result.lock_conflict);
        assert_eq!(result.ai.len(), 2);
        assert_eq!(result.containers, vec!["compose.yaml"]);
        assert!(!serde_json::to_string(&result).unwrap().contains("PRIVATE"));
        fs::write(dir.join("yarn.lock"), "").unwrap();
        assert!(
            project_readiness(dir.to_str().unwrap())
                .unwrap()
                .lock_conflict
        );
    }
    #[cfg(unix)]
    #[test]
    fn redirected_project_is_not_a_new_source_of_readiness_evidence() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        let link = root.join("chosen");
        let other = root.join("other");
        fs::create_dir(&other).unwrap();
        fs::write(other.join(".node-version"), "22").unwrap();
        std::os::unix::fs::symlink(&other, &link).unwrap();
        assert!(
            matches!(project_readiness(link.to_str().unwrap()), Err(e) if e.contains("目录已变化"))
        );
    }
    #[cfg(unix)]
    #[test]
    fn links_and_malformed_declarations_cannot_produce_good_evidence() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("project");
        fs::create_dir(&dir).unwrap();
        fs::write(t.path().join("version"), "20").unwrap();
        std::os::unix::fs::symlink(t.path().join("version"), dir.join(".nvmrc")).unwrap();
        std::os::unix::fs::symlink(t.path(), dir.join(".codex")).unwrap();
        fs::write(dir.join(".python-version"), "PRIVATE").unwrap();
        let report = project_readiness(dir.canonicalize().unwrap().to_str().unwrap()).unwrap();
        assert_eq!(report.node.state, RequirementState::Unknown);
        assert_eq!(report.unknown, vec![".codex/config.toml"]);
        assert!(!serde_json::to_string(&report).unwrap().contains("PRIVATE"));
    }
}
