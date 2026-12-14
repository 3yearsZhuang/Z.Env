//! 容器操作与 context 切换共用应用写锁和任务记录。执行只接收一次性计划 ID。
use super::{
    lock, now, Action, CancelWatch, ExecutionRecord, ExecutionStatus, ExecutionStep, InventoryTool,
    OperationPlanService, Outcome, PlanError, StepKind, StepStatus, TTL_MS,
};
use crate::{
    docker::{ContainerAction, ContainerRef, Inspection, Source},
    operations,
    providers::CancellationToken,
};
use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerPlan {
    pub plan_id: String,
    pub context: String,
    pub target: ContainerRef,
    pub action: ContainerAction,
    pub expires_at: u64,
}
pub(super) struct StoredContainerPlan {
    pub view: ContainerPlan,
    before: Inspection,
    started: Instant,
}

impl ContainerAction {
    fn record(self) -> Action {
        match self {
            Self::Start => Action::StartContainer,
            Self::Stop => Action::StopContainer,
            Self::Restart => Action::RestartContainer,
        }
    }
    fn accepts(self, state: &str) -> bool {
        match self {
            Self::Start => matches!(state, "exited" | "created"),
            Self::Stop | Self::Restart => state == "running",
        }
    }
    fn verified(self, before: &Inspection, after: &Inspection) -> bool {
        before.id == after.id
            && before.name == after.name
            && match self {
                Self::Start | Self::Restart => {
                    after.state == "running" && before.started != after.started
                }
                Self::Stop => after.state == "exited" && before.started == after.started,
            }
    }
}

impl OperationPlanService {
    pub fn preview_container(
        &self,
        target: ContainerRef,
        action: ContainerAction,
    ) -> Result<ContainerPlan, PlanError> {
        self.prepare_container(
            &Source::local().map_err(PlanError::Capability)?,
            target,
            action,
        )
    }
    fn prepare_container(
        &self,
        source: &Source,
        target: ContainerRef,
        action: ContainerAction,
    ) -> Result<ContainerPlan, PlanError> {
        if !cfg!(unix) {
            return Err(PlanError::Unsupported);
        }
        if !action.accepts(&target.state) {
            return Err(PlanError::Capability("当前容器状态不允许该操作。"));
        }
        let (connection, before) = source
            .resolve(&target, &CancellationToken::default())
            .map_err(PlanError::Capability)?;
        if before.auto_remove {
            return Err(PlanError::Capability(
                "此容器使用 --rm，退出时会自动删除。为避免丢失数据，Z.Env 仅提供查看。",
            ));
        }
        let mut state = lock(&self.state);
        if state.journal_failed {
            return Err(PlanError::Journal);
        }
        state.sequence = state.sequence.checked_add(1).ok_or(PlanError::Consumed)?;
        let issued = now();
        let view = ContainerPlan {
            plan_id: format!("docker-{issued:x}-{:x}", state.sequence),
            action,
            context: connection.context,
            target,
            expires_at: issued + TTL_MS,
        };
        state.container_plans.push_front(StoredContainerPlan {
            view: view.clone(),
            before,
            started: Instant::now(),
        });
        state.container_plans.truncate(16);
        Ok(view)
    }
    pub fn execute_container(&self, plan_id: String) -> Result<ExecutionRecord, PlanError> {
        self.execute_container_using(&Source::local().map_err(PlanError::Capability)?, plan_id)
    }
    fn execute_container_using(
        &self,
        source: &Source,
        id: String,
    ) -> Result<ExecutionRecord, PlanError> {
        let stored = {
            let mut state = lock(&self.state);
            if state.journal_failed {
                return Err(PlanError::Journal);
            }
            let index = state
                .container_plans
                .iter()
                .position(|plan| plan.view.plan_id == id)
                .ok_or(PlanError::Consumed)?;
            state
                .container_plans
                .remove(index)
                .ok_or(PlanError::Consumed)?
        };
        let action = stored.view.action.record();
        let mut failure = None;
        let result = operations::run_scoped(Some(id.clone()), action.label(), |scope| {
            let result = self.run_container(source, stored, scope);
            result.map_err(|e| {
                let message = e.to_string();
                failure = Some(e);
                crate::error::AppError::Other(message)
            })
        });
        result.map_err(|error| failure.unwrap_or_else(|| PlanError::Execution(error.to_string())))
    }

    fn run_container(
        &self,
        source: &Source,
        plan: StoredContainerPlan,
        scope: &operations::WriteScope<'_>,
    ) -> Result<ExecutionRecord, PlanError> {
        let id = scope.id();
        let target = &plan.view.target;
        let action = plan.view.action;
        let expired = || {
            now() >= plan.view.expires_at || plan.started.elapsed() >= Duration::from_millis(TTL_MS)
        };
        if expired() {
            return Err(PlanError::Expired);
        }
        let token = CancellationToken::default();
        let _watch = CancelWatch::start(id, token.clone());
        scope.log("核对 Docker 上下文、引擎与容器状态");
        let (connection, current) = source.resolve(target, &token).map_err(|reason| {
            if scope.cancelled() {
                PlanError::Cancelled
            } else {
                PlanError::Capability(reason)
            }
        })?;
        if current != plan.before || connection.context != plan.view.context {
            return Err(PlanError::Preconditions);
        }
        if expired() {
            return Err(PlanError::Expired);
        }
        if scope.cancelled() {
            return Err(PlanError::Cancelled);
        }
        let time = now();
        let record = ExecutionRecord {
            schema_version: 1,
            tool_id: InventoryTool::default(),
            id: id.to_string(),
            action: action.record(),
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
        scope.log("向已核对的本地引擎提交操作");
        let changed = connection.change(&target.id, action);
        self.record(id, |r| {
            r.steps[1].status = if changed.is_ok() {
                StepStatus::Completed
            } else {
                StepStatus::Failed
            };
            if changed.is_ok() {
                r.steps[2].status = StepStatus::Running;
            }
        })?;
        let checked = changed.map_err(PlanError::Capability).and_then(|_| {
            scope.log("核对容器状态与启动时间");
            let result = source
                .connect(&token)
                .and_then(|current| {
                    if current.key == target.engine_key {
                        current.inspect(&target.id)
                    } else {
                        Err("Docker 引擎已变化")
                    }
                })
                .is_ok_and(|after| action.verified(&current, &after));
            if result {
                Ok(())
            } else {
                Err(PlanError::Verification)
            }
        });
        if changed.is_ok() {
            self.record(id, |r| {
                r.steps[2].status = if checked.is_ok() {
                    StepStatus::Completed
                } else {
                    StepStatus::Failed
                }
            })?;
        }
        // 客户端退出或超时不能撤销 daemon 已接受的请求，禁止重放或发起反向操作。
        if let Err(error) = checked {
            if scope.cancelled() {
                self.finish(id, ExecutionStatus::Cancelled, Outcome::Cancelled)?;
                return Err(PlanError::Cancelled);
            }
            if changed.is_ok() {
                operations::partial(id);
                return self.finish(id, ExecutionStatus::Partial, Outcome::StepFailed);
            }
            self.finish(id, ExecutionStatus::Failed, Outcome::StepFailed)?;
            return Err(error);
        }
        self.finish(id, ExecutionStatus::Completed, Outcome::Verified)
    }
}

#[cfg(all(test, unix))]
#[path = "tests/docker_containers.rs"]
mod tests;
