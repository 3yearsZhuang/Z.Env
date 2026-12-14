//! 按需核对单包 npm 项目。预览和执行共用解析器，配置正文和锁文件留在本机。
use super::{
    files::{directory_stamp, local_text, Reader},
    load_project, Constraint, Loaded, Match, RequirementState, Version,
};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{io::ErrorKind, path::Path};

type Result<T> = std::result::Result<T, &'static str>;
const LOCK_LIMIT: usize = 8 * 1024 * 1024;
const MAX_DIRECT: usize = 256;
const FIELDS: [&str; 4] = [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
];
const BAD_LOCK: &str = "请使用完整的 package-lock.json v3 锁文件。";
const DRIFT: &str = "清单与锁文件中的依赖不一致，请先核对两个文件。";
const SOURCE: &str = "含有非官方源、链接、非标准版本或缺少 SHA-512 校验的依赖，请手动核对。";
const CHANGED: &str = "核对期间项目发生变化，请重新核对。";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Dependency {
    name: String,
    locked: String,
    installed: Option<String>,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Summary {
    pub direct: Vec<Dependency>,
    package_count: usize,
    hooks: Vec<&'static str>,
    packages_with_hooks: usize,
}

pub(crate) struct Project {
    pub digest: [u8; 32],
    pub manifest: String,
    pub lock: String,
    pub summary: Summary,
    pub has_modules: bool,
    node: Loaded,
    npm: Option<Constraint>,
    requested_npm: Option<String>,
}

fn valid_name(name: &str) -> bool {
    let part = |s: &str| {
        !s.is_empty()
            && !s.starts_with(['.', '_', '-'])
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
    };
    name.len() <= 214
        && match name.strip_prefix('@') {
            Some(s) => s
                .split_once('/')
                .is_some_and(|(scope, pkg)| part(scope) && part(pkg)),
            None => part(name),
        }
}

fn version(s: &str) -> bool {
    !s.starts_with('v') && Version::parse(s).is_some()
}

fn package_version(s: &str) -> bool {
    let Some((base, pre)) = s.split_once('-') else {
        return version(s);
    };
    version(base)
        && pre.len() <= 96
        && pre.split('.').all(|part| {
            !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

// 只允许 npm 包名和版本范围，拒绝 git、file、别名和远程 URL，包括传递依赖。
fn check_specs(item: &Value) -> Result<()> {
    for key in FIELDS {
        if let Some(values) = item.get(key) {
            for (name, value) in values.as_object().ok_or(SOURCE)? {
                let spec = value.as_str().ok_or(SOURCE)?;
                if !valid_name(name)
                    || spec.is_empty()
                    || spec.len() > 256
                    || !spec
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"~^.*=<> |-".contains(&b))
                    || spec.contains("..")
                    || spec.starts_with('.')
                {
                    return Err(SOURCE);
                }
            }
        }
    }
    Ok(())
}

fn check_package(path: &str, value: &Value) -> Result<()> {
    let mut name = "";
    for part in path
        .strip_prefix("node_modules/")
        .ok_or(SOURCE)?
        .split("/node_modules/")
    {
        if !valid_name(part) {
            return Err(SOURCE);
        }
        name = part;
    }
    let v = value["version"]
        .as_str()
        .filter(|s| package_version(s))
        .ok_or(SOURCE)?;
    let base = name.rsplit('/').next().ok_or(SOURCE)?;
    let expected = format!("https://registry.npmjs.org/{name}/-/{base}-{v}.tgz");
    let integrity = value["integrity"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha512-"))
        .ok_or(SOURCE)?;
    if value.get("link").is_some()
        || value.get("inBundle").is_some()
        || value.get("name").is_some_and(|n| n != name)
        || value["resolved"] != expected
        || integrity.len() != 88
        || !integrity.ends_with("==")
        || !integrity
            .bytes()
            .take(86)
            .all(|b| b.is_ascii_alphanumeric() || b"+/".contains(&b))
    {
        return Err(SOURCE);
    }
    check_specs(value)
}

fn exists(path: &Path) -> Result<bool> {
    match path.symlink_metadata() {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(_) => Err("无法确认项目文件状态。"),
        Ok(_) => Ok(true),
    }
}

fn summarize(pkg: &Value, doc: &Value) -> Result<Summary> {
    let packages = doc["packages"].as_object().ok_or(BAD_LOCK)?;
    let root_pkg = packages.get("").filter(|v| v.is_object()).ok_or(BAD_LOCK)?;
    if packages.len() > 16001 || root_pkg.get("workspaces").is_some() {
        return Err("暂不支持多包工作区或超过 16,000 条记录的锁文件。");
    }
    if FIELDS.iter().any(|key| pkg.get(key) != root_pkg.get(key)) {
        return Err(DRIFT);
    }
    check_specs(pkg)?;
    if pkg.get("optionalDependencies").is_some() || pkg.get("peerDependencies").is_some() {
        return Err("项目直接声明了可选或同伴依赖，请手动核对。");
    }
    let mut direct = Vec::new();
    for key in ["dependencies", "devDependencies"] {
        for (name, request) in pkg[key].as_object().into_iter().flatten() {
            if direct.len() >= MAX_DIRECT {
                return Err("直接依赖超过 256 个，请手动核对。");
            }
            let item = packages.get(&format!("node_modules/{name}")).ok_or(DRIFT)?;
            let locked = item["version"].as_str().ok_or(DRIFT)?;
            let range = request.as_str().and_then(Constraint::parse).ok_or(SOURCE)?;
            if !Version::parse(locked).is_some_and(|v| range.matches(v))
                || direct.iter().any(|d: &Dependency| d.name == *name)
            {
                return Err(DRIFT);
            }
            direct.push(Dependency {
                name: name.clone(),
                locked: locked.into(),
                installed: None,
            });
        }
    }
    let mut packages_with_hooks = 0;
    for (path, item) in packages.iter().filter(|(path, _)| !path.is_empty()) {
        check_package(path, item)?;
        packages_with_hooks += usize::from(item["hasInstallScript"] == true);
    }
    let hooks = [
        "preinstall",
        "install",
        "postinstall",
        "prepublish",
        "preprepare",
        "prepare",
        "postprepare",
    ]
    .into_iter()
    .filter(|key| pkg["scripts"].get(key).is_some())
    .collect();
    Ok(Summary {
        direct,
        package_count: packages.len() - 1,
        hooks,
        packages_with_hooks,
    })
}

impl Project {
    pub fn load(root: &Path) -> Result<Self> {
        if !root.is_absolute() || root.canonicalize().as_deref().ok() != Some(root) {
            return Err("请重新打开项目的实际目录。");
        }
        let before = directory_stamp(root).map_err(|_| CHANGED)?;
        for file in [
            "npm-shrinkwrap.json",
            "pnpm-lock.yaml",
            "yarn.lock",
            "bun.lock",
            "bun.lockb",
        ] {
            if exists(&root.join(file))? {
                return Err("有其他 Node 锁文件，请先确认项目使用的包管理器。");
            }
        }
        let mut reader = Reader::local();
        let (node, _) = load_project(root, &mut reader);
        let manifest = reader
            .read(&root.join("package.json"))
            .ok()
            .flatten()
            .ok_or("请检查 package.json 是否为可读取的普通文件。")?;
        let lock = local_text(&root.join("package-lock.json"), LOCK_LIMIT)
            .ok()
            .flatten()
            .ok_or("请检查 package-lock.json 是否为不超过 8 MiB 的普通文件。")?;
        let mut pkg: Value =
            serde_json::from_str(&manifest).map_err(|_| "无法解析 package.json。")?;
        let mut doc: Value = serde_json::from_str(&lock).map_err(|_| BAD_LOCK)?;
        if !pkg.is_object() || doc["lockfileVersion"] != 3 || doc.get("dependencies").is_some() {
            return Err(BAD_LOCK);
        }
        let has_modules = exists(&root.join("node_modules"))?;
        if !has_modules
            && ([
                "workspaces",
                "overrides",
                "devEngines",
                "bundleDependencies",
                "bundledDependencies",
            ]
            .iter()
            .any(|key| pkg.get(key).is_some())
                || exists(&root.join(".npmrc"))?)
        {
            return Err("项目使用了自定义 npm 配置、工作区或特殊依赖规则，暂不支持自动准备。");
        }
        let requested_npm = match pkg.get("packageManager") {
            None => None,
            Some(field) => Some(
                field
                    .as_str()
                    .and_then(|s| s.strip_prefix("npm@"))
                    .filter(|s| version(s))
                    .ok_or("packageManager 未指定受支持的 npm 精确版本。")?
                    .to_owned(),
            ),
        };
        let npm = pkg["engines"]
            .get("npm")
            .map(|v| {
                v.as_str()
                    .and_then(Constraint::parse)
                    .ok_or("无法核对 engines.npm 版本范围。")
            })
            .transpose()?;
        let summary = summarize(&pkg, &doc)?;
        let mut hash = Sha256::new();
        for file in reader.evidence() {
            hash.update(file.sha256.as_deref().unwrap_or("-"));
        }
        hash.update(lock.as_bytes());
        if !reader.unchanged()
            || directory_stamp(root).ok() != Some(before)
            || local_text(&root.join("package-lock.json"), LOCK_LIMIT)
                .ok()
                .flatten()
                .as_ref()
                != Some(&lock)
        {
            return Err(CHANGED);
        }

        // 不把用户的脚本、发布配置和无关字段带入临时目录。
        let keep = |key: &str| {
            matches!(
                key,
                "name" | "version" | "private" | "engines" | "dependencies" | "devDependencies"
            )
        };
        pkg.as_object_mut().ok_or(BAD_LOCK)?.retain(|k, _| keep(k));
        doc.as_object_mut().ok_or(BAD_LOCK)?.retain(|k, _| {
            matches!(
                k.as_str(),
                "name" | "version" | "lockfileVersion" | "requires" | "packages"
            )
        });
        doc["packages"][""] = pkg.clone();
        // 传递依赖仅保留 npm 的解析、平台和可执行文件元数据。
        for (path, item) in doc["packages"].as_object_mut().ok_or(BAD_LOCK)? {
            if path.is_empty() {
                continue;
            }
            item.as_object_mut().ok_or(BAD_LOCK)?.retain(|k, _| {
                matches!(
                    k.as_str(),
                    "name"
                        | "version"
                        | "resolved"
                        | "integrity"
                        | "dependencies"
                        | "devDependencies"
                        | "optionalDependencies"
                        | "peerDependencies"
                        | "peerDependenciesMeta"
                        | "dev"
                        | "optional"
                        | "devOptional"
                        | "peer"
                        | "engines"
                        | "bin"
                        | "os"
                        | "cpu"
                        | "libc"
                        | "hasInstallScript"
                )
            });
        }
        let mut project = Self {
            digest: hash.finalize().into(),
            manifest: pkg.to_string(),
            lock: doc.to_string(),
            node,
            npm,
            requested_npm,
            summary,
            has_modules,
        };
        if has_modules {
            project.inspect_installed(root)?;
        }
        Ok(project)
    }

    pub fn node_allowed(&self, name: &str) -> bool {
        version(name)
            && (self.node.state() == RequirementState::Unspecified
                || self.node.matches(Some(name)) == Match::Satisfied)
    }

    pub fn npm_allowed(&self, name: &str) -> bool {
        version(name)
            && self.requested_npm.as_deref().is_none_or(|v| v == name)
            && self
                .npm
                .as_ref()
                .is_none_or(|range| range.matches(Version::parse(name).unwrap()))
    }

    pub fn check_runtime_requirements(&self) -> Result<()> {
        match self.node.state() {
            RequirementState::Unknown | RequirementState::Conflict => {
                Err("项目 Node.js 声明无法核对或有冲突，请先检查版本文件。")
            }
            _ => Ok(()),
        }
    }

    pub fn inspect_installed(&mut self, root: &Path) -> Result<()> {
        let dir = root.join("node_modules");
        if !dir.symlink_metadata().is_ok_and(|m| m.is_dir())
            || dir.canonicalize().ok() != Some(dir.clone())
        {
            return Err("node_modules 是链接或无法读取，已保留原状。");
        }
        for dep in &mut self.summary.direct {
            let path = dir.join(&dep.name).join("package.json");
            dep.installed = local_text(&path, 128 * 1024)
                .ok()
                .flatten()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .filter(|item| item["name"] == dep.name)
                .and_then(|item| {
                    item["version"]
                        .as_str()
                        .filter(|s| version(s))
                        .map(String::from)
                });
        }
        Ok(())
    }

    pub fn matches(&self) -> bool {
        self.summary
            .direct
            .iter()
            .all(|d| d.installed.as_ref() == Some(&d.locked))
    }
}
