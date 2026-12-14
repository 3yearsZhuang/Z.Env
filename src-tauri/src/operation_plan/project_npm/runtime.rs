//! 只选择本机 mise 的真实版本目录，不执行项目、PATH 或 shim 中的 npm。
use super::{DirectoryStamp, PlanError, Project, WriteScope, STALE};
use crate::{
    operation_plan::{file_stamp, CancelWatch, FileStamp},
    process::probe::{run_probe, CancellationToken, ProbeLimits},
    project_environment::local_text,
};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

pub(super) struct Runtime {
    pub node: String,
    pub npm: String,
    pub executable: PathBuf,
    cli: PathBuf,
    stamps: [FileStamp; 3],
}

fn triple(version: &str) -> Option<[u32; 3]> {
    let nums = version
        .split('.')
        .map(str::parse)
        .collect::<Result<Vec<u32>, _>>()
        .ok()?;
    nums.try_into().ok()
}

impl Runtime {
    pub fn find(project: &Project, root: &Path, data: Option<&Path>) -> Result<Self, &'static str> {
        project.check_runtime_requirements()?;
        if !cfg!(any(target_os = "macos", target_os = "linux")) {
            return Err("此平台支持核对，暂不支持安装项目依赖。");
        }
        const MISSING: &str =
            "未找到符合声明的本机 mise Node.js 及随附的 npm 10 或更高版本，请先核对 Node.js。";
        let base = data
            .filter(|p| p.is_absolute())
            .ok_or(MISSING)?
            .join("installs/node");
        let base = base.canonicalize().map_err(|_| MISSING)?;
        if base.starts_with(root) || root.starts_with(&base) {
            return Err("项目和工具目录重叠，请检查项目路径。");
        }
        let mut candidates = Vec::new();
        for (i, entry) in fs::read_dir(&base).map_err(|_| MISSING)?.enumerate() {
            if i >= 256 {
                return Err("Node.js 目录条目过多，无法完整核对。");
            }
            let entry = entry.map_err(|_| MISSING)?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if project.node_allowed(&name) && entry.file_type().is_ok_and(|t| t.is_dir()) {
                if let Some(key) = triple(&name) {
                    candidates.push((key, name));
                }
            }
        }
        candidates.sort_unstable();
        for (_, node) in candidates.into_iter().rev() {
            let prefix = base.join(&node);
            let executable = prefix.join("bin/node");
            let npm_dir = prefix.join("lib/node_modules/npm");
            let cli = npm_dir.join("bin/npm-cli.js");
            let meta = npm_dir.join("package.json");
            let Some(text) = local_text(&meta, 128 * 1024).ok().flatten() else {
                continue;
            };
            let Ok(doc) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue;
            };
            let Some(npm) = doc["version"].as_str() else {
                continue;
            };
            if doc["name"] != "npm"
                || !project.npm_allowed(npm)
                || !triple(npm).is_some_and(|v| v[0] >= 10)
            {
                continue;
            }
            let Some(stamps) = Self::capture(&executable, &cli) else {
                continue;
            };
            let runtime = Self {
                node,
                npm: npm.into(),
                executable,
                cli,
                stamps,
            };
            if runtime.unchanged() {
                return Ok(runtime);
            }
        }
        Err(MISSING)
    }

    fn capture(executable: &Path, cli: &Path) -> Option<[FileStamp; 3]> {
        let meta = cli.parent()?.parent()?.join("package.json");
        if [executable, cli, &meta]
            .iter()
            .any(|p| p.canonicalize().as_deref().ok() != Some(*p))
        {
            return None;
        }
        Some([
            file_stamp(executable).ok()?,
            file_stamp(cli).ok()?,
            file_stamp(&meta).ok()?,
        ])
    }

    pub fn unchanged(&self) -> bool {
        Self::capture(&self.executable, &self.cli).as_ref() == Some(&self.stamps)
    }
    pub fn install(
        &self,
        project: &Project,
        scope: &WriteScope<'_>,
    ) -> Result<tempfile::TempDir, PlanError> {
        let io = |_| PlanError::Capability("无法准备本机临时目录，请检查磁盘空间和权限。");
        let mut builder = tempfile::Builder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(fs::Permissions::from_mode(0o700));
        }
        let dir = builder.prefix("zenv-npm-").tempdir().map_err(io)?;
        let cwd = dir.path().canonicalize().map_err(io)?;
        let home = cwd.join(".home");
        fs::create_dir(&home).map_err(io)?;
        for (name, body) in [
            ("package.json", &project.manifest),
            ("package-lock.json", &project.lock),
        ] {
            fs::write(cwd.join(name), body).map_err(io)?;
        }
        let token = CancellationToken::default();
        let _watch = CancelWatch::start(scope.id(), token.clone());
        let run = |cmd: &mut Command, secs| {
            cmd.env_clear()
                .current_dir(&cwd)
                .env("HOME", &home)
                .env("TMPDIR", &home)
                .env("PATH", self.executable.parent().ok_or(STALE)?)
                .env("npm_config_userconfig", home.join("user.npmrc"))
                .env("npm_config_globalconfig", home.join("global.npmrc"))
                .env("npm_config_cache", home.join("cache"));
            if scope.cancelled() {
                return Err(PlanError::Cancelled);
            }
            // 进程输出可能含有私有地址，不进入任务日志和历史。
            let out = run_probe(
                cmd,
                &ProbeLimits {
                    timeout: Duration::from_secs(secs),
                    max_output_bytes: 256 * 1024,
                },
                &token,
            )
            .map_err(|_| {
                PlanError::Capability("命令启动失败、超时或输出超限，请检查 Node.js 和网络。")
            })?;
            if !out.status.success() {
                return Err(PlanError::Capability(
                    "npm 未完成安装，请检查版本、锁文件、网络和磁盘空间。",
                ));
            }
            Ok(out.stdout)
        };
        if !self.unchanged() {
            return Err(STALE);
        }
        let actual = run(Command::new(&self.executable).arg("--version"), 10)?;
        if String::from_utf8_lossy(&actual).trim() != format!("v{}", self.node) {
            return Err(STALE);
        }
        let actual = run(
            Command::new(&self.executable)
                .arg(&self.cli)
                .arg("--version"),
            10,
        )?;
        if String::from_utf8_lossy(&actual).trim() != self.npm || !self.unchanged() {
            return Err(STALE);
        }
        run(
            Command::new(&self.executable)
                .arg(&self.cli)
                .args([
                    "ci",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                    "--no-update-notifier",
                    "--no-progress",
                    "--registry=https://registry.npmjs.org/",
                    "--prefix",
                ])
                .arg(&cwd),
            300,
        )?;
        Ok(dir)
    }
}

// 以目录句柄为目标，原子地提交整个目录。即使有其他进程抢先创建空目录也绝不替换。
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(super) fn publish(
    staging: &Path,
    root: &Path,
    expected: &DirectoryStamp,
) -> Result<(), PlanError> {
    use std::os::{fd::AsRawFd, unix::fs::OpenOptionsExt};
    let mut open = fs::OpenOptions::new();
    open.read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW);
    let source = open.open(staging).map_err(|_| PlanError::Verification)?;
    let target = open.open(root).map_err(|_| STALE)?;
    if !expected.matches_open_directory(&target) || &super::directory_stamp(root)? != expected {
        return Err(STALE);
    }
    let name = c"node_modules".as_ptr();
    // SAFETY: 两个目录句柄在调用期间存活，固定文件名以 NUL 结束。
    #[cfg(target_os = "macos")]
    let result = unsafe {
        libc::renameatx_np(
            source.as_raw_fd(),
            name,
            target.as_raw_fd(),
            name,
            libc::RENAME_EXCL,
        )
    };
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            source.as_raw_fd(),
            name,
            target.as_raw_fd(),
            name,
            libc::RENAME_NOREPLACE,
        )
    };
    if result != 0 {
        return Err(PlanError::Capability(
            "未移入依赖。请确认目标目录不存在、可写，且与临时目录位于同一文件系统。",
        ));
    }
    Ok(())
}
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub(super) fn publish(_: &Path, _: &Path, _: &DirectoryStamp) -> Result<(), PlanError> {
    Err(PlanError::Unsupported)
}
