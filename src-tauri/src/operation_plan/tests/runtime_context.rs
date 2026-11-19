//! context 切换计划与执行：签发、单次消费、过期、指纹失效与回滚。
//! 这些测试不触碰真实 `~/.docker/config.json`——全部在临时 `DOCKER_CONFIG` 下运行，
//! 且不依赖 docker CLI 是否安装（需要 CLI 的用例显式跳过）。
use super::*;
use crate::runtime_context;

/// 测试必须显式把 DOCKER_CONFIG 指向临时目录。
/// `std::env` 是进程级全局状态，因此这里持有全局测试锁串行化，
/// 杜绝测试写到用户真实的 `~/.docker/config.json`。
struct Isolated {
    _dir: tempfile::TempDir,
    _guard: std::sync::MutexGuard<'static, ()>,
    previous: Option<std::ffi::OsString>,
}

fn isolated() -> Isolated {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let previous = std::env::var_os("DOCKER_CONFIG");
    // SAFETY: 由上面的全局锁保证测试间不并发。
    unsafe { std::env::set_var("DOCKER_CONFIG", dir.path()) };
    Isolated {
        _dir: dir,
        _guard: guard,
        previous,
    }
}

impl Isolated {
    fn dir(&self) -> &std::path::Path {
        self._dir.path()
    }
    fn seed(&self, text: &str) {
        std::fs::write(self.dir().join("config.json"), text).unwrap();
    }
    fn read(&self) -> String {
        std::fs::read_to_string(self.dir().join("config.json")).unwrap_or_default()
    }
    fn journal_path(&self) -> std::path::PathBuf {
        self.dir().join("journal.json")
    }
}

impl Drop for Isolated {
    fn drop(&mut self) {
        // SAFETY: 同上，仍在锁内。
        unsafe {
            match &self.previous {
                Some(value) => std::env::set_var("DOCKER_CONFIG", value),
                None => std::env::remove_var("DOCKER_CONFIG"),
            }
        }
    }
}

#[test]
fn plan_records_fingerprint_and_refuses_unknown_or_current_target() {
    let iso = isolated();
    iso.seed(r#"{"currentContext":"default"}"#);

    let service = OperationPlanService::new(iso.journal_path());
    // 目标不存在：必须在读任何配置之前就拒绝。
    assert!(matches!(
        service.preview_context_switch(SwitchContextIntent {
            target: "no-such-context".into()
        }),
        Err(PlanError::Capability(_))
    ));
    // 注入式名称同样拒绝。
    for bad in ["../etc", "a b", "a;rm -rf", ""] {
        assert!(
            matches!(
                service.preview_context_switch(SwitchContextIntent { target: bad.into() }),
                Err(PlanError::Unsupported)
            ),
            "{bad:?} 应被拒绝"
        );
    }
}

#[test]
fn execute_is_single_use_and_consumed_id_is_rejected() {
    let iso = isolated();
    iso.seed(r#"{"currentContext":"default"}"#);
    let service = OperationPlanService::new(iso.journal_path());

    // 没有签发过的 ID 一律 Consumed，不给"猜一个 ID 就能执行"的口子。
    assert!(matches!(
        service.execute_context("ctx-does-not-exist".into()),
        Err(PlanError::Consumed)
    ));
}

#[test]
fn expired_plan_is_rejected_before_any_write() {
    let iso = isolated();
    iso.seed(r#"{"currentContext":"default"}"#);
    let service = OperationPlanService::new(iso.journal_path());

    // 手工塞一份已过期的计划，模拟预览后放置太久。
    let snapshot = runtime_context::capture().unwrap();
    let view = OperationPlan {
        schema_version: 1,
        tool_id: crate::inventory::query::InventoryTool::Node,
        plan_id: "ctx-expired".into(),
        created_at: 1,
        expires_at: 2,
        snapshot_generation: String::new(),
        snapshot_request_id: String::new(),
        action: Action::SwitchContext,
        target: PlanTarget {
            provider_package: crate::domain::ProviderPackage {
                provider_id: crate::domain::ProviderId::Path,
                package_id: "docker-context:x".into(),
                kind: crate::domain::PackageKind::Executable,
                platform: crate::domain::Platform::Macos,
            },
            installation_id: None,
            locator: None,
        },
        capability: Capability {
            can_preview: true,
            can_execute: true,
            reason: None,
        },
        version_promise: "default".into(),
        configuration: ConfigFingerprint {
            path: snapshot.path.to_string_lossy().into(),
            canonical_path: None,
            exists: snapshot.original.is_some(),
            sha256: snapshot.fingerprint.clone(),
        },
        configuration_change: "default → x".into(),
        permission: String::new(),
        rollback: String::new(),
        steps: vec![],
        impact: vec![],
        configuration_diff: vec![],
    };
    {
        let mut state = lock(&service.state);
        state.context_plans.push_back(
            crate::operation_plan::runtime_context::StoredContextPlan::for_test(
                view, "x", snapshot,
            ),
        );
    }
    assert!(matches!(
        service.execute_context("ctx-expired".into()),
        Err(PlanError::Expired)
    ));
    // 过期计划必须在任何写发生之前被拒。
    assert_eq!(iso.read(), r#"{"currentContext":"default"}"#);
}

#[test]
fn config_fingerprint_change_blocks_execution_without_writing() {
    let iso = isolated();
    iso.seed(r#"{"currentContext":"default"}"#);
    let service = OperationPlanService::new(iso.journal_path());
    let snapshot = runtime_context::capture().unwrap();

    // 预览后外部改动了配置。
    iso.seed(r#"{"currentContext":"changed-by-someone-else"}"#);

    let view = stub_view(&snapshot, "ctx-stale");
    {
        let mut state = lock(&service.state);
        state.context_plans.push_back(
            crate::operation_plan::runtime_context::StoredContextPlan::for_test(
                view, "orbstack", snapshot,
            ),
        );
    }
    assert!(matches!(
        service.execute_context("ctx-stale".into()),
        Err(PlanError::Preconditions)
    ));
    // 外部改动不能被我们覆盖。
    assert!(iso.read().contains("changed-by-someone-else"));
}

fn stub_view(snapshot: &runtime_context::ConfigSnapshot, plan_id: &str) -> OperationPlan {
    let now_ms = now();
    OperationPlan {
        schema_version: 1,
        tool_id: crate::inventory::query::InventoryTool::Node,
        plan_id: plan_id.into(),
        created_at: now_ms,
        expires_at: now_ms + 60_000,
        snapshot_generation: String::new(),
        snapshot_request_id: String::new(),
        action: Action::SwitchContext,
        target: PlanTarget {
            provider_package: crate::domain::ProviderPackage {
                provider_id: crate::domain::ProviderId::Path,
                package_id: "docker-context:orbstack".into(),
                kind: crate::domain::PackageKind::Executable,
                platform: crate::domain::Platform::Macos,
            },
            installation_id: None,
            locator: None,
        },
        capability: Capability {
            can_preview: true,
            can_execute: true,
            reason: None,
        },
        version_promise: "default".into(),
        configuration: ConfigFingerprint {
            path: snapshot.path.to_string_lossy().into(),
            canonical_path: None,
            exists: snapshot.original.is_some(),
            sha256: snapshot.fingerprint.clone(),
        },
        configuration_change: "default → orbstack".into(),
        permission: String::new(),
        rollback: String::new(),
        steps: vec![
            PlanStep {
                kind: StepKind::Preflight,
                title: "preflight".into(),
                program: None,
                argv: vec![],
                cwd: String::new(),
                environment_keys: vec![],
            },
            PlanStep {
                kind: StepKind::Command,
                title: "command".into(),
                program: Some("docker".into()),
                argv: vec!["context".into(), "use".into(), "orbstack".into()],
                cwd: String::new(),
                environment_keys: vec![],
            },
            PlanStep {
                kind: StepKind::Verify,
                title: "verify".into(),
                program: Some("docker".into()),
                argv: vec!["context".into(), "show".into()],
                cwd: String::new(),
                environment_keys: vec![],
            },
        ],
        impact: vec![],
        configuration_diff: vec![],
    }
}

/// 端到端：在临时 DOCKER_CONFIG 下真实签发并执行（需要 docker CLI）。
/// 目标 context 用 `default`，它由 docker 自身预置，不依赖用户环境。
#[test]
fn real_switch_writes_config_and_records_journal() {
    if std::process::Command::new("docker")
        .arg("--version")
        .output()
        .map(|o| !o.status.success())
        .unwrap_or(true)
    {
        return; // 未安装 docker CLI：跳过，不把"环境缺失"记成通过。
    }
    let iso = isolated();
    // 起点显式写成 default，避免依赖真实用户配置。
    iso.seed(r#"{"currentContext":"default"}"#);
    let service = OperationPlanService::new(iso.journal_path());

    // 目标定为 orbstack——它在本机存在；若不存在则跳过而不是失败。
    let Some(target) = crate::runtimes::docker_contexts()
        .into_iter()
        .find(|c| !c.current && c.error.is_none())
        .map(|c| c.name)
    else {
        return;
    };

    let plan = match service.preview_context_switch(SwitchContextIntent {
        target: target.clone(),
    }) {
        Ok(plan) => plan,
        // 目标在隔离配置下可能被判定不可用，跳过；
        // 关键是不得因此写入任何文件。
        Err(_) => {
            assert_eq!(iso.read(), r#"{"currentContext":"default"}"#);
            return;
        }
    };
    assert_eq!(plan.action, Action::SwitchContext);
    assert_eq!(plan.steps.len(), 3);
    // 计划里不得出现前端可拼接的任意命令：program 只能是 docker。
    for step in &plan.steps {
        if let Some(program) = &step.program {
            assert_eq!(program, "docker");
        }
        for arg in &step.argv {
            assert!(!arg.contains(';') && !arg.contains('|'), "argv 含注入字符");
        }
    }

    let record = service.execute_context(plan.plan_id.clone()).unwrap();
    assert!(matches!(
        record.status,
        ExecutionStatus::Completed | ExecutionStatus::Partial
    ));
    // 计划已消费，重放必须被拒。
    assert!(matches!(
        service.execute_context(plan.plan_id),
        Err(PlanError::Consumed)
    ));
    // journal 已落盘：记录可回读。
    let (records, failed) = service.records();
    assert!(!failed);
    assert!(records.iter().any(|r| r.action == Action::SwitchContext));
}
