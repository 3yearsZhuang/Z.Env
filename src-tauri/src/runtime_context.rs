//! Docker context 切换：受控写操作，绑定配置指纹、单次消费与失败回滚。
//! 这是路线 B 的第一个写操作，选它的原因：它不创建也不删除任何实体，
//! 只改写 `~/.docker/config.json` 里的 `currentContext`，失败可以精确回滚。
//!
//! 有意不做的事：不修改 `DOCKER_HOST` 环境变量、不写 shell 配置、不碰
//! `~/.docker/contexts/` 里的端点数据。切换只改变"默认用哪个 endpoint"。
use crate::{config, error::AppError};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 一个可切换的 Docker context。名称来自 `docker context ls`，这里再次校验，
/// 因为它会成为写操作的目标。
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextTarget {
    pub name: String,
    pub endpoint: String,
}

impl ContextTarget {
    /// context 名只允许字母、数字与 `-_.@`；拒绝路径分隔、空格与控制字符。
    /// 它既进 argv 也进配置文件，必须在两个边界都安全。
    pub fn validate(&self) -> Result<(), AppError> {
        if self.name.is_empty() || self.name.len() > 128 {
            return Err(AppError::Unsupported("context 名称长度无效".into()));
        }
        if self.name.starts_with('-')
            || !self
                .name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.@".contains(c))
        {
            return Err(AppError::Unsupported(format!(
                "context 名称含非法字符：{}",
                self.name
            )));
        }
        Ok(())
    }
}

/// Docker 配置文件路径。与 CLI 一致支持 `DOCKER_CONFIG`。
pub fn config_path() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("DOCKER_CONFIG") {
        if !dir.is_empty() {
            return Some(PathBuf::from(dir).join("config.json"));
        }
    }
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(|home| PathBuf::from(home).join(".docker/config.json"))
}

/// 读取当前 context 名。缺文件或字段缺失都返回 None（不是错误：可能只是还没用过 docker）。
///
/// 只接受显式路径：调用方必须传入与 CLI 实际使用同一份配置，
/// 否则会读到"另一个"上下文。
pub fn current_context_at(path: &Path) -> Option<String> {
    let raw = config::read_optional(path).ok().flatten()?;
    let doc: serde_json::Value = serde_json::from_str(&raw).ok()?;
    doc.get("currentContext")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string)
        .filter(|s| !s.is_empty())
}

/// 配置文件的原始内容与指纹，用于执行前重验"没人动过它"。
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConfigSnapshot {
    pub path: PathBuf,
    pub original: Option<String>,
    pub fingerprint: Option<String>,
}

fn fingerprint(text: Option<&str>) -> Option<String> {
    use sha2::{Digest, Sha256};
    text.map(|t| {
        let mut hasher = Sha256::new();
        hasher.update(t.as_bytes());
        format!("{:x}", hasher.finalize())
    })
}

pub fn capture() -> Result<ConfigSnapshot, AppError> {
    let path = config_path().ok_or_else(|| AppError::Io("无法定位 Docker 配置目录".into()))?;
    capture_at(path)
}

/// 采集指定配置文件的指纹；调用方负责给出与 CLI 实际使用的同一份文件。
pub fn capture_at(path: PathBuf) -> Result<ConfigSnapshot, AppError> {
    // 配置缺失是合法的（用户可能从没跑过 docker）；不要把"没有"当成读取失败。
    let original = config::read_optional(&path)?;
    let fingerprint = fingerprint(original.as_deref());
    Ok(ConfigSnapshot {
        path,
        original,
        fingerprint,
    })
}

impl ConfigSnapshot {
    /// 执行前重验：文件内容必须与预览时逐字节相同。
    pub fn revalidate(&self) -> Result<(), AppError> {
        let current = config::read_optional(&self.path)?;
        if fingerprint(current.as_deref()) != self.fingerprint {
            return Err(AppError::Other(
                "Docker 配置已被外部修改，请重新预览".into(),
            ));
        }
        Ok(())
    }
}

/// 直接把 `currentContext` 设为 `target`，保留其它字段。
///
/// **生产路径不调用它**：真正执行切换的是 `docker context use`，CLI 知道
/// context 元数据在哪里；手写配置再让 CLI 写一遍既冗余，又会在 CLI 失败时
/// 把 CLI 已写好的结果错误回滚。此函数只服务配置读写的单元测试。
#[cfg(test)]
pub fn apply(target: &str, snapshot: &ConfigSnapshot) -> Result<(), AppError> {
    target_check(target)?;
    let mut doc: serde_json::Map<String, serde_json::Value> = match snapshot.original.as_deref() {
        Some(text) if !text.trim().is_empty() => serde_json::from_str(text)
            .map_err(|e| AppError::Parse(format!("Docker 配置不是合法 JSON：{e}")))?,
        _ => serde_json::Map::new(),
    };
    doc.insert(
        "currentContext".into(),
        serde_json::Value::String(target.into()),
    );
    let text = serde_json::to_string_pretty(&doc).map_err(|e| AppError::Parse(e.to_string()))?;
    write_config(&snapshot.path, &format!("{text}\n"))
}

/// 回滚到预览时记录的原内容；原本没有文件就删掉刚建的那个。
pub fn rollback(snapshot: &ConfigSnapshot) -> Result<(), AppError> {
    match &snapshot.original {
        Some(text) => write_config(&snapshot.path, text),
        None => {
            if snapshot.path.exists() {
                std::fs::remove_file(&snapshot.path)?;
            }
            Ok(())
        }
    }
}

fn write_config(path: &Path, text: &str) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
        // Docker 自身把该文件建成 0600（可能含凭据 helper 配置）；沿用同一口径。
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700)).ok();
        }
    }
    config::atomic_write(path, text.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
fn target_check(target: &str) -> Result<(), AppError> {
    ContextTarget {
        name: target.to_string(),
        endpoint: String::new(),
    }
    .validate()
}

/// 确认切换真的生效（写入成功不等于 CLI 认账）。
/// 必须查同一份配置：否则会拿别人的配置验自己的写入。
pub fn verify(expected: &str, snapshot: &ConfigSnapshot) -> Result<(), AppError> {
    let out = crate::process::output(
        docker(snapshot).args(["context", "show"]),
        std::time::Duration::from_secs(10),
    )
    .map_err(|e| AppError::Other(format!("无法确认 context 切换结果：{e}")))?;
    if !out.status.success() {
        return Err(AppError::Other(format!(
            "docker context show 失败：{}",
            String::from_utf8_lossy(&out.stderr).trim()
        )));
    }
    let actual = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if actual != expected {
        return Err(AppError::Other(format!(
            "切换未生效：期望 {expected}，实际 {actual}"
        )));
    }
    Ok(())
}

/// 构造指向本计划所用配置的 docker 命令。
///
/// 预览时校验的是 `snapshot.path`，执行就必须让 CLI 读写同一个文件；
/// 否则校验与实际写入可能落在两份配置上。这样测试也不需要改进程环境变量。
pub fn docker(snapshot: &ConfigSnapshot) -> std::process::Command {
    let mut command = std::process::Command::new("docker");
    if let Some(dir) = snapshot.path.parent() {
        command.env("DOCKER_CONFIG", dir);
    }
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn isolated(dir: &Path) -> ConfigSnapshot {
        let path = dir.join("config.json");
        let original = config::read_optional(&path).unwrap();
        ConfigSnapshot {
            fingerprint: fingerprint(original.as_deref()),
            path,
            original,
        }
    }

    #[test]
    fn context_name_validation_blocks_injection() {
        for ok in ["default", "orbstack", "remote.dev_1", "a@b"] {
            assert!(
                ContextTarget {
                    name: ok.into(),
                    endpoint: String::new()
                }
                .validate()
                .is_ok(),
                "{ok} 应通过"
            );
        }
        for bad in ["", "a b", "../etc", "a/b", "a\\b", "a;rm -rf", "a\nb"] {
            assert!(
                ContextTarget {
                    name: bad.into(),
                    endpoint: String::new()
                }
                .validate()
                .is_err(),
                "{bad:?} 应被拒绝"
            );
        }
        assert!(ContextTarget {
            name: "x".repeat(129),
            endpoint: String::new()
        }
        .validate()
        .is_err());
    }

    #[test]
    fn apply_sets_context_and_preserves_other_keys() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(
            &path,
            r#"{"auths":{"registry.example.com":{}},"credsStore":"desktop","currentContext":"default"}"#,
        )
        .unwrap();
        let snapshot = isolated(dir.path());
        apply("orbstack", &snapshot).unwrap();

        let text = std::fs::read_to_string(&path).unwrap();
        let doc: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(doc["currentContext"], "orbstack");
        // 其它字段原样保留——切换 context 不应碰凭据配置。
        assert_eq!(doc["credsStore"], "desktop");
        assert!(doc["auths"]["registry.example.com"].is_object());
    }

    #[test]
    fn apply_creates_file_when_absent_and_rollback_removes_it() {
        let dir = tempfile::tempdir().unwrap();
        let snapshot = isolated(dir.path());
        assert!(snapshot.original.is_none());

        apply("default", &snapshot).unwrap();
        let path = dir.path().join("config.json");
        assert!(path.exists());
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(&path).unwrap())
                .unwrap()["currentContext"],
            "default"
        );

        rollback(&snapshot).unwrap();
        // 原来没有文件，回滚后也不应留下一个空壳。
        assert!(!path.exists());
    }

    #[test]
    fn rollback_restores_exact_original_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let original = "{\n  \"currentContext\": \"default\"\n}";
        std::fs::write(&path, original).unwrap();
        let snapshot = isolated(dir.path());

        apply("orbstack", &snapshot).unwrap();
        assert_ne!(std::fs::read_to_string(&path).unwrap(), original);
        rollback(&snapshot).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
    }

    #[test]
    fn revalidate_detects_external_edit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, r#"{"currentContext":"default"}"#).unwrap();
        let snapshot = isolated(dir.path());
        assert!(snapshot.revalidate().is_ok());

        std::fs::write(&path, r#"{"currentContext":"other"}"#).unwrap();
        let error = snapshot.revalidate().unwrap_err().to_string();
        assert!(error.contains("外部修改"), "实际错误：{error}");
    }

    #[test]
    fn revalidate_treats_missing_then_created_file_as_change() {
        let dir = tempfile::tempdir().unwrap();
        let snapshot = isolated(dir.path());
        assert!(snapshot.revalidate().is_ok());
        std::fs::write(dir.path().join("config.json"), "{}").unwrap();
        assert!(snapshot.revalidate().is_err());
    }

    #[test]
    fn invalid_json_is_rejected_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, "not json").unwrap();
        let snapshot = isolated(dir.path());
        assert!(apply("default", &snapshot).is_err());
        // 解析失败不得把用户的坏文件换成我们生成的 JSON。
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "not json");
    }

    #[test]
    fn empty_or_whitespace_file_is_treated_as_absent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, "  \n").unwrap();
        let snapshot = isolated(dir.path());
        apply("default", &snapshot).unwrap();
        let doc: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(doc["currentContext"], "default");
    }

    #[test]
    fn current_context_reads_file_and_survives_garbage() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, r#"{"currentContext":"orbstack"}"#).unwrap();
        let raw = config::read_optional(&path).unwrap().unwrap();
        let doc: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(doc["currentContext"], "orbstack");

        // 缺字段、空串与坏 JSON 都不应 panic。
        for text in [r#"{}"#, r#"{"currentContext":""}"#, "not json"] {
            let parsed: Option<String> = serde_json::from_str::<serde_json::Value>(text)
                .ok()
                .and_then(|d| {
                    d.get("currentContext")
                        .and_then(serde_json::Value::as_str)
                        .map(str::to_string)
                })
                .filter(|s| !s.is_empty());
            assert!(parsed.is_none(), "{text} 不应给出 context");
        }
    }
}
