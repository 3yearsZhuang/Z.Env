use super::*;
use std::fs;

#[test]
fn review_returns_only_the_observed_head_for_the_exact_directory() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let git = root.join(".git");
    assert!(sample_head(Path::new("."), baseline::read).is_err());
    assert!(sample_head(&root.join("missing"), baseline::read).is_err());
    let review = || sample_head(&root, baseline::read).unwrap();
    assert_eq!(review().baseline, Baseline::Absent);
    fs::write(&git, "gitdir: ../other").unwrap();
    assert_eq!(review().baseline, Baseline::Unknown);
    fs::remove_file(&git).unwrap();
    fs::create_dir(&git).unwrap();
    let oid = "a3".repeat(32);
    fs::write(git.join("HEAD"), &oid).unwrap();
    let before = now();
    let snapshot = review();
    assert!((before..=now()).contains(&snapshot.observed_at));
    assert_eq!(
        serde_json::to_value(&snapshot).unwrap(),
        serde_json::json!({
            "projectDirectory": root,
            "observedAt": snapshot.observed_at,
            "baseline": { "kind": "commit", "branch": null, "oid": oid }
        })
    );
    assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
    assert_eq!(fs::read_to_string(git.join("HEAD")).unwrap(), oid);
    assert_eq!(
        project_git_baseline(root.to_str().unwrap()).is_ok(),
        cfg!(target_os = "macos")
    );
}

#[test]
fn review_rejects_changed_refs_and_replaced_directories() {
    let t = tempfile::tempdir().unwrap();
    let parent = t.path().canonicalize().unwrap();
    let root = parent.join("project");
    fs::create_dir_all(root.join(".git")).unwrap();
    let head = root.join(".git/HEAD");
    fs::write(&head, "a".repeat(40)).unwrap();
    assert!(sample_head(&root, |path| {
        let value = baseline::read(path);
        fs::write(&head, "b".repeat(40)).unwrap();
        value
    })
    .is_err());
    assert!(sample_head(&root, |path| {
        let value = baseline::read(path);
        if !parent.join("old").exists() {
            fs::rename(path, parent.join("old")).unwrap();
            fs::create_dir_all(path.join(".git")).unwrap();
            fs::write(&head, "b".repeat(40)).unwrap();
        }
        value
    })
    .is_err());
}

#[test]
fn reads_only_current_directory_head_and_its_named_ref() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let git = root.join(".git");
    assert_eq!(baseline::read(&root), Baseline::Absent);
    fs::create_dir_all(git.join("refs/heads/feat")).unwrap();
    let sha = "a".repeat(40);
    fs::write(git.join("HEAD"), format!("{sha}\n")).unwrap();
    assert_eq!(
        baseline::read(&root),
        Baseline::Commit {
            branch: None,
            oid: sha.clone()
        }
    );
    let name = "feat/中文";
    fs::write(git.join("HEAD"), format!("ref: refs/heads/{name}\n")).unwrap();
    assert_eq!(baseline::read(&root), Baseline::Unknown);
    fs::write(
        git.join("packed-refs"),
        format!("# pack-refs\n{sha} refs/heads/{name}\n"),
    )
    .unwrap();
    assert_eq!(
        baseline::read(&root),
        Baseline::Commit {
            branch: Some(name.into()),
            oid: sha
        }
    );
    let loose = "b".repeat(64);
    fs::write(git.join("refs/heads").join(name), &loose).unwrap();
    assert_eq!(
        baseline::read(&root),
        Baseline::Commit {
            branch: Some(name.into()),
            oid: loose
        }
    );
    fs::create_dir(root.join("sub")).unwrap();
    assert_eq!(baseline::read(&root.join("sub")), Baseline::Absent);
}

#[test]
fn skips_invalid_external_and_oversized_refs() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let git = root.join(".git");
    fs::write(&git, "gitdir: ../elsewhere").unwrap();
    assert_eq!(baseline::read(&root), Baseline::Unknown);
    fs::remove_file(&git).unwrap();
    fs::create_dir_all(git.join("refs/heads")).unwrap();
    fs::write(root.join("secret"), "a".repeat(40)).unwrap();
    for input in [
        "ref: refs/heads/../../../secret",
        "ref: refs/heads/a\u{202e}b",
        "PRIVATE_VALUE",
        &"a".repeat(513),
    ] {
        fs::write(git.join("HEAD"), input).unwrap();
        assert_eq!(baseline::read(&root), Baseline::Unknown);
    }
    #[cfg(unix)]
    {
        fs::write(git.join("HEAD"), "ref: refs/heads/main").unwrap();
        std::os::unix::fs::symlink(root.join("secret"), git.join("refs/heads/main")).unwrap();
        assert_eq!(baseline::read(&root), Baseline::Unknown);
    }
}

#[test]
fn no_app_means_no_permit_and_no_arbitrary_target() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let service = OperationPlanService::new(root.join("journal"));
    let preview = service
        .issue_launch(&root, check_root(&root).unwrap(), vec![])
        .unwrap();
    assert!(preview.permit.is_none());
    assert!(lock(&service.state).launch_plans.is_empty());
    assert!(serde_json::from_str::<LaunchTarget>(r#""/tmp/custom""#).is_err());
    assert!(service
        .execute_launch("made-up", LaunchTarget::Terminal)
        .is_err());
    assert!(!root.join("journal").exists());
}

#[cfg(not(target_os = "macos"))]
#[test]
fn no_dispatch_on_other_platforms() {
    let s = OperationPlanService::new("unused".into());
    assert!(s.preview_launch(".").is_err());
    assert!(s
        .execute_launch("launch-1-1", LaunchTarget::Terminal)
        .is_err());
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};
    const TARGET: LaunchTarget = LaunchTarget::VsCode;
    struct Fixture {
        _t: tempfile::TempDir,
        root: PathBuf,
        bundle: PathBuf,
        service: OperationPlanService,
    }
    impl Fixture {
        fn new() -> Self {
            let t = tempfile::tempdir().unwrap();
            let base = t.path().canonicalize().unwrap();
            let root = base.join("中文 ' $(echo x); --args $HOME");
            let bundle = base.join("Example IDE.app");
            fs::create_dir_all(root.join(".git")).unwrap();
            fs::write(root.join(".git/HEAD"), "c".repeat(40)).unwrap();
            fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
            let exe = bundle.join("Contents/MacOS/Code");
            fs::write(&exe, "not an actual program").unwrap();
            fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
            let mut info = plist::Dictionary::new();
            info.insert("CFBundleIdentifier".into(), "com.microsoft.VSCode".into());
            info.insert("CFBundleExecutable".into(), "Code".into());
            plist::Value::Dictionary(info)
                .to_file_binary(bundle.join("Contents/Info.plist"))
                .unwrap();
            Self {
                _t: t,
                root,
                bundle,
                service: OperationPlanService::new(base.join("journal")),
            }
        }
        fn plan(&self) -> String {
            let preview = self
                .service
                .issue_launch(
                    &self.root,
                    check_root(&self.root).unwrap(),
                    vec![TARGET.inspect(&self.bundle).unwrap()],
                )
                .unwrap();
            assert_eq!(preview.targets, [TARGET]);
            assert_eq!(
                serde_json::to_value(&preview).unwrap()["targets"][0],
                "vsCode"
            );
            preview.permit.unwrap().plan_id
        }
        fn reject(&self, id: &str) -> PlanError {
            self.service
                .dispatch_launch(id, TARGET, |_, _| panic!("must not dispatch"))
                .unwrap_err()
        }
    }

    #[test]
    fn exact_argv_no_shell_no_project_cwd_and_single_use() {
        let f = Fixture::new();
        let id = f.plan();
        let receipt = f
            .service
            .dispatch_launch(&id, TARGET, |app, directory| {
                let cmd = open_command(app, directory);
                assert_eq!(cmd.get_program(), "/usr/bin/open");
                assert_eq!(cmd.get_current_dir(), Some(Path::new("/")));
                assert_eq!(
                    cmd.get_args().collect::<Vec<_>>(),
                    [
                        std::ffi::OsStr::new("-a"),
                        f.bundle.as_os_str(),
                        f.root.as_os_str()
                    ]
                );
                assert_eq!(cmd.get_envs().count(), 0);
                Ok(())
            })
            .unwrap();
        assert_eq!(receipt.project_directory, f.root);
        assert_eq!(receipt.plan_id, id);
        assert!(matches!(f.reject(&id), PlanError::Consumed));
    }

    #[test]
    fn invalidated_after_replacement_changed_head_or_app_update() {
        let f = Fixture::new();
        let id = f.plan();
        fs::write(f.root.join(".git/HEAD"), "d".repeat(40)).unwrap();
        assert!(matches!(f.reject(&id), PlanError::Capability(_)));
        let id = f.plan();
        fs::rename(&f.root, f.root.with_file_name("moved")).unwrap();
        fs::create_dir_all(f.root.join(".git")).unwrap();
        fs::write(f.root.join(".git/HEAD"), "d".repeat(40)).unwrap();
        assert!(matches!(f.reject(&id), PlanError::Capability(_)));
        let id = f.plan();
        fs::write(f.bundle.join("Contents/MacOS/Code"), "replacement").unwrap();
        assert!(matches!(f.reject(&id), PlanError::Capability(_)));
    }

    #[test]
    fn rejects_aliases_untrusted_names_and_bundle_mismatch() {
        let f = Fixture::new();
        assert!(check_root(Path::new(".")).is_err());
        let link = f.root.with_file_name("link");
        symlink(&f.root, &link).unwrap();
        assert!(check_root(&link).is_err());
        for name in ["example.app", "bad\nname", "bad\u{202e}name"] {
            let p = f.root.with_file_name(name);
            fs::create_dir(&p).unwrap();
            assert!(check_root(&p).is_err());
        }
        assert!(LaunchTarget::Terminal.inspect(&f.bundle).is_none());
        let exe = f.bundle.join("Contents/MacOS/Code");
        fs::rename(&exe, exe.with_file_name("other")).unwrap();
        symlink("other", &exe).unwrap();
        assert!(TARGET.inspect(&f.bundle).is_none());
    }

    #[test]
    fn expiry_cancellation_and_module_cycle_revoke_launch() {
        let f = Fixture::new();
        let id = f.plan();
        lock(&f.service.state).launch_plans[0].expires_at = now();
        assert!(matches!(f.reject(&id), PlanError::Expired));
        let id = f.plan();
        assert!(f.service.cancel_pending(&id));
        assert!(matches!(f.reject(&id), PlanError::Consumed));
        let id = f.plan();
        crate::modules::tests::cycle_module(
            "development",
            &f.service,
            &crate::ai_workspace::Service::default(),
        );
        assert!(matches!(f.reject(&id), PlanError::Consumed));
    }

    #[test]
    fn target_not_offered_and_failed_dispatch_cannot_be_replayed() {
        let f = Fixture::new();
        let id = f.plan();
        assert!(matches!(
            f.service
                .dispatch_launch(&id, LaunchTarget::Cursor, |_, _| panic!()),
            Err(PlanError::Unsupported)
        ));
        assert!(matches!(f.reject(&id), PlanError::Consumed));
        let id = f.plan();
        assert!(f
            .service
            .dispatch_launch(&id, TARGET, |_, _| Err(FAILED))
            .is_err());
        assert!(matches!(f.reject(&id), PlanError::Consumed));
    }
}
