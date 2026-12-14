use super::*;
use serde_json::{json, Value};
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
};

const PRIVATE: &str = "PRIVATE_VALUE";
struct Fixture {
    _tmp: tempfile::TempDir,
    dir: PathBuf,
    data: PathBuf,
    node: PathBuf,
    service: OperationPlanService,
}
fn serial() -> std::sync::MutexGuard<'static, ()> {
    operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let dir = root.join("演示 repo");
        let data = root.join("tooling");
        let prefix = data.join("installs/node/22.1.0");
        let node = prefix.join("bin/node");
        let npm = prefix.join("lib/node_modules/npm");
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(node.parent().unwrap()).unwrap();
        fs::create_dir_all(npm.join("bin")).unwrap();
        fs::write(npm.join("bin/npm-cli.js"), "").unwrap();
        fs::write(
            npm.join("package.json"),
            r#"{"name":"npm","version":"10.8.0"}"#,
        )
        .unwrap();
        let deps = json!({"@sample/lib":"^1.0.0"});
        let pkg = json!({"name":"demo","version":"1.0.0","dependencies":deps,"engines":{"node":"22"},"scripts":{"prepare":PRIVATE},"config":{"key":PRIVATE}});
        let lock = json!({"lockfileVersion":3,"packages":{"":{"dependencies":deps},"node_modules/@sample/lib":{
            "version":"1.0.1","resolved":"https://registry.npmjs.org/@sample/lib/-/lib-1.0.1.tgz","integrity":format!("sha512-{}==","a".repeat(86)), "hasInstallScript":true
        }}});
        fs::write(dir.join("package.json"), pkg.to_string()).unwrap();
        fs::write(dir.join("package-lock.json"), lock.to_string()).unwrap();
        let service = OperationPlanService::new(root.join("journal/operations-v1.json"));
        let f = Self {
            _tmp: temp,
            dir,
            data,
            node,
            service,
        };
        f.script("");
        f
    }
    fn script(&self, behavior: &str) {
        let script = r#"#!/bin/sh
set -eu
if [ "$1" = --version ]; then echo v22.1.0; exit 0; fi
if [ "$2" = --version ]; then echo 10.8.0; exit 0; fi
[ "$2" = ci ] && [ "$3" = --ignore-scripts ] || exit 2
[ "$HOME" = "$PWD/.home" ] && [ "$PWD" != "PROJECT_DIR" ] || exit 3
! /usr/bin/grep -q 'PRIVATE_VALUE' package.json || exit 4
echo PRIVATE_VALUE >&2
echo called > "PROJECT_DIR/../called"
BEHAVIOR
/bin/mkdir -p node_modules/@sample/lib
echo '{"name":"@sample/lib","version":"1.0.1"}' > node_modules/@sample/lib/package.json
"#
        .replace("BEHAVIOR", behavior)
        .replace("PROJECT_DIR", self.dir.to_str().unwrap());
        fs::write(&self.node, script).unwrap();
        fs::set_permissions(&self.node, fs::Permissions::from_mode(0o755)).unwrap();
    }
    fn preview(&self) -> Result<NpmPreview, PlanError> {
        self.service.prepare_npm(&self.dir, Some(&self.data))
    }
    fn plan(&self) -> String {
        let p = self.preview().unwrap();
        let view = serde_json::to_string(&p).unwrap();
        assert!(!view.contains(PRIVATE));
        assert!(view.contains("prepare"));
        let Decision::Install { plan_id, .. } = p.decision else {
            panic!("{view}")
        };
        plan_id
    }
    fn edit(&self, file: &str, f: impl FnOnce(&mut Value)) {
        let path = self.dir.join(file);
        let mut content: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        f(&mut content);
        fs::write(path, content.to_string()).unwrap();
    }
    fn no_write(&self) {
        assert!(!self.dir.join("node_modules").exists());
        assert!(!self.dir.parent().unwrap().join("called").exists());
    }
}

#[test]
fn explicit_first_install_is_isolated_verified_and_not_repeated() {
    let _guard = serial();
    let f = Fixture::new();
    let manifest = fs::read(f.dir.join("package.json")).unwrap();
    let id = f.plan();
    f.no_write();
    let result = f.service.execute_npm(&id).unwrap();
    assert_eq!(result.status, ExecutionStatus::Completed);
    assert!(result
        .steps
        .iter()
        .all(|s| s.status == StepStatus::Completed));
    assert!(matches!(
        f.service.execute_npm(&id),
        Err(PlanError::Consumed)
    ));
    assert!(matches!(f.preview().unwrap().decision, Decision::Matched));
    assert_eq!(fs::read(f.dir.join("package.json")).unwrap(), manifest);
    let job = operations::list().into_iter().find(|o| o.id == id).unwrap();
    assert!(!job.lines.iter().any(|l| l.contains(PRIVATE)));
    let stored =
        fs::read_to_string(f.dir.parent().unwrap().join("journal/operations-v1.json")).unwrap();
    assert!(!stored.contains(PRIVATE) && !stored.contains("演示 repo"));
    assert!(stored.contains("installNpmDependencies"));
    f.edit("node_modules/@sample/lib/package.json", |v| {
        v["version"] = "1.0.2".into()
    });
    assert!(matches!(f.preview().unwrap().decision, Decision::Preserve));
    fs::write(f.dir.join(".npmrc"), PRIVATE).unwrap();
    assert!(matches!(f.preview().unwrap().decision, Decision::Preserve));
}
#[test]
fn existing_empty_directory_and_links_are_never_replaced() {
    let _guard = serial();
    let f = Fixture::new();
    let id = f.plan();
    let target = f.dir.join("node_modules");
    fs::create_dir(&target).unwrap();
    assert!(f.service.execute_npm(&id).is_err());
    assert!(matches!(f.preview().unwrap().decision, Decision::Preserve));
    let tmp = tempfile::tempdir().unwrap();
    fs::create_dir(tmp.path().join("node_modules")).unwrap();
    assert!(runtime::publish(tmp.path(), &f.dir, &directory_stamp(&f.dir).unwrap()).is_err());
    assert!(tmp.path().join("node_modules").exists());
    fs::remove_dir(&target).unwrap();
    symlink(&f.data, &target).unwrap();
    assert!(f.preview().is_err());
    fs::remove_file(&target).unwrap();
    let lock = f.dir.join("package-lock.json");
    fs::rename(&lock, f.data.join("elsewhere")).unwrap();
    symlink(f.data.join("elsewhere"), &lock).unwrap();
    assert!(f.preview().is_err());
    f.no_write();
}
#[test]
fn declaration_or_runtime_changes_require_fresh_approval() {
    let _guard = serial();
    for file in [
        "package.json",
        "package-lock.json",
        ".nvmrc",
        "bin/node",
        "yarn.lock",
        ".npmrc",
    ] {
        let f = Fixture::new();
        let id = f.plan();
        let path = if file == "bin/node" {
            f.node.clone()
        } else {
            f.dir.join(file)
        };
        let mut content = fs::read(&path).unwrap_or_default();
        content.push(b' ');
        fs::write(path, content).unwrap();
        assert!(f.service.execute_npm(&id).is_err(), "{file}");
        f.no_write();
    }
}
#[test]
fn plans_expire_are_replaced_and_revoked_on_module_cycle() {
    let _guard = serial();
    let f = Fixture::new();
    let first = f.plan();
    let next = f.plan();
    assert!(matches!(
        f.service.execute_npm(&first),
        Err(PlanError::Consumed)
    ));
    lock(&f.service.state).npm_plans[0].expires_at = now();
    assert!(matches!(
        f.service.execute_npm(&next),
        Err(PlanError::Expired)
    ));
    let id = f.plan();
    assert!(f.service.cancel_pending(&id));
    assert!(matches!(
        f.service.execute_npm(&id),
        Err(PlanError::Consumed)
    ));
    let id = f.plan();
    crate::modules::tests::cycle_module(
        "development",
        &f.service,
        &crate::ai_workspace::Service::default(),
    );
    assert!(matches!(
        f.service.execute_npm(&id),
        Err(PlanError::Consumed)
    ));
    f.no_write();
}
#[test]
fn untrusted_sources_and_incomplete_locks_do_not_get_plans() {
    for (field, bad) in [
        ("version", json!("2.0.0")),
        ("resolved", json!("https://other.invalid/PRIVATE_VALUE")),
        ("dependencies", json!({"x":"file:../PRIVATE_VALUE"})),
        ("integrity", json!("")),
        ("link", json!(true)),
    ] {
        let f = Fixture::new();
        f.edit("package-lock.json", |v| {
            v["packages"]["node_modules/@sample/lib"][field] = bad
        });
        let err = f.preview().unwrap_err().to_string();
        assert!(!err.contains(PRIVATE));
        f.no_write();
    }
    let f = Fixture::new();
    f.edit("package.json", |v| v["dependencies"]["foo"] = "1".into());
    assert!(f.preview().unwrap_err().to_string().contains("不一致"));
    f.no_write();
}
#[test]
fn missing_tools_and_conflicting_runtime_requirements_have_no_approval() {
    let f = Fixture::new();
    assert!(matches!(
        f.service.prepare_npm(&f.dir, None).unwrap().decision,
        Decision::Blocked { .. }
    ));
    fs::write(f.dir.join(".nvmrc"), "18").unwrap();
    assert!(matches!(
        f.preview().unwrap().decision,
        Decision::Blocked { .. }
    ));
    f.no_write();
}
#[test]
fn failures_and_mid_install_changes_never_publish_staging() {
    let _guard = serial();
    for behavior in [
        "exit 42",
        "exit 0",
        r#"echo " " >> "PROJECT_DIR/package-lock.json""#,
    ] {
        let f = Fixture::new();
        f.script(behavior);
        let id = f.plan();
        let err = f.service.execute_npm(&id).unwrap_err();
        assert!(!err.to_string().contains(PRIVATE));
        assert!(!f.dir.join("node_modules").exists());
        assert_eq!(f.service.records().0[0].status, ExecutionStatus::Failed);
    }
}
#[test]
fn cancel_reaps_worker_and_skips_publication() {
    let _guard = serial();
    let f = Fixture::new();
    f.script("/bin/sleep 10");
    let id = f.plan();
    let marker = f.dir.parent().unwrap().join("called");
    let worker = std::thread::spawn({
        let id = id.clone();
        move || {
            for _ in 0..250 {
                if marker.exists() {
                    operations::cancel(&id).unwrap();
                    return;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            panic!("worker did not start");
        }
    });
    assert!(matches!(
        f.service.execute_npm(&id),
        Err(PlanError::Cancelled)
    ));
    worker.join().unwrap();
    assert!(!f.dir.join("node_modules").exists());
    assert_eq!(f.service.records().0[0].status, ExecutionStatus::Cancelled);
}
