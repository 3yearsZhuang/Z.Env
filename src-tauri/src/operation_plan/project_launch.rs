//! 按需打开项目目录。原生端决定应用路径和参数，不接收命令文本或自定义程序。
mod baseline;
#[cfg(test)]
mod tests;

use super::{
    lock, now,
    project_target::{directory_stamp, DirectoryStamp},
    FileStamp, OperationPlanService, PlanError, MAX_PLANS, TTL_MS,
};
use crate::process::probe::{run_probe, CancellationToken, ProbeLimits};
use baseline::Baseline;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

const STALE: PlanError = PlanError::Capability("项目目录、Git 基线或目标应用已变化，请重新核对。");
const FAILED: PlanError =
    PlanError::Capability("未能确认系统已接收请求。请先检查目标窗口，再决定是否重试。");

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum LaunchTarget {
    Terminal,
    VsCode,
    Cursor,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaunchPreview {
    project_directory: PathBuf,
    baseline: Baseline,
    targets: Vec<LaunchTarget>,
    permit: Option<Permit>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Permit {
    plan_id: String,
    expires_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaunchReceipt {
    plan_id: String,
    project_directory: PathBuf,
    target: LaunchTarget,
    sent_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitSnapshot {
    project_directory: PathBuf,
    baseline: Baseline,
    observed_at: u64,
}

#[derive(Debug, Eq, PartialEq)]
struct App {
    target: LaunchTarget,
    bundle: PathBuf,
    directory: DirectoryStamp,
    info: FileStamp,
    executable: FileStamp,
}

impl LaunchTarget {
    fn bundle(self) -> &'static str {
        match self {
            Self::Terminal => "/System/Applications/Utilities/Terminal.app",
            Self::VsCode => "/Applications/Visual Studio Code.app",
            Self::Cursor => "/Applications/Cursor.app",
        }
    }

    #[cfg(target_os = "macos")]
    fn inspect(self, bundle: &Path) -> Option<App> {
        use super::file_stamp;
        use std::os::unix::fs::PermissionsExt;
        let identifier = match self {
            Self::Terminal => "com.apple.Terminal",
            Self::VsCode => "com.microsoft.VSCode",
            Self::Cursor => "com.todesktop.230313mzl4w4u92",
        };
        let info = bundle.join("Contents/Info.plist");
        if info.canonicalize().ok()? != info || info.metadata().ok()?.len() > 1024 * 1024 {
            return None;
        }
        let stamp = file_stamp(&info).ok()?;
        let plist = plist::Value::from_file(&info).ok()?;
        let fields = plist.as_dictionary()?;
        if fields.get("CFBundleIdentifier")?.as_string()? != identifier
            || file_stamp(&info).ok()? != stamp
        {
            return None;
        }
        let name = fields.get("CFBundleExecutable")?.as_string()?;
        if name.is_empty() || name.contains('/') || matches!(name, "." | "..") {
            return None;
        }
        let exe = bundle.join("Contents/MacOS").join(name);
        if exe.canonicalize().ok()? != exe || exe.metadata().ok()?.permissions().mode() & 0o111 == 0
        {
            return None;
        }
        Some(App {
            target: self,
            bundle: bundle.into(),
            directory: directory_stamp(bundle).ok()?,
            info: stamp,
            executable: file_stamp(&exe).ok()?,
        })
    }

    #[cfg(not(target_os = "macos"))]
    fn inspect(self, _bundle: &Path) -> Option<App> {
        None
    }
}

pub(super) struct StoredPlan {
    pub(super) id: String,
    expires_at: u64,
    started: Instant,
    root: PathBuf,
    directory: DirectoryStamp,
    baseline: Baseline,
    apps: Vec<App>,
}

fn check_root(root: &Path) -> Result<DirectoryStamp, PlanError> {
    if !root.is_absolute()
        || root.parent().is_none()
        || !root.to_str().is_some_and(baseline::safe_text)
        || root
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("app"))
        || !root
            .canonicalize()
            .is_ok_and(|p| p.as_os_str() == root.as_os_str())
    {
        return Err(PlanError::Capability("请重新选择项目的真实目录。"));
    }
    directory_stamp(root)
}

// 会话复核独立于打开计划。HEAD 与分支引用可能分别变化，只报告两次读取一致的结果。
pub(crate) fn project_git_baseline(path: &str) -> Result<GitSnapshot, PlanError> {
    if !cfg!(target_os = "macos") {
        return Err(PlanError::Unsupported);
    }
    sample_head(Path::new(path), baseline::read)
}

fn sample_head(root: &Path, read: impl Fn(&Path) -> Baseline) -> Result<GitSnapshot, PlanError> {
    let directory = check_root(root)?;
    let baseline = read(root);
    if read(root) != baseline || check_root(root)? != directory {
        return Err(PlanError::Capability("目录或 Git 基线已变化，请重新核对。"));
    }
    Ok(GitSnapshot {
        project_directory: root.into(),
        baseline,
        observed_at: now(),
    })
}

impl StoredPlan {
    fn expired(&self) -> bool {
        now() >= self.expires_at || self.started.elapsed() >= Duration::from_millis(TTL_MS)
    }

    fn checked_app(&self, target: LaunchTarget) -> Result<&App, PlanError> {
        if self.expired() {
            return Err(PlanError::Expired);
        }
        let app = self
            .apps
            .iter()
            .find(|a| a.target == target)
            .ok_or(PlanError::Unsupported)?;
        if check_root(&self.root).map_err(|_| STALE)? != self.directory
            || baseline::read(&self.root) != self.baseline
            || target.inspect(&app.bundle).as_ref() != Some(app)
        {
            return Err(STALE);
        }
        if self.expired() {
            return Err(PlanError::Expired);
        }
        Ok(app)
    }
}

impl OperationPlanService {
    pub(crate) fn preview_launch(&self, path: &str) -> Result<LaunchPreview, PlanError> {
        if !cfg!(target_os = "macos") {
            return Err(PlanError::Capability(
                "目前仅支持在 macOS 直接打开，请复制目录。",
            ));
        }
        let root = Path::new(path);
        let directory = check_root(root)?;
        let apps = [
            LaunchTarget::Terminal,
            LaunchTarget::VsCode,
            LaunchTarget::Cursor,
        ]
        .into_iter()
        .filter_map(|target| {
            let bundle = Path::new(target.bundle());
            if bundle.starts_with(root) || root.starts_with(bundle) {
                return None;
            }
            target.inspect(bundle)
        })
        .collect();
        self.issue_launch(root, directory, apps)
    }

    fn issue_launch(
        &self,
        root: &Path,
        directory: DirectoryStamp,
        apps: Vec<App>,
    ) -> Result<LaunchPreview, PlanError> {
        let baseline = baseline::read(root);
        if check_root(root)? != directory {
            return Err(STALE);
        }
        let targets = apps.iter().map(|a| a.target).collect();
        let permit = if apps.is_empty() {
            None
        } else {
            let mut state = lock(&self.state);
            state.sequence = state.sequence.checked_add(1).ok_or(PlanError::Consumed)?;
            let created = now();
            let plan_id = format!("launch-{created:x}-{:x}", state.sequence);
            let expires_at = created + TTL_MS;
            state.launch_plans.retain(|p| !p.expired());
            state.launch_plans.push_front(StoredPlan {
                id: plan_id.clone(),
                expires_at,
                started: Instant::now(),
                root: root.into(),
                directory,
                baseline: baseline.clone(),
                apps,
            });
            state.launch_plans.truncate(MAX_PLANS);
            Some(Permit {
                plan_id,
                expires_at,
            })
        };
        Ok(LaunchPreview {
            project_directory: root.into(),
            baseline,
            targets,
            permit,
        })
    }

    pub(crate) fn execute_launch(
        &self,
        id: &str,
        target: LaunchTarget,
    ) -> Result<LaunchReceipt, PlanError> {
        self.dispatch_launch(id, target, send)
    }

    fn dispatch_launch(
        &self,
        id: &str,
        target: LaunchTarget,
        dispatch: impl FnOnce(&Path, &Path) -> Result<(), PlanError>,
    ) -> Result<LaunchReceipt, PlanError> {
        let plan = {
            let mut state = lock(&self.state);
            let index = state
                .launch_plans
                .iter()
                .position(|p| p.id == id)
                .ok_or(PlanError::Consumed)?;
            state
                .launch_plans
                .remove(index)
                .ok_or(PlanError::Consumed)?
        };
        let app = plan.checked_app(target)?;
        dispatch(&app.bundle, &plan.root)?;
        Ok(LaunchReceipt {
            plan_id: plan.id,
            project_directory: plan.root,
            target,
            sent_at: now(),
        })
    }
}

fn open_command(bundle: &Path, root: &Path) -> Command {
    let mut cmd = Command::new("/usr/bin/open");
    cmd.env_clear()
        .current_dir("/")
        .arg("-a")
        .arg(bundle)
        .arg(root);
    cmd
}

// 只等待 LaunchServices 的回执。外部窗口不属于 Z.Env，不登记为受管进程。
fn send(bundle: &Path, root: &Path) -> Result<(), PlanError> {
    let result = run_probe(
        &mut open_command(bundle, root),
        &ProbeLimits {
            timeout: Duration::from_secs(5),
            max_output_bytes: 16 * 1024,
        },
        &CancellationToken::default(),
    )
    .map_err(|_| FAILED)?;
    result.status.success().then_some(()).ok_or(FAILED)
}
