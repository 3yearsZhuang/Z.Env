//! Docker context 切换的操作计划：签发、单次消费、执行与失败回滚。
//! 这是路线 B 的第一个写操作。它不复用 inventory 快照绑定——容器的 context
//! 与"哪个 runtime 安装实例"无关，强行套用 `InventoryTool` 会破坏清单语义。
//! 执行前同时检查 Docker 配置指纹和同名 context 对应的实际端点。
use super::{lock, model::*, now, OperationPlanService, PlanError, StepKind};
use crate::operations;
use crate::runtime_context::ConfigSnapshot;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const TTL_MS: u64 = 120_000;

/// context 切换的请求意图。只允许"切到某个已存在的 context"，
/// 不接受任意命令、不接受 endpoint 覆盖。
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SwitchContextIntent {
    pub target: String,
}

/// 已签发的 context 计划；与工具计划并列存放，互不干扰。
#[derive(Clone)]
pub(super) struct StoredContextPlan {
    pub view: OperationPlan,
    pub target: String,
    pub snapshot: ConfigSnapshot,
    pub consumed: bool,
    started: std::time::Instant,
}

impl StoredContextPlan {
    fn expired(&self) -> bool {
        now() >= self.view.expires_at || self.started.elapsed() >= Duration::from_millis(TTL_MS)
    }
}

impl OperationPlanService {
    /// 签发 context 切换计划。读 `docker context ls` 确认目标存在并记录配置指纹。
    pub fn preview_context_switch(
        &self,
        intent: SwitchContextIntent,
    ) -> Result<OperationPlan, PlanError> {
        let target = intent.target.trim().to_string();
        if target.is_empty() {
            return Err(PlanError::Unsupported);
        }
        // 名称边界先于任何命令执行与文件读取。
        crate::runtime_context::ContextTarget {
            name: target.clone(),
            endpoint: String::new(),
        }
        .validate()
        .map_err(|_| PlanError::Unsupported)?;

        // 预览只能看一份配置，执行也只能写同一份：先定下配置文件，再从它反推
        // CLI 的配置目录。两处若各取各的，就会出现"预览看 A、实际写 B"。
        let explicit_config = lock(&self.state).context_config.clone();
        let config_dir = explicit_config
            .as_ref()
            .and_then(|path| path.parent().map(std::path::Path::to_path_buf));
        let contexts = crate::runtimes::docker_contexts_in(config_dir.as_deref());
        let found = contexts
            .iter()
            .find(|c| c.name == target)
            .ok_or(PlanError::Capability("目标 context 不存在，请刷新后重试"))?;
        if found.endpoint.is_empty() {
            return Err(PlanError::Capability("目标 context 未报告端点。"));
        }
        if explicit_config.is_none()
            && ["DOCKER_CONTEXT", "DOCKER_HOST"]
                .iter()
                .any(|key| std::env::var_os(key).is_some_and(|value| !value.is_empty()))
        {
            return Err(PlanError::Capability("当前连接由 DOCKER_CONTEXT 或 DOCKER_HOST 指定。请先在启动环境中取消覆盖，再切换默认上下文。"));
        }
        if found.current {
            return Err(PlanError::Capability("该 context 已经是当前上下文"));
        }
        if let Some(error) = &found.error {
            return Err(PlanError::Capability(if error.is_empty() {
                "目标 context 不可用"
            } else {
                "目标 context 当前不可用，请先启动对应引擎"
            }));
        }

        let snapshot = match explicit_config {
            Some(path) => crate::runtime_context::capture_at(path),
            None => crate::runtime_context::capture(),
        }
        .map_err(|_| PlanError::EvidenceUnavailable)?;
        let previous = crate::runtime_context::current_context_at(&snapshot.path)
            .unwrap_or_else(|| "default".into());
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(std::path::PathBuf::from)
            .unwrap_or_default();
        let created_at = now();
        let plan_id = format!("ctx-{created_at:x}-{}", self.sequence_for_plan());

        let steps = vec![
            PlanStep {
                kind: StepKind::Preflight,
                title: "核对 context 与配置指纹".into(),
                program: None,
                argv: vec![],
                cwd: home.to_string_lossy().into(),
                environment_keys: vec!["HOME".into()],
            },
            PlanStep {
                kind: StepKind::Command,
                title: format!("切换 Docker context 到 {target}"),
                program: Some("docker".into()),
                argv: vec!["context".into(), "use".into(), target.clone()],
                cwd: home.to_string_lossy().into(),
                environment_keys: vec!["HOME".into(), "PATH".into()],
            },
            PlanStep {
                kind: StepKind::Verify,
                title: "确认 docker context show 与目标一致".into(),
                program: Some("docker".into()),
                argv: vec!["context".into(), "show".into()],
                cwd: home.to_string_lossy().into(),
                environment_keys: vec!["HOME".into(), "PATH".into()],
            },
        ];

        let view = OperationPlan {
            schema_version: 1,
            tool_id: crate::inventory::query::InventoryTool::Node,
            plan_id,
            created_at,
            expires_at: created_at.saturating_add(TTL_MS),
            snapshot_generation: String::new(),
            snapshot_request_id: String::new(),
            action: Action::SwitchContext,
            target: PlanTarget {
                provider_package: crate::domain::ProviderPackage {
                    provider_id: crate::domain::ProviderId::Path,
                    package_id: format!("docker-context:{target}"),
                    kind: crate::domain::PackageKind::Executable,
                    platform: current_platform(),
                },
                installation_id: None,
                locator: Some(found.endpoint.clone()),
            },
            capability: Capability {
                can_preview: true,
                can_execute: true,
                reason: None,
            },
            version_promise: previous.clone(),
            configuration: ConfigFingerprint {
                path: snapshot.path.to_string_lossy().into(),
                canonical_path: None,
                exists: snapshot.original.is_some(),
                sha256: snapshot.fingerprint.clone(),
            },
            configuration_change: format!("{previous} → {target}"),
            permission: "改写当前用户的 Docker 配置；不需要管理员权限".into(),
            rollback: format!("失败时把 currentContext 恢复为 {previous}"),
            steps,
            impact: vec![
                "只改写 ~/.docker/config.json 的 currentContext".into(),
                "不修改 DOCKER_HOST 环境变量与 shell 配置".into(),
                "不触碰镜像、容器、卷与 context 端点数据".into(),
            ],
            configuration_diff: vec![ConfigurationDiff {
                path: snapshot.path.to_string_lossy().into(),
                field: "currentContext".into(),
                before: Some(previous),
                after: Some(target.clone()),
            }],
        };
        let stored = StoredContextPlan {
            view: view.clone(),
            target,
            snapshot,
            consumed: false,
            started: std::time::Instant::now(),
        };
        {
            let mut state = lock(&self.state);
            state.context_plans.push_front(stored);
            state.context_plans.truncate(16);
        }
        Ok(view)
    }

    /// 执行已签发的 context 计划：写锁、单次消费、取消与回滚复用既有机制。
    pub fn execute_context(&self, plan_id: String) -> Result<ExecutionRecord, PlanError> {
        let stored = {
            let mut state = lock(&self.state);
            if state.journal_failed {
                return Err(PlanError::Journal);
            }
            let index = state
                .context_plans
                .iter()
                .position(|p| p.view.plan_id == plan_id && !p.consumed)
                .ok_or(PlanError::Consumed)?;
            if !state.context_plans[index].view.capability.can_execute {
                return Err(PlanError::Disabled);
            }
            if state.context_plans[index].expired() {
                state.context_plans.remove(index);
                return Err(PlanError::Expired);
            }
            // 单次消费：取出即标记，之后的同 ID 请求一律 Consumed。
            state.context_plans[index].consumed = true;
            state.context_plans[index].clone()
        };

        let target = stored.target.clone();
        let snapshot = stored.snapshot.clone();
        let view = stored.view.clone();
        let label = format!("切换 Docker context 到 {target}");
        let plan_failure: std::sync::Mutex<Option<PlanError>> = std::sync::Mutex::new(None);
        let service = self.clone();

        let result = operations::run_scoped(Some(plan_id.clone()), &label, |scope| {
            let id = scope.id();
            let run = (|| -> Result<ExecutionRecord, PlanError> {
                scope.log("核对 Docker 配置指纹");
                snapshot
                    .revalidate()
                    .map_err(|_| PlanError::Preconditions)?;
                if scope.cancelled() {
                    return Err(PlanError::Cancelled);
                }

                // 同名 context 的元数据可在 config.json 不变时被重新指向另一个引擎。
                let contexts = crate::runtimes::docker_contexts_in(snapshot.path.parent());
                if !contexts.iter().any(|c| {
                    c.name == target
                        && !c.current
                        && c.error.is_none()
                        && Some(c.endpoint.as_str()) == view.target.locator.as_deref()
                }) {
                    return Err(PlanError::Preconditions);
                }
                snapshot
                    .revalidate()
                    .map_err(|_| PlanError::Preconditions)?;
                if scope.cancelled() {
                    return Err(PlanError::Cancelled);
                }
                if stored.expired() {
                    return Err(PlanError::Expired);
                }
                let created_at = now();
                let record = ExecutionRecord {
                    schema_version: 1,
                    tool_id: view.tool_id,
                    id: id.into(),
                    action: Action::SwitchContext,
                    status: ExecutionStatus::Running,
                    created_at,
                    updated_at: created_at,
                    steps: view
                        .steps
                        .iter()
                        .map(|s| ExecutionStep {
                            kind: s.kind,
                            // 预检刚在上方通过；记录在此刻建立，因此它已是完成态。
                            // 其余步骤仍待执行，失败时由 finish 标记为 skipped。
                            status: if s.kind == StepKind::Preflight {
                                StepStatus::Completed
                            } else {
                                StepStatus::Planned
                            },
                        })
                        .collect(),
                    outcome: None,
                    compensation: None,
                };
                {
                    let mut state = lock(&service.state);
                    if let Err(error) = state.journal.push(record) {
                        state.journal_failed = true;
                        return Err(error);
                    }
                }

                scope.log(format!("切换 currentContext → {target}"));
                // 由 docker CLI 单独写入：它知道 context 元数据在哪里。
                // 手写 JSON 再让 CLI 写一遍既冗余，也会在 CLI 失败时把
                // CLI 自己已经写好的结果回滚掉。我们只负责预检与验证。
                let changed = true;
                let command = (|| -> Result<(), PlanError> {
                    let out = crate::process::output(
                        crate::runtime_context::docker(&snapshot).args(["context", "use", &target]),
                        Duration::from_secs(30),
                    )
                    .map_err(|_| PlanError::Command)?;
                    if !out.status.success() {
                        return Err(PlanError::Command);
                    }
                    Ok(())
                })();

                if let Err(error) = command {
                    record_step(&service, id, StepKind::Command, StepStatus::Failed);
                    // 变更已发生：无论失败原因如何都要尝试回滚并核对残留。
                    if changed {
                        record_compensating(&service, id);
                        let outcome = match restore_context(&snapshot) {
                            Ok(()) => CompensationOutcome::Completed,
                            Err(_) => CompensationOutcome::Failed,
                        };
                        record_compensation(&service, id, outcome);
                        if outcome == CompensationOutcome::Failed {
                            finish(
                                &service,
                                id,
                                ExecutionStatus::Failed,
                                Outcome::CompensationConflict,
                            );
                            return Err(PlanError::BindingConflict);
                        }
                    }
                    finish(&service, id, ExecutionStatus::Failed, Outcome::StepFailed);
                    return Err(error);
                }
                record_step(&service, id, StepKind::Command, StepStatus::Completed);

                if scope.cancelled() {
                    // 已切换：取消不再回滚（用户可能确实想要这个结果），但状态必须诚实。
                    finish(&service, id, ExecutionStatus::Cancelled, Outcome::Cancelled);
                    return Err(PlanError::Cancelled);
                }

                scope.log("核对 docker context show");
                if crate::runtime_context::verify(&target, &snapshot).is_err() {
                    record_step(&service, id, StepKind::Verify, StepStatus::Failed);
                    record_compensating(&service, id);
                    let outcome = match restore_context(&snapshot) {
                        Ok(()) => CompensationOutcome::Completed,
                        Err(_) => CompensationOutcome::Failed,
                    };
                    record_compensation(&service, id, outcome);
                    finish(&service, id, ExecutionStatus::Failed, Outcome::StepFailed);
                    return Err(PlanError::Verification);
                }
                record_step(&service, id, StepKind::Verify, StepStatus::Completed);
                finish(
                    &service,
                    id,
                    ExecutionStatus::Completed,
                    Outcome::ContextSwitched,
                );
                // 记录已落盘，回读一次让调用方拿到最终状态。
                current_record(&service, id).ok_or(PlanError::Journal)
            })();
            if let Err(error) = &run {
                *plan_failure
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(error.clone());
            }
            run.map_err(|e| crate::error::AppError::Other(e.to_string()))
        });

        result.map_err(|_| {
            plan_failure
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .take()
                .unwrap_or(PlanError::Execution("context 切换失败".into()))
        })
    }

    /// 计划 ID 的单调后缀，避免同一毫秒内两次预览撞 ID。
    fn sequence_for_plan(&self) -> u64 {
        let mut state = lock(&self.state);
        state.sequence = state.sequence.wrapping_add(1);
        state.sequence
    }
}

fn record_step(service: &OperationPlanService, id: &str, kind: StepKind, status: StepStatus) {
    let _ = service.record(id, |record| {
        if let Some(step) = record.steps.iter_mut().find(|s| s.kind == kind) {
            step.status = status;
        }
    });
}

fn record_compensating(service: &OperationPlanService, id: &str) {
    let _ = service.record(id, |record| {
        record.steps.push(ExecutionStep {
            kind: StepKind::Compensate,
            status: StepStatus::Running,
        });
    });
}

fn record_compensation(service: &OperationPlanService, id: &str, outcome: CompensationOutcome) {
    let _ = service.record(id, |record| {
        record.compensation = Some(outcome);
        if let Some(step) = record
            .steps
            .iter_mut()
            .find(|s| s.kind == StepKind::Compensate)
        {
            step.status = if outcome == CompensationOutcome::Completed {
                StepStatus::Completed
            } else {
                StepStatus::Failed
            };
        }
    });
}

fn finish(service: &OperationPlanService, id: &str, status: ExecutionStatus, outcome: Outcome) {
    let _ = service.record(id, |record| {
        record.status = status;
        record.outcome = Some(outcome);
        for step in &mut record.steps {
            if step.status == StepStatus::Planned {
                step.status = StepStatus::Skipped;
            }
        }
    });
}

fn current_platform() -> crate::domain::Platform {
    if cfg!(target_os = "macos") {
        crate::domain::Platform::Macos
    } else if cfg!(windows) {
        crate::domain::Platform::Windows
    } else {
        crate::domain::Platform::Linux
    }
}

/// 回读 journal 中的最终记录；记录缺失说明写盘失败。
fn current_record(service: &OperationPlanService, id: &str) -> Option<ExecutionRecord> {
    let state = lock(&service.state);
    state.journal.records.iter().find(|r| r.id == id).cloned()
}

#[cfg(all(test, unix))]
impl StoredContextPlan {
    /// 仅测试：直接构造计划，绕开 `docker context ls` 探测。
    pub(super) fn for_test(view: OperationPlan, target: &str, snapshot: ConfigSnapshot) -> Self {
        Self {
            view,
            target: target.into(),
            snapshot,
            consumed: false,
            started: std::time::Instant::now(),
        }
    }
}

/// 回滚：优先让 CLI 切回原 context（与切换走同一条路径，语义一致）；
/// CLI 不可用时退回到直接还原配置内容，保证总有一条退路。
fn restore_context(
    snapshot: &crate::runtime_context::ConfigSnapshot,
) -> Result<(), crate::error::AppError> {
    let previous = snapshot
        .original
        .as_deref()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .and_then(|doc| {
            doc.get("currentContext")
                .and_then(serde_json::Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| "default".into());

    let probe = crate::runtime_context::ContextTarget {
        name: previous.clone(),
        endpoint: String::new(),
    };
    if probe.validate().is_ok() {
        if let Ok(out) = crate::process::output(
            crate::runtime_context::docker(snapshot).args(["context", "use", &previous]),
            Duration::from_secs(30),
        ) {
            if out.status.success() {
                return Ok(());
            }
        }
    }
    // CLI 回滚失败或无可用目标时，直接还原预览时的原内容。
    crate::runtime_context::rollback(snapshot)
}
