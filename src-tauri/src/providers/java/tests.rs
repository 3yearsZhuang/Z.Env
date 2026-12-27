use super::*;
use crate::inventory::merge_inventory;
use std::os::unix::fs::{symlink, PermissionsExt};

struct Fixture {
    root: tempfile::TempDir,
    options: JavaScanOptions,
}

/// 探针属性写入 stderr；`java.home` 必须仍指向本次探测的真实文件。
fn script(path: &Path, version: &str, home: &Path) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(
        path,
        format!(
            "#!/bin/sh\nprintf '    java.home = {}\\n    java.version = {}\\n    os.arch = aarch64\\n' >&2\n",
            home.display(),
            version
        ),
    )
    .unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        let options = JavaScanOptions {
            common: NodeScanOptions {
                platform: Platform::Macos,
                home,
                mise_data_dir: root.path().join("mise"),
                nvm_dir: root.path().join("nvm"),
                brew_cellars: vec![root.path().join("Cellar")],
                path_entries: vec![root.path().join("bin")],
                limits: Default::default(),
            },
        };
        Self { root, options }
    }

    fn scan(&self, provider: ProviderId) -> ProviderScan {
        scan_java_provider(provider, &self.options, &Default::default())
    }
}

#[test]
fn three_sources_keep_distinct_installations_and_path_is_never_executed() {
    let f = Fixture::new();
    let mise_install = f
        .options
        .common
        .mise_data_dir
        .join("installs/java/openjdk-27.0.0");
    script(&mise_install.join("bin/java"), "27", &mise_install);

    let keg = f.options.common.brew_cellars[0].join("openjdk/27");
    script(&keg.join("bin/java"), "27", &keg);
    fs::write(
        keg.join("INSTALL_RECEIPT.json"),
        r#"{"source":{"tap":"homebrew/core","path":"/fixture/packages.arm64.jws.json"}}"#,
    )
    .unwrap();

    let bin = &f.options.common.path_entries[0];
    fs::create_dir_all(bin).unwrap();
    let marker = f.root.path().join("PATH_MUST_NOT_RUN");
    fs::write(
        bin.join("java"),
        format!("#!/bin/sh\ntouch '{}'\n", marker.display()),
    )
    .unwrap();
    fs::set_permissions(bin.join("java"), fs::Permissions::from_mode(0o755)).unwrap();

    let scans = scan_java_sources(&f.options, &Default::default());
    assert_eq!(scans.len(), 3);
    assert_eq!(
        scans
            .iter()
            .map(|scan| scan.report.provider_id)
            .collect::<Vec<_>>(),
        PROVIDERS.to_vec()
    );
    let snapshot = merge_inventory("java-fixture".into(), 1, scans).unwrap();
    assert_eq!(snapshot.tools[0].display_name, "Java");
    assert_eq!(
        snapshot
            .installations
            .iter()
            .filter(|i| i.health == Health::Healthy)
            .count(),
        2
    );
    assert_eq!(
        snapshot
            .installations
            .iter()
            .filter(|i| i.provider_package.provider_id == ProviderId::Path)
            .count(),
        1
    );
    assert_eq!(
        snapshot
            .installations
            .iter()
            .filter(|i| i.ownership == Ownership::Owned)
            .count(),
        1
    );
    assert!(!marker.exists(), "未知 PATH 程序不得被执行");
}

#[test]
fn unknown_receipts_aliases_and_broken_links_never_become_healthy() {
    let f = Fixture::new();
    let base = f.options.common.mise_data_dir.join("installs/java");
    let exact = base.join("openjdk-27.0.0");
    script(&exact.join("bin/java"), "27", &exact);
    // 指向来源根内真实目录的别名只观测，不执行。
    symlink("./openjdk-27.0.0", base.join("openjdk-latest")).unwrap();
    // 指向来源根之外的链接不作为安装实例，且不授予覆盖。
    let outside = f.root.path().join("outside");
    script(&outside.join("bin/java"), "27", &outside);
    symlink(&outside, base.join("external")).unwrap();
    // mise 的 system 链接不是安装目录。
    symlink("/usr/bin/java", base.join("system (25.0.2)")).unwrap();

    let scan = f.scan(ProviderId::Mise);
    assert!(scan
        .observations
        .iter()
        .all(|o| o.health != Health::Healthy || Path::new(&o.locator) == exact.as_path()));
    assert!(scan
        .observations
        .iter()
        .any(|o| o.health == Health::Unverified && o.version.is_none()));
    assert!(!scan.report.coverage.complete);

    let keg = f.options.common.brew_cellars[0].join("openjdk/27");
    script(&keg.join("bin/java"), "27", &keg);
    fs::write(
        keg.join("INSTALL_RECEIPT.json"),
        r#"{"source":{"tap":"someone/runtime"}}"#,
    )
    .unwrap();
    let scan = f.scan(ProviderId::Brew);
    assert_eq!(scan.observations[0].health, Health::Unverified);
    assert_eq!(scan.observations[0].ownership, Ownership::Unknown);
    assert_eq!(scan.observations[0].version, None);
}

#[test]
fn probe_rejects_mismatched_home_unsupported_versions_and_wrong_architectures() {
    let f = Fixture::new();
    let install = f
        .options
        .common
        .mise_data_dir
        .join("installs/java/openjdk-27.0.0");
    let executable = install.join("bin/java");
    let other = f.root.path().join("other-home");
    fs::create_dir_all(&other).unwrap();
    // java.home 指向别处：不能证明本次探测的是该安装。
    script(&executable, "27", &other);
    assert_eq!(
        f.scan(ProviderId::Mise).observations[0].health,
        Health::Unverified
    );

    // 预发布与厂商后缀保持未验证。
    for version in ["27-ea", "27.0.0+35", "27.0.0_1", "unknown"] {
        script(&executable, version, &install);
        assert_eq!(
            f.scan(ProviderId::Mise).observations[0].health,
            Health::Unverified,
            "{version}"
        );
    }

    // 受支持的 1 到 4 段数字版本可以通过。
    for version in ["27", "21.0.13", "17.0.14", "1.8.0.1"] {
        script(&executable, version, &install);
        let scan = f.scan(ProviderId::Mise);
        assert_eq!(scan.observations[0].health, Health::Healthy, "{version}");
        assert_eq!(scan.observations[0].version.as_deref(), Some(version));
        assert_eq!(scan.observations[0].architecture.as_deref(), Some("arm64"));
    }
}

#[test]
fn unsupported_platform_relative_roots_limits_and_cancellation_remain_explicit() {
    let mut f = Fixture::new();
    let install = f
        .options
        .common
        .mise_data_dir
        .join("installs/java/openjdk-27.0.0");
    script(&install.join("bin/java"), "27", &install);

    f.options.common.platform = Platform::Windows;
    assert_eq!(
        f.scan(ProviderId::Mise).report.status,
        ProviderStatus::Unsupported
    );

    f.options.common.platform = Platform::Macos;
    f.options.common.mise_data_dir = PathBuf::from("relative");
    assert_eq!(
        f.scan(ProviderId::Mise).report.status,
        ProviderStatus::Error
    );

    f.options.common.mise_data_dir = f.root.path().join("mise");
    f.options.common.limits.max_probes = 0;
    let scan = f.scan(ProviderId::Mise);
    assert!(scan.report.coverage.truncated);
    assert_eq!(scan.observations[0].health, Health::Unverified);

    let token = CancellationToken::default();
    token.cancel();
    let scan = scan_java_provider(ProviderId::Mise, &f.options, &token);
    assert_eq!(scan.report.status, ProviderStatus::Cancelled);
    assert!(scan.observations.is_empty());
}

#[test]
fn cancelling_running_java_reaps_process_and_never_reports_a_broken_install() {
    let f = Fixture::new();
    let install = f
        .options
        .common
        .mise_data_dir
        .join("installs/java/openjdk-27.0.0");
    let executable = install.join("bin/java");
    fs::create_dir_all(executable.parent().unwrap()).unwrap();
    let marker = f.root.path().join("started");
    fs::write(
        &executable,
        format!(
            "#!/bin/sh\n/usr/bin/touch '{}'\n/bin/sleep 30 & wait\n",
            marker.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();

    let token = CancellationToken::default();
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| scan_java_provider(ProviderId::Mise, &f.options, &token));
        let started = Instant::now();
        while !marker.exists() {
            assert!(started.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(10));
        }
        token.cancel();
        let scan = worker.join().unwrap();
        assert_eq!(scan.report.status, ProviderStatus::Cancelled);
        assert_eq!(scan.observations[0].health, Health::Unverified);
        assert!(started.elapsed() < Duration::from_secs(10));
    });
}

#[test]
fn package_identity_only_accepts_registered_java_sources() {
    use crate::domain::{tool_id_for_package, PackageKind, ProviderPackage};
    for (provider, kind, name) in [
        (ProviderId::Mise, PackageKind::Runtime, "java"),
        (ProviderId::Brew, PackageKind::Formula, "openjdk"),
        (ProviderId::Brew, PackageKind::Formula, "openjdk@21"),
        (ProviderId::Path, PackageKind::Executable, "java"),
        (ProviderId::Path, PackageKind::Executable, "javac"),
    ] {
        let package = ProviderPackage {
            provider_id: provider,
            package_id: name.into(),
            kind,
            platform: Platform::Macos,
        };
        assert_eq!(
            tool_id_for_package(&package),
            Some(ToolId::from("java")),
            "{name}"
        );
    }
    for (provider, kind, name) in [
        (
            ProviderId::Brew,
            PackageKind::Formula,
            "someone/tap/openjdk",
        ),
        (ProviderId::Brew, PackageKind::Formula, "openjdk@"),
        (ProviderId::Brew, PackageKind::Formula, "openjdk@021"),
        (ProviderId::Brew, PackageKind::Cask, "openjdk"),
        (ProviderId::Mise, PackageKind::Runtime, "openjdk"),
        (ProviderId::Nvm, PackageKind::Runtime, "java"),
        (ProviderId::Path, PackageKind::Executable, "java.exe"),
    ] {
        let package = ProviderPackage {
            provider_id: provider,
            package_id: name.into(),
            kind,
            platform: Platform::Macos,
        };
        assert_eq!(tool_id_for_package(&package), None, "{name}");
    }
}
