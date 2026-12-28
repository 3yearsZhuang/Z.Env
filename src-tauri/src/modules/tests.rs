use super::*;
fn setup() -> (
    tempfile::TempDir,
    Registry,
    OperationPlanService,
    ai_workspace::Service,
) {
    let t = tempfile::tempdir().unwrap();
    let registry = Registry::new(Some(t.path().join("app/modules-v1.json")));
    let plans = OperationPlanService::new(t.path().join("journal/operations.json"));
    (t, registry, plans, ai_workspace::Service::default())
}
/// 走真实保存路径，不能用手工清空计划队列代替停用与再启用。
pub(crate) fn cycle_module(module: &str, plans: &OperationPlanService, ai: &ai_workspace::Service) {
    let dir = tempfile::tempdir().unwrap();
    let r = Registry::new(Some(dir.path().join("modules-v1.json")));
    let mut enabled = serde_json::to_value(Selection::ALL).unwrap();
    enabled[module] = false.into();
    let off = serde_json::from_value(enabled).unwrap();
    r.save(0, off, plans, ai).unwrap();
    r.save(1, Selection::ALL, plans, ai).unwrap();
}

const AI_ONLY: Selection = Selection {
    development: false,
    ai: true,
    containers: false,
    maintenance: false,
};

#[test]
fn fresh_install_existing_install_and_explicit_selection_are_distinct() {
    let (t, r, p, a) = setup();
    let first = r.load().unwrap();
    assert!(first.first_run);
    assert_eq!(first.settings.enabled, Selection::ALL);
    assert!(!t.path().join("app").exists());
    fs::create_dir(t.path().join("app")).unwrap();
    assert!(!r.load().unwrap().first_run);
    let saved = r.save(0, AI_ONLY, &p, &a).unwrap();
    assert_eq!(saved.settings.revision, 1);
    let reopened = Registry::new(r.path.clone());
    assert_eq!(reopened.load().unwrap().settings.enabled, AI_ONLY);
    assert!(reopened.enter("ai_workspace_load").is_ok());
    for command in [
        "check_mise",
        "get_env_info",
        "system_stats",
        "cache_list",
        "service_list",
        "docker_containers",
        "docker_project_services",
        "runtime_overview",
        "inventory_snapshot",
        "project_npm_plan",
        "project_npm_execute",
        "project_compare_runtime",
        "project_git_baseline",
        "project_launch_plan",
        "project_launch_execute",
        "runtime_context_execute",
        "docker_container_execute",
        "snapshot_export",
        "snapshot_selected_versions",
    ] {
        assert!(reopened.enter(command).is_err(), "{command}");
    }
    assert!(r.save(0, Selection::ALL, &p, &a).is_err());
    assert!(!t.path().join("journal").exists());
}
#[test]
fn project_compose_evidence_only_requires_containers() {
    let (_t, r, p, a) = setup();
    let containers = Selection {
        ai: false,
        containers: true,
        ..AI_ONLY
    };
    r.save(0, containers, &p, &a).unwrap();
    assert!(r.enter("docker_project_services").unwrap().containers());
    assert!(r.enter("project_compare_runtime").is_err());
}

#[test]
fn rejected_first_save_must_not_silently_skip_onboarding() {
    let (_t, r, p, a) = setup();
    assert!(r.load().unwrap().first_run);
    assert_eq!(r.save(1, AI_ONLY, &p, &a).unwrap_err(), CONFLICT);
    assert!(r.load().unwrap().first_run);
    let pending = r.enter("docker_containers").unwrap();
    assert!(r.save(0, AI_ONLY, &p, &a).unwrap_err().contains("任务"));
    drop(pending);
    assert!(Registry::new(r.path.clone()).load().unwrap().first_run);
    let saved = r.save(0, Selection::ALL, &p, &a).unwrap();
    assert!(!saved.first_run);
    assert_eq!(saved.settings.revision, 1);
    assert_eq!(saved.settings.enabled, Selection::ALL);
}

#[test]
fn only_affected_work_blocks_disable_and_optional_scans_hold_both_modules() {
    let (_t, r, p, a) = setup();
    let off = Selection {
        containers: false,
        ..Selection::ALL
    };
    for name in [
        "doctor_run",
        "snapshot_export",
        "docker_container_execute",
        "docker_project_services",
        "runtime_context_plan",
    ] {
        let active = r.enter(name).unwrap();
        assert!(active.containers());
        assert!(r.save(0, off, &p, &a).unwrap_err().contains("任务"));
        assert_eq!(r.load().unwrap().settings.revision, 0);
    }
    let _ai = r.enter("ai_workspace_preview").unwrap();
    r.save(0, off, &p, &a).unwrap();
    for name in ["doctor_run", "snapshot_export"] {
        assert!(!r.enter(name).unwrap().containers());
    }
    assert!(r.enter("docker_container_logs").is_err());
    r.save(1, Selection::ALL, &p, &a).unwrap();
    assert!(r.enter("docker_container_logs").is_ok());
}

#[cfg(unix)]
#[test]
fn saving_releases_the_lock_even_when_a_descriptor_is_still_shared() {
    let (_t, r, plans, ai) = setup();
    let dir = r.path().unwrap().parent().unwrap();
    fs::create_dir(dir).unwrap();
    let writer = SettingsLock::acquire(dir).unwrap();
    let shared = writer.0.try_clone().unwrap();
    assert!(r
        .save(0, AI_ONLY, &plans, &ai)
        .unwrap_err()
        .contains("其他窗口"));
    drop(writer);
    let saved = r.save(0, AI_ONLY, &plans, &ai).unwrap();
    assert_eq!(saved.settings.revision, 1);
    drop(shared);
}

// 在独立测试进程里替换 HOME 和 PATH，不污染并行用例，也不访问真实引擎。
#[cfg(unix)]
#[test]
fn disabled_container_probes_are_absent_from_doctor_and_snapshot() {
    use std::os::unix::fs::PermissionsExt;
    const CHILD: &str = "ZENV_MODULE_PROBE_FIXTURE";
    if std::env::var_os(CHILD).is_none() {
        let home = tempfile::tempdir().unwrap();
        let bin = home.path().join(".local/bin");
        fs::create_dir_all(&bin).unwrap();
        for name in [
            "mise", "git", "brew", "winget", "apt", "pacman", "sw_vers", "docker", "podman",
            "orbctl", "colima",
        ] {
            let path = bin.join(name);
            let script = match name {
                "mise" => "echo '{}'",
                "docker" | "podman" | "orbctl" | "colima" => {
                    r#"echo "$0 $*" >> "$HOME/probes"; exit 1"#
                }
                _ => "exit 1",
            };
            fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", std::thread::current().name().unwrap()])
            .env_clear()
            .env(CHILD, home.path())
            .env("HOME", home.path())
            .env("PATH", bin)
            .current_dir(home.path())
            .output()
            .unwrap();
        assert!(
            output.status.success() && home.path().join("probes").exists(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        return;
    }

    let home = PathBuf::from(std::env::var_os(CHILD).unwrap());
    assert_eq!(std::env::var_os("HOME").unwrap(), home.as_os_str());
    assert_eq!(std::env::var_os("PATH").unwrap(), home.join(".local/bin"));
    assert!(home.join(".local/bin/docker").is_file());
    let r = Registry::local();
    let p = OperationPlanService::new(home.join("journal.json"));
    let ai = ai_workspace::Service::default();
    let off = Selection {
        containers: false,
        ..Selection::ALL
    };
    assert!(r.load().unwrap().first_run);
    r.save(0, off, &p, &ai).unwrap();
    let probes = home.join("probes");
    let path = home.join("snapshot.toml").to_str().unwrap().to_owned();
    let doctor = || {
        crate::doctor_run(r.enter("doctor_run").unwrap())
            .into_iter()
            .find(|c| c.id == "container-runtime")
            .unwrap()
    };
    let export = || {
        crate::snapshot_export(r.enter("snapshot_export").unwrap(), path.clone(), false).unwrap()
    };
    let check = doctor();
    assert_eq!(check.level, crate::doctor::DoctorLevel::Skipped);
    assert!(!check.fixable);
    assert!(export().containers_skipped);
    let preview = crate::snapshot_preview(path.clone()).unwrap();
    assert!(preview.runtimes.skipped && preview.runtimes.is_empty());
    assert!(preview.warnings.iter().any(|w| w.contains("未采集")));
    assert!(!probes.exists());

    // 正向对照：若探针桩没有生效，不能把空日志当成「未采集」证据。
    r.save(1, Selection::ALL, &p, &ai).unwrap();
    assert_ne!(doctor().level, crate::doctor::DoctorLevel::Skipped);
    let before = fs::metadata(&probes).unwrap().len();
    assert!(before > 0);
    assert!(!export().containers_skipped);
    assert!(fs::metadata(&probes).unwrap().len() > before);
}

#[test]
fn broken_file_does_not_silently_reenable_modules_or_overwrite_user_edits() {
    let (_t, r, p, a) = setup();
    r.save(0, AI_ONLY, &p, &a).unwrap();
    let path = r.path().unwrap();
    fs::write(path, "incomplete").unwrap();
    assert!(r.load().is_err());
    assert!(r.save(1, Selection::ALL, &p, &a).is_err());
    assert!(r.enter("system_stats").is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "incomplete");
}
#[test]
fn concurrent_windows_cannot_overwrite_a_new_selection() {
    let (_t, r, p, a) = setup();
    let other = Registry::new(r.path.clone());
    other.load().unwrap();
    r.save(0, AI_ONLY, &p, &a).unwrap();
    assert!(other.enter("docker_containers").is_err());
    assert!(other.save(0, Selection::ALL, &p, &a).is_err());
    assert_eq!(r.load().unwrap().settings.enabled, AI_ONLY);
}
#[test]
fn all_desktop_commands_are_explicitly_core_or_guarded() {
    let lib = include_str!("../lib.rs");
    let ai = include_str!("../ai_workspace/mod.rs");
    let selected = include_str!("../snapshot/selected.rs");
    let handlers = lib
        .split_once("tauri::generate_handler![")
        .unwrap()
        .1
        .split_once("])")
        .unwrap()
        .0;
    let core = [
        "module_catalog",
        "module_save",
        "operation_list",
        "operation_cancel",
        "inventory_cancel",
        "discover_projects",
        "project_readiness",
        "read_project_config",
        "write_project_config",
        "config_replace_tools",
        "snapshot_preview",
        // 设置页的离线清单核对仅允许主窗口主动选择文件，只返回结构状态。
        "updater_manifest_review",
        "preset_export",
        "preset_import",
        "preset_parse_tools",
        "history_list",
    ];
    for line in handlers.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        // 平台限定属性位于命令上一行，即使当前平台不编译命令也要检查其签名。
        let line = line.lines().next_back().unwrap().trim();
        let name = line.rsplit("::").next().unwrap();
        if core.contains(&name) {
            continue;
        }
        let source = if line.starts_with("ai_workspace::") {
            ai
        } else if line.starts_with("snapshot::selected::") {
            selected
        } else if line.starts_with("worktree_link::") {
            include_str!("../worktree_link.rs")
        } else {
            lib
        };
        let signature = source
            .split_once(&format!("fn {name}("))
            .unwrap_or_else(|| panic!("找不到命令 {name} 的实现，请补充模块检查"))
            .1
            .split_once(") ")
            .unwrap()
            .0;
        assert!(
            signature.contains("modules::Access"),
            "命令 {name} 未检查模块状态"
        );
    }
}
