//! 用户手动回传的版本只与本次磁盘声明比较，不作为进程、安装或授权证据。
use super::{directory_stamp, load_project, python, Reader, RequirementState, Requirements};
use crate::inventory::query::InventoryTool;
use crate::project_environment::Match;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TargetComparison {
    project_directory: String,
    tool: InventoryTool,
    version: String,
    requirements: Requirements,
    verdict: Match,
}

pub(crate) fn compare_target(
    path: &str,
    tool: InventoryTool,
    version: &str,
) -> Result<TargetComparison, &'static str> {
    // 只接受数字三段稳定版；不把传入内容当作版本范围、路径或命令。
    if version.len() > 29
        || version.split('.').count() != 3
        || version.split('.').any(|s| {
            s.is_empty()
                || s.len() > 9
                || (s.len() > 1 && s.starts_with('0'))
                || !s.bytes().all(|b| b.is_ascii_digit())
        })
        || (tool == InventoryTool::Python && !version.starts_with("3."))
    {
        return Err("请核对目标窗口的完整版本号。");
    }
    let root = Path::new(path);
    if !root.is_absolute()
        || root.parent().is_none()
        || !root
            .canonicalize()
            .is_ok_and(|p| p.as_os_str() == root.as_os_str())
    {
        return Err("项目目录已变化，请重新载入。");
    }
    let before = directory_stamp(root).map_err(|_| "无法读取项目目录。")?;
    let mut reader = Reader::local();
    let (state, declarations, verdict) = match tool {
        InventoryTool::Node => {
            let (loaded, _) = load_project(root, &mut reader);
            let verdict = loaded.matches(Some(version));
            (loaded.state(), loaded.declarations, verdict)
        }
        InventoryTool::Python => python::compare_local(root, &mut reader, version),
        // Java 未接入项目声明核对；明确拒绝，不借用 Node 或 Python 的声明语义。
        InventoryTool::Java => return Err("Java 尚未接入项目目标版本核对。"),
    };
    if !reader.unchanged() || directory_stamp(root).ok() != Some(before) {
        return Err("读取期间项目发生变化，请重新核对。");
    }
    // 声明冲突、不可解析或不存在均不得推断满足或不满足。
    let verdict = if state == RequirementState::Supported {
        verdict
    } else {
        Match::Unknown
    };
    Ok(TargetComparison {
        project_directory: path.into(),
        tool,
        version: version.into(),
        requirements: Requirements::new(state, declarations),
        verdict,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use InventoryTool::{Node, Python};

    #[test]
    fn compares_current_project_not_parent_or_an_earlier_read() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap().join("target ' $HOME");
        fs::create_dir(&dir).unwrap();
        fs::write(tmp.path().join(".nvmrc"), "20").unwrap();
        let compare = || compare_target(dir.to_str().unwrap(), Node, "20.11.0").unwrap();
        assert_eq!(compare().requirements.state, RequirementState::Unspecified);
        assert_eq!(compare().verdict, Match::Unknown);
        fs::write(dir.join(".nvmrc"), "22").unwrap();
        let result = compare();
        assert_eq!(result.verdict, Match::Mismatch);
        assert_eq!(result.requirements.declarations[0].file, ".nvmrc");
        fs::write(dir.join(".nvmrc"), "20").unwrap();
        assert_eq!(compare().verdict, Match::Satisfied);
        fs::write(dir.join(".node-version"), "18").unwrap();
        assert_eq!(compare().requirements.state, RequirementState::Conflict);
        assert_eq!(compare().verdict, Match::Unknown);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 2);
    }

    #[test]
    fn python_matches_ranges_and_exclusions_without_exposing_unknown_values() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let check = |version| compare_target(dir.to_str().unwrap(), Python, version).unwrap();
        fs::write(
            dir.join("pyproject.toml"),
            "[project]\nrequires-python = '>=3.11,!=3.12.*,<3.14'\n",
        )
        .unwrap();
        fs::write(dir.join(".mcp.json"), "PRIVATE_VALUE").unwrap();
        assert_eq!(check("3.12.7").verdict, Match::Mismatch);
        assert_eq!(check("3.13.1").verdict, Match::Satisfied);
        fs::write(dir.join(".python-version"), "PRIVATE_VALUE").unwrap();
        let unknown = check("3.13.1");
        assert_eq!(unknown.requirements.state, RequirementState::Unknown);
        assert_eq!(unknown.verdict, Match::Unknown);
        assert!(!serde_json::to_string(&unknown)
            .unwrap()
            .contains("PRIVATE_VALUE"));
        assert_eq!(fs::read_dir(dir).unwrap().count(), 3);
    }

    #[test]
    fn no_runtime_or_declaration_text_as_command_input() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let path = dir.to_str().unwrap();
        for s in [
            "22",
            "20.1",
            "v20.1.2",
            "20.0.01",
            "00.0.0",
            "22.1.0\n",
            "22.1.0; echo",
            "1.2.3.4",
            "99.3.9999999999",
        ] {
            assert!(compare_target(path, Node, s).is_err());
        }
        assert!(compare_target(path, Python, "2.7.0").is_err());
        assert!(compare_target(".", Node, "22.1.0").is_err());
        fs::write(
            dir.join("package.json"),
            r#"{"engines":{"node":"^22.1.0"},"scripts":{"preinstall":"PRIVATE_VALUE"}}"#,
        )
        .unwrap();
        let output = compare_target(path, Node, "22.2.1").unwrap();
        assert_eq!(output.verdict, Match::Satisfied);
        assert!(!serde_json::to_string(&output)
            .unwrap()
            .contains("PRIVATE_VALUE"));
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn linked_directories_and_external_declarations_are_not_positive_evidence() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let dir = root.join("repo");
        fs::create_dir(&dir).unwrap();
        fs::write(root.join("external"), "22").unwrap();
        symlink(root.join("external"), dir.join(".node-version")).unwrap();
        symlink(&dir, root.join("alias")).unwrap();
        assert!(compare_target(root.join("alias").to_str().unwrap(), Node, "22.1.0").is_err());
        let result = compare_target(dir.to_str().unwrap(), Node, "22.1.0").unwrap();
        assert_eq!(result.verdict, Match::Unknown);
        assert_eq!(result.requirements.state, RequirementState::Unknown);
    }
}
