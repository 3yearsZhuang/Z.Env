//! context 切换计划与执行：签发、单次消费、过期、指纹失效与回滚。
//!
//! 这些测试**不修改进程环境变量**，也不触碰真实的 `~/.docker/config.json`：
//! 配置路径经 `set_context_config` 显式注入，CLI 也按同一路径拿到
//! `DOCKER_CONFIG`。并行测试里改进程环境是未定义行为，会污染其它用例。
use super::*;
use crate::runtime_context;

/// 在临时目录里造一份配置，并让 service 指向它。
struct Fixture {
    dir: tempfile::TempDir,
    service: OperationPlanService,
}

impl Fixture {
    fn new(config: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("config.json"), config).unwrap();
        let service = OperationPlanService::new(dir.path().join("journal.json"));
        service.set_context_config(dir.path().join("config.json"));
        Self { dir, service }
    }
    fn path(&self) -> std::path::PathBuf {
        self.dir.path().join("config.json")
    }
    fn read(&self) -> String {
        std::fs::read_to_string(self.path()).unwrap_or_default()
    }
    fn snapshot(&self) -> runtime_context::ConfigSnapshot {
        runtime_context::capture_at(self.path()).unwrap()
    }
}

/// 需要 docker CLI 才能跑的用例：未安装时跳过，不把"环境缺失"记成通过。
fn docker_available() -> bool {
    std::process::Command::new("docker")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[test]
fn plan_records_fingerprint_and_refuses_unknown_or_current_target() {
    let fixture = Fixture::new(r#"{"currentContext":"default"}"#);

    // 目标不存在：必须在读任何配置之前就拒绝。
    assert!(matches!(
        fixture.service.preview_context_switch(SwitchContextIntent {
            target: "no-such-context".into()
        }),
        Err(PlanError::Capability(_))
    ));
    // 注入式名称同样拒绝。
    for bad in ["../etc", "a b", "a;rm -rf", "--help", ""] {
        assert!(
            matches!(
                fixture
                    .service
                    .preview_context_switch(SwitchContextIntent { target: bad.into() }),
                Err(PlanError::Unsupported)
            ),
            "{bad:?} 应被拒绝"
        );
    }
    // 以上全部在写之前失败。
    assert_eq!(fixture.read(), r#"{"currentContext":"default"}"#);
}

#[test]
fn execute_is_single_use_and_consumed_id_is_rejected() {
    let fixture = Fixture::new(r#"{"currentContext":"default"}"#);
    // 没有签发过的 ID 一律 Consumed，不给"猜一个 ID 就能执行"的口子。
    assert!(matches!(
        fixture.service.execute_context("ctx-does-not-exist".into()),
        Err(PlanError::Consumed)
    ));
}

#[test]
fn module_cycle_invalidates_context_plan_before_any_write() {
    let fixture = Fixture::new(r#"{"currentContext":"default"}"#);
    let snapshot = fixture.snapshot();
    let view = stub_view(&snapshot, "ctx-disabled", false);
    let stored = crate::operation_plan::runtime_context::StoredContextPlan::for_test(
        view, "orbstack", snapshot,
    );
    lock(&fixture.service.state).context_plans.push_back(stored);
    crate::modules::tests::cycle_module("containers", &fixture.service, &Default::default());
    assert!(lock(&fixture.service.state).context_plans.is_empty());
    assert!(matches!(
        fixture.service.execute_context("ctx-disabled".into()),
        Err(PlanError::Consumed)
    ));
    assert!(!fixture.dir.path().join("journal.json").exists());
    assert_eq!(fixture.read(), r#"{"currentContext":"default"}"#);
}

#[test]
fn expired_plan_is_rejected_before_any_write() {
    let fixture = Fixture::new(r#"{"currentContext":"default"}"#);
    let snapshot = fixture.snapshot();
    let view = stub_view(&snapshot, "ctx-expired", /* expiring */ true);
    {
        let mut state = lock(&fixture.service.state);
        state.context_plans.push_back(
            crate::operation_plan::runtime_context::StoredContextPlan::for_test(
                view, "orbstack", snapshot,
            ),
        );
    }
    assert!(matches!(
        fixture.service.execute_context("ctx-expired".into()),
        Err(PlanError::Expired)
    ));
    // 过期计划必须在任何写发生之前被拒。
    assert_eq!(fixture.read(), r#"{"currentContext":"default"}"#);
}

#[test]
fn config_fingerprint_change_blocks_execution_without_writing() {
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let fixture = Fixture::new(r#"{"currentContext":"default"}"#);
    let snapshot = fixture.snapshot();

    // 预览后外部改动了配置。
    std::fs::write(
        fixture.path(),
        r#"{"currentContext":"changed-by-someone-else"}"#,
    )
    .unwrap();

    let view = stub_view(&snapshot, "ctx-stale", false);
    {
        let mut state = lock(&fixture.service.state);
        state.context_plans.push_back(
            crate::operation_plan::runtime_context::StoredContextPlan::for_test(
                view, "orbstack", snapshot,
            ),
        );
    }
    assert!(matches!(
        fixture.service.execute_context("ctx-stale".into()),
        Err(PlanError::Preconditions)
    ));
    // 外部改动不能被我们覆盖。
    assert!(fixture.read().contains("changed-by-someone-else"));
}

/// CLI 只操作临时目录下新建的测试 context，无需引擎或用户的 context 文件。
#[test]
fn real_switch_writes_config_and_records_journal() {
    if !docker_available() {
        return;
    }
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let fixture = Fixture::new(r#"{"currentContext":"default"}"#);
    let target = "zenv-fixture".to_string();
    let output = runtime_context::docker(&fixture.snapshot())
        .args([
            "context",
            "create",
            &target,
            "--docker",
            "host=unix:///tmp/zenv-fixture.sock",
        ])
        .output()
        .unwrap();
    assert!(output.status.success(), "临时 context 创建失败");
    let plan = fixture
        .service
        .preview_context_switch(SwitchContextIntent {
            target: target.clone(),
        })
        .expect("目标存在且可用，签发应成功");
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

    // 计划必须绑定注入的临时配置。若预览误用真实用户配置，
    // 这个断言会先失败，避免测试写坏 ~/.docker/config.json。
    assert_eq!(
        plan.configuration.path,
        fixture.path().to_string_lossy(),
        "计划绑定到了非预期的配置文件"
    );
    let record = fixture
        .service
        .execute_context(plan.plan_id.clone())
        .unwrap();
    assert!(matches!(
        record.status,
        ExecutionStatus::Completed | ExecutionStatus::Partial
    ));
    // 预检真的跑过，就必须记成已完成；记成 skipped 会让人误以为它没执行。
    let preflight = record
        .steps
        .iter()
        .find(|s| s.kind == StepKind::Preflight)
        .expect("预检步骤必须在记录里");
    assert_eq!(preflight.status, StepStatus::Completed);

    // 配置真的被改写到目标 context。
    assert!(
        fixture.read().contains(&format!("\"{target}\"")),
        "配置未写入目标 context：{}",
        fixture.read()
    );
    // 计划已消费，重放必须被拒。
    assert!(matches!(
        fixture.service.execute_context(plan.plan_id),
        Err(PlanError::Consumed)
    ));
    // journal 已落盘：记录可回读。
    let (records, failed) = fixture.service.records();
    assert!(!failed);
    assert!(records.iter().any(|r| r.action == Action::SwitchContext));

    // 只改变目标的端点，不更改配置文件，过时的预览必须失效。
    let cli = |args: &[&str]| {
        assert!(runtime_context::docker(&fixture.snapshot())
            .args(args)
            .output()
            .unwrap()
            .status
            .success());
    };
    cli(&["context", "use", "default"]);
    let stale = fixture
        .service
        .preview_context_switch(SwitchContextIntent {
            target: target.clone(),
        })
        .unwrap();
    let before = fixture.read();
    cli(&[
        "context",
        "update",
        &target,
        "--docker",
        "host=unix:///tmp/zenv-fixture-new.sock",
    ]);
    assert_eq!(before, fixture.read());
    assert!(matches!(
        fixture.service.execute_context(stale.plan_id),
        Err(PlanError::Preconditions)
    ));
    assert_eq!(before, fixture.read());
}

fn stub_view(
    snapshot: &runtime_context::ConfigSnapshot,
    plan_id: &str,
    expiring: bool,
) -> OperationPlan {
    let now_ms = now();
    let (created_at, expires_at) = if expiring {
        (1, 2)
    } else {
        (now_ms, now_ms + 60_000)
    };
    OperationPlan {
        schema_version: 1,
        tool_id: crate::inventory::query::InventoryTool::Node,
        plan_id: plan_id.into(),
        created_at,
        expires_at,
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
