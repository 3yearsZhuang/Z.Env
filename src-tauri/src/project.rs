// 项目编辑会话：读取时确定唯一目标，保存时核对原始内容；新项目可直接初始化。
use crate::{config, error::AppError};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDocument {
    pub path: String,
    pub content: String,
    pub original: Option<String>,
}

pub(crate) fn target(path: &str) -> Result<PathBuf, AppError> {
    if path.trim().is_empty() {
        return Err(AppError::Other("请先选择项目".into()));
    }
    let p = Path::new(path);
    if p.is_dir() {
        let dir = p.canonicalize()?;
        return Ok(
            if !dir.join("mise.toml").exists() && dir.join(".mise.toml").exists() {
                dir.join(".mise.toml")
            } else {
                dir.join("mise.toml")
            },
        );
    }
    if !matches!(
        p.file_name().and_then(|s| s.to_str()),
        Some("mise.toml" | ".mise.toml" | ".tool-versions")
    ) {
        return Err(AppError::Unsupported(
            "请选择项目目录、mise.toml、.mise.toml 或 .tool-versions".into(),
        ));
    }
    let parent = p
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let name = if p.file_name().and_then(|s| s.to_str()) == Some(".tool-versions") {
        "mise.toml"
    } else {
        p.file_name().unwrap().to_str().unwrap()
    };
    Ok(parent.canonicalize()?.join(name))
}

pub fn read(path: &str) -> Result<ProjectDocument, AppError> {
    read_selected(path, None)
}

// 不再解析期望路径。目录在选择后被链接替换时，重新 canonicalize 两边会丢失这一变化。
pub(crate) fn matches_directory(expected: &Path, actual: &Path) -> bool {
    if expected == actual {
        return true;
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        // Windows canonicalize 返回扩展路径。只允许补齐普通盘符或 UNC 的前缀。
        let Some(Component::Prefix(prefix)) = expected.components().next() else {
            return false;
        };
        let Some(raw) = expected.to_str().filter(|_| expected.is_absolute()) else {
            return false;
        };
        let extended = match prefix.kind() {
            Prefix::Disk(_) => format!(r"\\?\{raw}"),
            Prefix::UNC(_, _) => format!(r"\\?\UNC\{}", &raw[2..]),
            _ => return false,
        };
        Path::new(&extended) == actual
    }
    #[cfg(not(windows))]
    false
}

fn check_directory(target: &Path, expected: &Path) -> Result<(), AppError> {
    if !target
        .parent()
        .is_some_and(|dir| matches_directory(expected, dir))
    {
        return Err(AppError::Other(
            "会话目录已变化，未切换项目。请重新选择项目目录。".into(),
        ));
    }
    Ok(())
}

pub(crate) fn check_project_file(file: &Path) -> Result<(), AppError> {
    match file.symlink_metadata() {
        Ok(meta) if meta.is_file() => Ok(()),
        Ok(_) => Err(AppError::Other(
            "项目配置必须是普通文件，请检查文件或链接。".into(),
        )),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

pub fn read_selected(
    path: &str,
    expected_directory: Option<&str>,
) -> Result<ProjectDocument, AppError> {
    let target = target(path)?;
    if let Some(expected) = expected_directory {
        check_directory(&target, Path::new(expected))?;
    }
    check_project_file(&target)?;
    let original = config::read_optional(&target)?;
    let mut content = original.clone().unwrap_or_default();
    if original.is_none() {
        let legacy_file = target.with_file_name(".tool-versions");
        check_project_file(&legacy_file)?;
        if let Some(legacy) = config::read_optional(&legacy_file)? {
            let mut doc = toml_edit::DocumentMut::new();
            let tools = config::table(&mut doc, "tools")?;
            for line in legacy.lines() {
                let mut words = line.split('#').next().unwrap_or("").split_whitespace();
                if let Some(name) = words.next() {
                    let versions: Vec<_> = words.collect();
                    if versions.is_empty() {
                        return Err(AppError::Parse(format!(
                            ".tool-versions 中 {name} 缺少版本"
                        )));
                    }
                    let value = if versions.len() == 1 {
                        toml_edit::value(versions[0])
                    } else {
                        toml_edit::value(versions.into_iter().collect::<toml_edit::Array>())
                    };
                    tools.insert(name, value);
                }
            }
            content = doc.to_string();
        }
    }
    Ok(ProjectDocument {
        path: target.display().to_string(),
        content,
        original,
    })
}

fn check_save_target(file: &Path, selected: &Path) -> Result<(), AppError> {
    let parent = selected
        .parent()
        .ok_or_else(|| AppError::Other("项目目录无效".into()))?;
    check_directory(file, parent)?;
    if file.file_name() != selected.file_name()
        || !matches_directory(parent, &parent.canonicalize()?)
    {
        return Err(AppError::Other(
            "项目配置目标已变化，请重新读取项目。".into(),
        ));
    }
    check_project_file(file)
}

pub fn save(path: &str, content: &str, original: Option<&str>) -> Result<String, AppError> {
    let target = target(path)?;
    // 编辑器保存的是上次读取返回的配置文件，不能随目录重定向到另一个项目。
    config::update_text_checked(
        &target,
        Some(original),
        |file| check_save_target(file, Path::new(path)),
        |_| {
            config::parse(content)?;
            Ok(content.into())
        },
    )?;
    Ok(format!("已保存到 {}", target.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selected_directory_must_match_before_reading_project_contents() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let selected = root.join("Test A");
        let other = root.join("Test B");
        std::fs::create_dir(&selected).unwrap();
        std::fs::create_dir(&other).unwrap();
        std::fs::write(other.join("mise.toml"), [0xff]).unwrap();
        let expected = selected.to_str().unwrap();
        let doc = read_selected(expected, Some(expected)).unwrap();
        assert_eq!(Path::new(&doc.path), selected.join("mise.toml"));
        let error = read_selected(other.to_str().unwrap(), Some(expected)).unwrap_err();
        assert!(error.to_string().contains("会话目录已变化"));
    }

    #[cfg(unix)]
    #[test]
    fn switching_directories_during_an_edit_creates_neither_backup_nor_write() {
        use std::{fs, os::unix::fs::symlink};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let selected = root.join("chosen");
        let other = root.join("other");
        let file = selected.join("mise.toml");
        for dir in [&selected, &other] {
            fs::create_dir(dir).unwrap();
            fs::write(dir.join("mise.toml"), "# same").unwrap();
        }
        let result = config::update_text_checked(
            &file,
            Some(Some("# same")),
            |current| check_save_target(current, &file),
            |_| {
                fs::rename(&selected, root.join("old"))?;
                symlink(&other, &selected)?;
                Ok("# changed".into())
            },
        );
        assert!(result.is_err());
        for dir in [root.join("old"), other] {
            assert_eq!(fs::read_to_string(dir.join("mise.toml")).unwrap(), "# same");
            assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        }
    }

    #[cfg(unix)]
    #[test]
    fn directory_or_file_redirection_cannot_retarget_a_read_or_save() {
        use std::{fs, os::unix::fs::symlink};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let a = root.join("A");
        let b = root.join("B");
        for dir in [&a, &b] {
            fs::create_dir(dir).unwrap();
            fs::write(dir.join("mise.toml"), "# identical").unwrap();
        }
        let expected = a.to_str().unwrap();
        let doc = read_selected(expected, Some(expected)).unwrap();
        fs::rename(&a, root.join("old")).unwrap();
        symlink(&b, &a).unwrap();
        assert!(read_selected(expected, Some(expected)).is_err());
        assert!(save(&doc.path, "# changed", doc.original.as_deref()).is_err());
        fs::remove_file(&a).unwrap();
        fs::create_dir(&a).unwrap();
        symlink(b.join("mise.toml"), &doc.path).unwrap();
        assert!(read_selected(expected, Some(expected)).is_err());
        assert!(save(&doc.path, "# changed", doc.original.as_deref()).is_err());
        fs::remove_file(&doc.path).unwrap();
        symlink(b.join("mise.toml"), a.join(".tool-versions")).unwrap();
        assert!(read_selected(expected, Some(expected)).is_err());
        assert_eq!(
            fs::read_to_string(b.join("mise.toml")).unwrap(),
            "# identical"
        );
        assert_eq!(fs::read_dir(b).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn windows_discovery_accepts_drive_and_unc_prefixes_only_for_matching_paths() {
        let tmp = tempfile::tempdir().unwrap();
        // TEMP 可能包含短文件名。固定发现时的真实目录，只改变待验证的前缀。
        let root = tmp.path().canonicalize().unwrap();
        let actual = root.to_str().unwrap();
        let plain = if let Some(unc) = actual.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{unc}")
        } else {
            actual.strip_prefix(r"\\?\").unwrap_or(actual).to_owned()
        };
        let doc = read_selected(&plain, Some(&plain)).unwrap();
        assert_eq!(Path::new(&doc.path).parent().unwrap(), root);
        assert!(read_selected(&plain, Some(&format!(r"{plain}\other"))).is_err());
        for (plain, extended, valid) in [
            (r"C:\repo", r"\\?\C:\repo", true),
            (r"\\host\share\repo", r"\\?\UNC\host\share\repo", true),
            (r"\\host\share\repo", r"\\?\UNC\host\other\repo", false),
            (r"C:\repo", r"\\?\D:\repo", false),
            (r"C:\repo", r"\\?\C:\Repo", false),
            (r"\\.\C:\repo", r"\\?\C:\repo", false),
        ] {
            assert_eq!(
                matches_directory(Path::new(plain), Path::new(extended)),
                valid
            );
        }
    }

    #[test]
    fn directory_load_preserves_hidden_config_destination() {
        let dir = tempfile::tempdir().unwrap();
        let hidden = dir.path().join(".mise.toml");
        std::fs::write(&hidden, "[tools]\nnode='22'\n").unwrap();
        let doc = read(dir.path().to_str().unwrap()).unwrap();
        assert_eq!(Path::new(&doc.path), hidden.canonicalize().unwrap());
        save(&doc.path, "[tools]\nnode='24'\n", doc.original.as_deref()).unwrap();
        assert!(!dir.path().join("mise.toml").exists());
    }
    #[test]
    fn new_project_and_legacy_import_have_explicit_destination() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join(".tool-versions");
        std::fs::write(&legacy, "node 20 22\npython 3.13 # comment\n").unwrap();
        let doc = read(legacy.to_str().unwrap()).unwrap();
        assert!(doc.path.ends_with("mise.toml"));
        assert!(doc.original.is_none());
        let parsed: toml::Value = toml::from_str(&doc.content).unwrap();
        assert_eq!(parsed["tools"]["node"].as_array().unwrap().len(), 2);
        save(&doc.path, &doc.content, doc.original.as_deref()).unwrap();
        assert!(save(&doc.path, "[tools]", None).is_err());
        assert_eq!(
            std::fs::read_to_string(legacy).unwrap(),
            "node 20 22\npython 3.13 # comment\n"
        );
    }
}
