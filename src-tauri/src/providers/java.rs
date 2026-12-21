//! macOS Java 的只读来源；不调用管理器、不加载 shell、profile 或项目配置。
//!
//! 本轮只覆盖 mise、Homebrew 与 PATH 三类来源；`~/Library/Java/JavaVirtualMachines`
//! 等其它布局尚未登记来源身份，不在此断言覆盖。Java 只读，不开放安装、卸载或绑定。
use super::*;
use crate::domain::{native_brew_java_formula, PackageKind};

#[derive(Clone, Debug)]
pub struct JavaScanOptions {
    pub common: NodeScanOptions,
}

impl JavaScanOptions {
    pub fn from_environment() -> io::Result<Self> {
        Ok(Self {
            common: NodeScanOptions::from_environment()?,
        })
    }
}

pub const PROVIDERS: [ProviderId; 3] = [ProviderId::Mise, ProviderId::Brew, ProviderId::Path];

/// 只接受 1 到 4 段纯数字版本；预发布、build 号与厂商后缀保持未验证。
pub(crate) fn stable(raw: &str) -> bool {
    let parts: Vec<_> = raw.split('.').collect();
    !parts.is_empty()
        && parts.len() <= 4
        && parts.iter().all(|part| {
            !part.is_empty()
                && part.len() <= 6
                && (part.len() == 1 || !part.starts_with('0'))
                && part.bytes().all(|byte| byte.is_ascii_digit())
        })
}

fn evidence(kind: &str, path: &Path, detail: &str) -> ObservationEvidence {
    ObservationEvidence {
        kind: kind.into(),
        path: Some(path.to_string_lossy().into()),
        detail: Some(detail.into()),
    }
}

fn root(run: &mut ScanRun<'_>, path: &Path) -> bool {
    if !run.check() {
        return false;
    }
    if !path.is_absolute() {
        run.problem(
            ProviderStatus::Error,
            "relativeProviderRoot",
            "Java 来源根目录必须是绝对路径",
        );
        return false;
    }
    match fs::metadata(path) {
        Ok(metadata) if metadata.is_dir() => {
            run.mark_available();
            true
        }
        Ok(_) => {
            run.problem(
                ProviderStatus::Error,
                "invalidProviderRoot",
                "Java 来源根路径不是目录",
            );
            false
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(error) => {
            run.io_problem("javaRootMetadata", &error);
            false
        }
    }
}

fn installation(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() || m.file_type().is_symlink())
}

/// mise 目录名由厂商与 build 决定（`openjdk-27.0.0`、`21.0.13+9.0.LTS`），
/// 不能当作版本号；仅在指向同一来源根内的真实目录时作为已知别名观测，且不执行。
fn known_mise_alias(base: &Path, locator: &Path) -> bool {
    let Ok(link) = fs::read_link(locator) else {
        return false;
    };
    let Ok(target) = locator.canonicalize() else {
        return false;
    };
    let Ok(canonical_base) = base.canonicalize() else {
        return false;
    };
    target.parent() == Some(canonical_base.as_path())
        && fs::symlink_metadata(&target).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
        && link
            .components()
            .next()
            .is_some_and(|first| first != std::path::Component::ParentDir)
}

fn collect_mise(run: &mut ScanRun<'_>) {
    let base = run.options.mise_data_dir.join("installs/java");
    if !root(run, &base) {
        return;
    }
    let Some(entries) = run.read_dir(&base) else {
        return;
    };
    for locator in entries {
        if !run.check() {
            return;
        }
        if !installation(&locator) {
            continue;
        }
        let name = locator.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if name.starts_with('.') {
            continue;
        }
        // mise 的 `system (…)` 链接指向 java_home 或系统可执行文件，不是安装目录；
        // 按已知约定排除，不作为安装实例，也不影响本来源的覆盖结论。
        if name.starts_with("system ") {
            continue;
        }
        let exact = fs::symlink_metadata(&locator).is_ok_and(|m| m.is_dir());
        let alias = !exact && known_mise_alias(&base, &locator);
        if !exact && !alias {
            // 指向来源根之外的链接不作为安装实例，也不授予覆盖。
            run.problem(
                ProviderStatus::Unsupported,
                "javaVariantUnsupported",
                "部分 mise Java 链接指向来源目录之外，保持未验证",
            );
            continue;
        }
        run.observe(Candidate {
            provider_package: ProviderPackage {
                provider_id: ProviderId::Mise,
                package_id: "java".into(),
                kind: PackageKind::Runtime,
                platform: run.options.platform,
            },
            executable: locator.join("bin").join("java"),
            locator: locator.clone(),
            declared_version: None,
            ownership: Ownership::Observed,
            evidence: vec![evidence(
                "javaInstallDirectory",
                &locator,
                if exact {
                    "仅观察来源目录，不授予删除或接管权限"
                } else {
                    "来源目录内的已知别名，仅记录路径，不执行"
                },
            )],
            trusted: exact,
        });
    }
}

fn collect_brew(run: &mut ScanRun<'_>) {
    for cellar in run.options.brew_cellars.clone() {
        if !root(run, &cellar) {
            continue;
        }
        let Some(formulas) = run.read_dir(&cellar) else {
            continue;
        };
        for formula in formulas {
            let name = formula.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if native_brew_java_formula(name).is_none() {
                continue;
            }
            let Some(kegs) = run.read_dir(&formula) else {
                continue;
            };
            for locator in kegs {
                if !run.check() {
                    return;
                }
                if !installation(&locator) {
                    continue;
                }
                let receipt = locator.join("INSTALL_RECEIPT.json");
                let owned = run.read_metadata(&receipt).is_some_and(|bytes| {
                    matches!(
                        super::managed::receipt_origin(&bytes, name),
                        Ok(super::managed::ReceiptOrigin::Core)
                    )
                });
                if !owned {
                    run.problem(
                        ProviderStatus::Error,
                        "javaBrewReceipt",
                        "Java core 安装收据缺失、无效或属于其他 tap，未执行来源程序",
                    );
                }
                run.observe(Candidate {
                    provider_package: ProviderPackage {
                        provider_id: ProviderId::Brew,
                        package_id: name.into(),
                        kind: PackageKind::Formula,
                        platform: run.options.platform,
                    },
                    executable: locator.join("bin").join("java"),
                    locator: locator.clone(),
                    declared_version: locator
                        .file_name()
                        .and_then(|s| s.to_str())
                        .map(str::to_owned),
                    ownership: if owned {
                        Ownership::Owned
                    } else {
                        Ownership::Unknown
                    },
                    evidence: vec![evidence(
                        "javaBrewReceipt",
                        &receipt,
                        if owned {
                            "homebrew/core 收据；操作权限仍须单独核对"
                        } else {
                            "归属未验证，不自动执行"
                        },
                    )],
                    trusted: owned,
                });
            }
        }
    }
}

fn collect_path(run: &mut ScanRun<'_>) {
    run.mark_available();
    for directory in run.options.path_entries.clone() {
        if !run.visit_entry() {
            return;
        }
        if !directory.is_absolute() {
            run.problem(
                ProviderStatus::Error,
                "relativePathEntry",
                "PATH 含相对或空目录，已跳过",
            );
            continue;
        }
        // 不执行 shims、系统 java 或任意 PATH 文件；仅保留文件证据。
        for name in ["java", "javac"] {
            if !run.check() {
                return;
            }
            let path = directory.join(name);
            match fs::symlink_metadata(&path) {
                Ok(_) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => {
                    run.io_problem("javaPathMetadata", &error);
                    continue;
                }
            }
            run.observe(Candidate {
                provider_package: ProviderPackage {
                    provider_id: ProviderId::Path,
                    package_id: name.into(),
                    kind: PackageKind::Executable,
                    platform: run.options.platform,
                },
                locator: path.clone(),
                executable: path.clone(),
                declared_version: None,
                ownership: Ownership::Observed,
                evidence: vec![evidence(
                    "javaPathFile",
                    &path,
                    "PATH 文件观测，未执行；不代表用户终端已选用",
                )],
                trusted: false,
            });
        }
    }
}

pub fn scan_java_provider(
    provider: ProviderId,
    options: &JavaScanOptions,
    token: &CancellationToken,
) -> ProviderScan {
    let mut run = ScanRun::new(provider, &options.common, token);
    run.tool = ToolId::from("java");
    if !run.check() {
        return run.finish();
    }
    if options.common.platform != Platform::Macos || !cfg!(unix) {
        run.problem(
            ProviderStatus::Unsupported,
            "platformUnsupported",
            "当前仅提供 macOS Java 来源扫描",
        );
    } else if !options.common.home.is_absolute() {
        run.problem(
            ProviderStatus::Error,
            "relativeHome",
            "探针主目录必须为绝对路径",
        );
    } else {
        match provider {
            ProviderId::Mise => collect_mise(&mut run),
            ProviderId::Brew => collect_brew(&mut run),
            ProviderId::Path => collect_path(&mut run),
            _ => run.problem(
                ProviderStatus::Unsupported,
                "providerUnsupported",
                "此来源不提供 Java 扫描",
            ),
        }
    }
    run.finish()
}

pub fn scan_java_sources(
    options: &JavaScanOptions,
    token: &CancellationToken,
) -> Vec<ProviderScan> {
    let limit = options
        .common
        .limits
        .max_parallel_providers
        .clamp(1, PROVIDERS.len());
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::scope(|scope| {
        let mut pending = PROVIDERS.iter().copied().enumerate();
        let mut running = 0usize;
        let mut results: Vec<Option<ProviderScan>> = (0..PROVIDERS.len()).map(|_| None).collect();
        loop {
            while running < limit {
                let Some((index, provider)) = pending.next() else {
                    break;
                };
                let sender = sender.clone();
                scope.spawn(move || {
                    let scan = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        scan_java_provider(provider, options, token)
                    }))
                    .unwrap_or_else(|_| {
                        let mut run = ScanRun::new(provider, &options.common, token);
                        run.tool = ToolId::from("java");
                        run.problem(
                            ProviderStatus::Error,
                            "sourcePanicked",
                            "Java 来源扫描异常中断",
                        );
                        run.finish()
                    });
                    let _ = sender.send((index, scan));
                });
                running += 1;
            }
            if running == 0 {
                break;
            }
            match receiver.recv() {
                Ok((index, scan)) => {
                    results[index] = Some(scan);
                    running -= 1;
                }
                Err(_) => break,
            }
        }
        drop(sender);
        results
            .into_iter()
            .zip(PROVIDERS)
            .map(|(scan, provider)| {
                scan.unwrap_or_else(|| {
                    let mut run = ScanRun::new(provider, &options.common, token);
                    run.tool = ToolId::from("java");
                    run.problem(
                        ProviderStatus::Error,
                        "sourcePanicked",
                        "Java 来源扫描异常中断",
                    );
                    run.finish()
                })
            })
            .collect()
    })
}

#[derive(Eq, PartialEq)]
struct Stamp {
    length: u64,
    modified: Option<SystemTime>,
    canonical: PathBuf,
    #[cfg(unix)]
    identity: (u64, u64, u32),
}

fn stamp(path: &Path) -> Option<Stamp> {
    let metadata = fs::metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    Some(Stamp {
        length: metadata.len(),
        modified: metadata.modified().ok(),
        canonical: path.canonicalize().ok()?,
        #[cfg(unix)]
        identity: {
            use std::os::unix::fs::MetadataExt;
            (metadata.dev(), metadata.ino(), metadata.mode())
        },
    })
}

/// Java 属性写入 stderr；只解析固定键，不执行任何用户代码或脚本。
fn property(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name.trim() == key).then(|| value.trim().to_owned())
    })
}

pub(super) fn probe(run: &mut ScanRun<'_>, observation: &mut InstallationObservation) {
    let executable = observation.canonical_executable_path.as_ref().unwrap();
    let path = Path::new(executable);
    let before = stamp(path);
    let mut command = Command::new(path);
    command
        .args(["-XshowSettings:properties", "-version"])
        .env_clear()
        .env("HOME", &run.options.home)
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .current_dir(&run.options.home);
    let limits = ProbeLimits {
        timeout: run.options.limits.probe_timeout.min(
            run.options
                .limits
                .provider_timeout
                .saturating_sub(run.started.elapsed()),
        ),
        max_output_bytes: run.options.limits.max_output_bytes,
    };
    let result = run_probe(&mut command, &limits, run.cancellation);
    match result {
        Ok(output) if output.status.success() => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let valid = (|| {
                let version = property(&stderr, "java.version").filter(|v| stable(v))?;
                let architecture = match property(&stderr, "os.arch")?.as_str() {
                    "aarch64" | "arm64" => "arm64",
                    "x86_64" | "amd64" | "AMD64" => "x86_64",
                    _ => return None,
                };
                // java.home 必须仍指向本次探测的真实文件，防止目录被替换后冒用身份。
                let home = property(&stderr, "java.home")?;
                let home_java = Path::new(&home).join("bin").join("java");
                if !Path::new(&home).is_absolute()
                    || home_java.canonicalize().ok()
                        != observation
                            .canonical_executable_path
                            .as_ref()
                            .map(PathBuf::from)
                {
                    return None;
                }
                Some((version, architecture.to_owned()))
            })();
            if let Some((version, architecture)) = valid.filter(|_| {
                before.is_some()
                    && stamp(path) == before
                    && observation
                        .executable_path
                        .as_deref()
                        .and_then(|p| Path::new(p).canonicalize().ok())
                        == Some(path.to_path_buf())
            }) {
                observation.version = Some(version);
                observation.architecture = Some(architecture);
                observation.health = Health::Healthy;
                run.add_evidence(
                    observation,
                    "javaIsolatedProbe",
                    "受控 Java 探针已核对版本、架构与 java.home 真实文件；不是终端或项目环境验证",
                );
            } else {
                observation.health = Health::Unverified;
                run.problem(
                    ProviderStatus::Error,
                    "invalidJavaProbe",
                    "Java 探针版本、架构、java.home 或文件身份无法核对",
                );
                run.add_evidence(
                    observation,
                    "invalidJavaProbe",
                    "未能验证为受支持的 Java 版本，保持未知",
                );
            }
        }
        result => {
            let (status, code) = match result {
                Err(ProbeError::Cancelled) => (ProviderStatus::Cancelled, "probeCancelled"),
                Err(ProbeError::Timeout) => (ProviderStatus::Timeout, "probeTimeout"),
                Err(ProbeError::OutputLimit) => {
                    run.truncated = true;
                    (ProviderStatus::Error, "probeOutputLimit")
                }
                _ => (ProviderStatus::Error, "javaProbeFailed"),
            };
            run.problem(status, code, "Java 探针失败、超时、取消或超出输出预算");
            run.add_evidence(
                observation,
                code,
                "无法确认 Java 版本；保留来源记录，不写入原始输出",
            );
        }
    }
}

#[cfg(all(test, unix))]
mod tests;
