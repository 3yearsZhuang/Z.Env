//! 项目首装专用计划。核对只读文件，执行只消费后端签发的 ID。
mod runtime;
use super::{
    lock, now,
    project_target::{directory_stamp, DirectoryStamp},
    Action, ExecutionRecord, ExecutionStatus, ExecutionStep, InventoryTool, OperationPlanService,
    Outcome, PlanError, StepKind, StepStatus, TTL_MS,
};
use crate::{
    operations::{self, WriteScope},
    project_environment::npm::{Project, Summary},
    providers::NodeScanOptions,
};
use runtime::Runtime;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

const ACTION: Action = Action::InstallNpmDependencies;
const STALE: PlanError = PlanError::Capability("项目文件、依赖目录或工具已变化，请重新核对。");

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NpmPreview {
    project_directory: PathBuf,
    #[serde(flatten)]
    summary: Summary,
    decision: Decision,
}
#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Decision {
    Empty,
    Matched,
    Preserve,
    Blocked {
        reason: String,
    },
    Install {
        plan_id: String,
        expires_at: u64,
        node: String,
        npm: String,
        executable: PathBuf,
    },
}

pub(super) struct StoredPlan {
    pub(super) id: String,
    expires_at: u64,
    started: Instant,
    root: PathBuf,
    directory: DirectoryStamp,
    digest: [u8; 32],
    runtime: Runtime,
}

impl StoredPlan {
    fn valid(&self) -> Result<(), PlanError> {
        if now() >= self.expires_at || self.started.elapsed() >= Duration::from_millis(TTL_MS) {
            return Err(PlanError::Expired);
        }
        Ok(())
    }
    fn recheck(&self) -> Result<Project, PlanError> {
        let current = Project::load(&self.root).map_err(|_| STALE)?;
        if current.has_modules
            || current.digest != self.digest
            || directory_stamp(&self.root)? != self.directory
            || !self.runtime.unchanged()
        {
            return Err(STALE);
        }
        Ok(current)
    }
}

impl OperationPlanService {
    pub(crate) fn preview_npm(&self, path: &str) -> Result<NpmPreview, PlanError> {
        let data = NodeScanOptions::from_environment()
            .ok()
            .map(|o| o.mise_data_dir);
        self.prepare_npm(Path::new(path), data.as_deref())
    }

    fn prepare_npm(&self, root: &Path, data: Option<&Path>) -> Result<NpmPreview, PlanError> {
        if !root.is_absolute() {
            return Err(PlanError::Capability("请选择项目的绝对路径。"));
        }
        lock(&self.state)
            .npm_plans
            .retain(|p| p.root != root && p.valid().is_ok());
        let directory = directory_stamp(root)?;
        let project = Project::load(root).map_err(PlanError::Capability)?;
        let decision = if project.summary.direct.is_empty() {
            Decision::Empty
        } else if project.has_modules {
            if project.matches() {
                Decision::Matched
            } else {
                Decision::Preserve
            }
        } else {
            match Runtime::find(&project, root, data) {
                Err(reason) => Decision::Blocked {
                    reason: reason.into(),
                },
                Ok(runtime) => {
                    if directory_stamp(root)? != directory {
                        return Err(STALE);
                    }
                    let mut state = lock(&self.state);
                    if state.journal_failed {
                        return Err(PlanError::Journal);
                    }
                    state.sequence = state.sequence.checked_add(1).ok_or(PlanError::Consumed)?;
                    let created = now();
                    let id = format!("npm-{created:x}-{:x}", state.sequence);
                    let expires_at = created + TTL_MS;
                    let decision = Decision::Install {
                        plan_id: id.clone(),
                        expires_at,
                        node: runtime.node.clone(),
                        npm: runtime.npm.clone(),
                        executable: runtime.executable.clone(),
                    };
                    state.npm_plans.retain(|p| p.root != root);
                    state.npm_plans.push_front(StoredPlan {
                        id,
                        expires_at,
                        started: Instant::now(),
                        directory,
                        root: root.into(),
                        digest: project.digest,
                        runtime,
                    });
                    state.npm_plans.truncate(16);
                    decision
                }
            }
        };
        Ok(NpmPreview {
            project_directory: root.into(),
            summary: project.summary,
            decision,
        })
    }

    pub(crate) fn execute_npm(&self, id: &str) -> Result<ExecutionRecord, PlanError> {
        let plan = {
            let mut state = lock(&self.state);
            if state.journal_failed {
                return Err(PlanError::Journal);
            }
            let index = state
                .npm_plans
                .iter()
                .position(|p| p.id == id)
                .ok_or(PlanError::Consumed)?;
            state.npm_plans.remove(index).ok_or(PlanError::Consumed)?
        };
        let mut failure = None;
        let result = operations::run_scoped(Some(id.into()), ACTION.label(), |scope| {
            self.run_npm(&plan, scope).map_err(|error| {
                let message = error.to_string();
                failure = Some(error);
                crate::error::AppError::Other(message)
            })
        });
        result.map_err(|e| failure.unwrap_or_else(|| PlanError::Execution(e.to_string())))
    }

    fn run_npm(
        &self,
        plan: &StoredPlan,
        scope: &WriteScope<'_>,
    ) -> Result<ExecutionRecord, PlanError> {
        plan.valid()?;
        let id = scope.id();
        scope.log("核对项目声明、锁文件与 Node.js 安装目录");
        let mut project = plan.recheck()?;
        plan.valid()?;
        if scope.cancelled() {
            return Err(PlanError::Cancelled);
        }
        let time = now();
        let record = ExecutionRecord {
            schema_version: 1,
            tool_id: InventoryTool::Node,
            id: id.into(),
            action: ACTION,
            created_at: time,
            updated_at: time,
            status: ExecutionStatus::Running,
            compensation: None,
            outcome: None,
            steps: vec![
                ExecutionStep {
                    kind: StepKind::Preflight,
                    status: StepStatus::Completed,
                },
                ExecutionStep {
                    kind: StepKind::Command,
                    status: StepStatus::Running,
                },
                ExecutionStep {
                    kind: StepKind::Verify,
                    status: StepStatus::Planned,
                },
            ],
        };
        {
            let mut state = lock(&self.state);
            if let Err(error) = state.journal.push(record) {
                state.journal_failed = true;
                return Err(error);
            }
        }
        let result = (|| {
            scope.log("在临时目录中安装依赖，跳过安装脚本");
            let staging = plan.runtime.install(&project, scope)?;
            self.record(id, |r| {
                r.steps[1].status = StepStatus::Completed;
                r.steps[2].status = StepStatus::Running;
            })?;
            scope.log("核对直接依赖版本与项目文件，保留已有环境");
            let staged = staging
                .path()
                .canonicalize()
                .map_err(|_| PlanError::Verification)?;
            project
                .inspect_installed(&staged)
                .map_err(|_| PlanError::Verification)?;
            if !project.matches() {
                return Err(PlanError::Verification);
            }
            plan.recheck()?;
            if scope.cancelled() {
                return Err(PlanError::Cancelled);
            }
            runtime::publish(staging.path(), &plan.root, &plan.directory)
        })();
        self.record(id, |r| {
            for step in &mut r.steps {
                if step.status == StepStatus::Running {
                    step.status = if result.is_ok() {
                        StepStatus::Completed
                    } else {
                        StepStatus::Failed
                    };
                }
            }
        })?;
        if let Err(error) = result {
            if scope.cancelled() {
                self.finish(id, ExecutionStatus::Cancelled, Outcome::Cancelled)?;
                return Err(PlanError::Cancelled);
            }
            self.finish(id, ExecutionStatus::Failed, Outcome::StepFailed)?;
            return Err(error);
        }
        scope.log("已创建 node_modules，直接依赖版本与锁文件一致");
        self.finish(id, ExecutionStatus::Completed, Outcome::Verified)
    }
}
#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod tests;
