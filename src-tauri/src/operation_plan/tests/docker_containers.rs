use super::*;
use std::{fs, os::unix::fs::PermissionsExt, path::Path};

const SCRIPT: &str = r#"#!/bin/sh
set -eu
cd "$DOCKER_CONFIG"
if [ "$1" = context ]; then
  printf '{"Name":"%s","Current":true,"DockerEndpoint":"%s"}\n' "$(cat context)" "$(cat endpoint)"
  exit 0
fi
test "$1" = --host
test "$2" = "$(cat endpoint)"
shift 2
if [ "$1" = info ]; then cat engine;exit 0;fi
test "$1" = container
id=$(cat id)
case "$2" in
  ls)
    printf '{"id":"%s","name":"api","image":"sample:test","state":"%s","ports":"","status":"Up","project":"sample","service":"api"}\n' "$id" "$(cat state)"
    ;;
  inspect)
    test "$5" = "$id"
    printf '{"id":"%s","name":"/api","imageId":"sha256:sample","state":"%s","started":"%s","finished":"end","autoRemove":%s,"restarts":0}\n' "$id" "$(cat state)" "$(cat started)" "$(cat remove)"
    ;;
  start|restart|stop)
    test "$3" = "$id" && test "$#" = 3
    echo "$2" >> writes
    echo PRIVATE_OUTPUT
    if test -f fail;then exit 9;fi
    if test -f stall;then sleep 15;fi
    if test -f noop;then exit 0;fi
    if test "$2" = stop; then echo exited > state
    else echo running > state;echo "$2-$(cat started)" > started;fi
    ;;
  *) exit 42;;
esac
"#;
struct Fixture {
    temp: tempfile::TempDir,
    service: OperationPlanService,
    source: Source,
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let program = path.join("docker");
        fs::write(&program, SCRIPT).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        for (file, value) in [
            ("config.json", "{}"),
            ("state", "running"),
            ("started", "first"),
            ("remove", "false"),
            ("engine", "engine-one"),
            ("endpoint", "unix:///tmp/fake.sock"),
            ("context", "local"),
        ] {
            fs::write(path.join(file), value).unwrap();
        }
        fs::write(path.join("id"), "a".repeat(64)).unwrap();
        let source = Source::fixture(path);
        let service = OperationPlanService::new(path.join("journal/operations-v1.json"));
        Self {
            temp,
            service,
            source,
        }
    }
    fn root(&self) -> &Path {
        self.temp.path()
    }
    fn set(&self, path: &str, value: &str) {
        fs::write(self.root().join(path), value).unwrap();
    }
    fn target(&self) -> ContainerRef {
        let data = self
            .source
            .connect(&CancellationToken::default())
            .unwrap()
            .inventory()
            .unwrap();
        let row = &data.containers[0];
        ContainerRef {
            engine_key: data.engine_key,
            id: row.id.clone(),
            name: row.name.clone(),
            state: row.state.clone(),
        }
    }
    fn plan(&self, action: ContainerAction) -> String {
        self.service
            .prepare_container(&self.source, self.target(), action)
            .unwrap()
            .plan_id
    }
    fn execute(&self, id: String) -> Result<ExecutionRecord, PlanError> {
        self.service.execute_container_using(&self.source, id)
    }
}
#[test]
fn local_docker_actions_require_distinct_plans_and_verify_effects() {
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    for action in [
        ContainerAction::Stop,
        ContainerAction::Start,
        ContainerAction::Restart,
    ] {
        let id = f.plan(action);
        let result = f.execute(id.clone()).unwrap();
        assert_eq!(result.status, ExecutionStatus::Completed);
        assert_eq!(result.outcome, Some(Outcome::Verified));
        assert_eq!(result.action, action.record());
        assert!(result
            .steps
            .iter()
            .all(|s| s.status == StepStatus::Completed));
        assert!(matches!(f.execute(id.clone()), Err(PlanError::Consumed)));
        let job = operations::list()
            .into_iter()
            .find(|job| job.id == id)
            .unwrap();
        assert!(!job.lines.iter().any(|line| line.contains("PRIVATE_OUTPUT")));
    }
    assert_eq!(
        fs::read_to_string(f.root().join("writes")).unwrap(),
        "stop\nstart\nrestart\n"
    );
    let document = fs::read_to_string(f.root().join("journal/operations-v1.json")).unwrap();
    for private in [
        "PRIVATE_OUTPUT",
        "/tmp/fake.sock",
        "sample:test",
        "api",
        &"a".repeat(64),
    ] {
        assert!(!document.contains(private));
    }
}
#[test]
fn docker_revalidates_selected_context_daemon_socket_config_and_generation() {
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    for (field, value) in [
        ("context", "other"),
        ("endpoint", "unix:///different.sock"),
        ("engine", "engine-two"),
        ("config.json", "{ }"),
        ("started", "new"),
        ("state", "exited"),
        ("remove", "true"),
        ("id", &"b".repeat(64)),
    ] {
        let f = Fixture::new();
        let id = f.plan(ContainerAction::Restart);
        f.set(field, value);
        assert!(f.execute(id).is_err(), "{field}");
        assert!(!f.root().join("writes").exists());
    }
}
#[test]
fn docker_blocks_auto_remove_remote_and_incompatible_requests() {
    let f = Fixture::new();
    let target = f.target();
    assert!(f
        .service
        .prepare_container(&f.source, target.clone(), ContainerAction::Start)
        .is_err());
    f.set("remove", "true");
    assert!(f
        .service
        .prepare_container(&f.source, target.clone(), ContainerAction::Stop)
        .unwrap_err()
        .to_string()
        .contains("--rm"));
    f.set("endpoint", "ssh://example.invalid");
    assert!(f.source.connect(&CancellationToken::default()).is_err());
    assert!(!f.root().join("writes").exists());
    assert!(!f.root().join("journal").exists());
}
#[test]
fn docker_does_not_replay_expired_or_cancelled_plans() {
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    let id = f.plan(ContainerAction::Stop);
    assert!(f.service.cancel_pending(&id));
    assert!(matches!(f.execute(id), Err(PlanError::Consumed)));
    let id = f.plan(ContainerAction::Stop);
    lock(&f.service.state).container_plans[0].view.expires_at = 0;
    assert!(matches!(f.execute(id), Err(PlanError::Expired)));
    let id = f.plan(ContainerAction::Stop);
    let busy = operations::run(None, "其他任务", |_| {
        assert!(f.execute(id).is_err());
        Ok(())
    });
    assert!(busy.is_ok());
    assert!(!f.root().join("writes").exists());
}
#[test]
fn docker_distinguishes_command_failure_from_unverified_restart() {
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    f.set("noop", "");
    let result = f.execute(f.plan(ContainerAction::Restart)).unwrap();
    assert_eq!(result.status, ExecutionStatus::Partial);
    assert_eq!(result.steps[2].status, StepStatus::Failed);
    f.set("fail", "");
    assert!(f.execute(f.plan(ContainerAction::Stop)).is_err());
    let r = &f.service.records().0[0];
    assert_eq!(r.status, ExecutionStatus::Failed);
    assert_eq!(r.steps[1].status, StepStatus::Failed);
    assert_eq!(r.steps[2].status, StepStatus::Skipped);
}
#[test]
fn docker_cancel_after_dispatch_records_uncertainty_and_no_compensation() {
    let _guard = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let f = Fixture::new();
    f.set("stall", "");
    let id = f.plan(ContainerAction::Stop);
    std::thread::scope(|s| {
        let worker = s.spawn(|| f.execute(id.clone()));
        let start = Instant::now();
        while !f.root().join("writes").exists() && start.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        operations::cancel(&id).unwrap();
        assert!(matches!(worker.join().unwrap(), Err(PlanError::Cancelled)));
    });
    assert_eq!(f.service.records().0[0].status, ExecutionStatus::Cancelled);
    assert_eq!(
        fs::read_to_string(f.root().join("writes")).unwrap(),
        "stop\n"
    );
}

#[test]
fn disabling_containers_discards_the_unconsumed_plan_without_writing() {
    let f = Fixture::new();
    let plan = f.plan(ContainerAction::Restart);
    crate::modules::tests::cycle_module("containers", &f.service, &Default::default());
    assert!(matches!(f.execute(plan), Err(PlanError::Consumed)));
    assert!(!f.root().join("writes").exists());
}
