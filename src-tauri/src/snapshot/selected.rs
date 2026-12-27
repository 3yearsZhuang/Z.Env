use std::{
    ffi::CString,
    fs::File,
    io::{self, Read},
    os::unix::{
        ffi::OsStrExt,
        fs::{FileExt, MetadataExt},
        io::{AsRawFd, FromRawFd},
    },
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri_plugin_dialog::{DialogExt, FilePath};

const LIMIT: u64 = 128 * 1024;
const TTL: Duration = Duration::from_secs(120);
fn invalid() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}

pub(crate) fn open_at(parent: &File, name: &CString, directory: bool) -> io::Result<File> {
    let flags = libc::O_RDONLY
        | libc::O_CLOEXEC
        | libc::O_NOFOLLOW
        | libc::O_NONBLOCK
        | if directory { libc::O_DIRECTORY } else { 0 };
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

pub(crate) fn local(file: &File) -> io::Result<()> {
    let mut info = std::mem::MaybeUninit::<libc::statfs>::uninit();
    if unsafe { libc::fstatfs(file.as_raw_fd(), info.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { info.assume_init().f_flags } & libc::MNT_LOCAL as u32 == 0 {
        return Err(invalid());
    }
    Ok(())
}

type Identity = (u64, u64);
type Stamp = (Identity, u64, i64, i64, i64, i64);
fn stamp(file: &File) -> io::Result<Stamp> {
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 || m.len() > LIMIT {
        return Err(invalid());
    }
    Ok((
        (m.dev(), m.ino()),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec(),
    ))
}

fn capture(path: &Path, extension: &'static str) -> io::Result<(Vec<Identity>, File, Stamp)> {
    let leaf = path.file_name().ok_or_else(invalid)?;
    let base = path.parent().ok_or_else(invalid)?;
    if !path.is_absolute()
        || base.join(leaf).as_os_str() != path.as_os_str()
        || path.extension().and_then(|ext| ext.to_str()) != Some(extension)
    {
        return Err(invalid());
    }
    let mut current = File::open("/")?;
    let m = current.metadata()?;
    let mut chain = vec![(m.dev(), m.ino())];
    for part in base.components().skip(1) {
        let Component::Normal(part) = part else {
            return Err(invalid());
        };
        if chain.len() >= 32 {
            return Err(invalid());
        }
        let name = CString::new(part.as_bytes()).map_err(|_| invalid())?;
        current = open_at(&current, &name, true)?;
        local(&current)?;
        let m = current.metadata()?;
        chain.push((m.dev(), m.ino()));
    }
    let name = CString::new(leaf.as_bytes()).map_err(|_| invalid())?;
    let mut named = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            current.as_raw_fd(),
            name.as_ptr(),
            named.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        return Err(io::Error::last_os_error());
    }
    let named = unsafe { named.assume_init() };
    if named.st_mode & libc::S_IFMT != libc::S_IFREG {
        return Err(invalid());
    }
    let file = open_at(&current, &name, false)?;
    local(&file)?;
    let before = stamp(&file)?;
    if before.0 != (named.st_dev as u64, named.st_ino) {
        return Err(invalid());
    }
    Ok((chain, file, before))
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Pin {
    Absent,
    Unknown,
    Exact { version: String },
}
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ResultView {
    Unknown,
    Preview { node: Pin, python: Pin },
}

fn project(text: &str) -> io::Result<ResultView> {
    let parsed: super::Snapshot = toml::from_str(text).map_err(|_| invalid())?;
    if !matches!(parsed.platform.as_str(), "macos" | "linux" | "windows") || parsed.tools.len() > 64
    {
        return Err(invalid());
    }
    super::validate(&parsed).map_err(|_| invalid())?;
    let pin = |name: &str, aliases: &[&str]| {
        if parsed.tools.keys().any(|key| {
            key != name
                && key.rsplit([':', '/']).next().is_some_and(|leaf| {
                    aliases.iter().any(|alias| leaf.eq_ignore_ascii_case(alias))
                })
        }) {
            return Pin::Unknown;
        }
        let Some(versions) = parsed.tools.get(name) else {
            return Pin::Absent;
        };
        let [version] = versions.as_slice() else {
            return Pin::Unknown;
        };
        let parts: Vec<_> = version.split('.').collect();
        if parts.len() != 3
            || parts.iter().any(|part| {
                part.is_empty()
                    || part.len() > 4
                    || !part.bytes().all(|b| b.is_ascii_digit())
                    || (part.len() > 1 && part.starts_with('0'))
            })
        {
            return Pin::Unknown;
        }
        Pin::Exact {
            version: version.clone(),
        }
    };
    Ok(ResultView::Preview {
        node: pin("node", &["node", "nodejs"]),
        python: pin("python", &["python", "cpython", "pypy"]),
    })
}

#[cfg(test)]
fn sample(path: &Path, current: impl Fn() -> bool) -> io::Result<ResultView> {
    sample_selected(path, "toml", current, project)
}
fn sample_selected<T>(
    path: &Path,
    extension: &'static str,
    current: impl Fn() -> bool,
    project: fn(&str) -> io::Result<T>,
) -> io::Result<T> {
    if !current() {
        return Err(invalid());
    }
    let (chain, file, expected) = capture(path, extension)?;
    let stable = || {
        if !current() {
            return Err(invalid());
        }
        let (now, _, named) = capture(path, extension)?;
        if now != chain || named != expected || stamp(&file)? != expected || !current() {
            return Err(invalid());
        }
        Ok(())
    };
    stable()?;
    let mut input = &file;
    let mut bytes = Vec::with_capacity(expected.1 as usize);
    let mut block = [0u8; 8192];
    while bytes.len() < expected.1 as usize {
        if !current() {
            return Err(invalid());
        }
        let maximum = block.len().min(expected.1 as usize - bytes.len());
        let read = input.read(&mut block[..maximum])?;
        if read == 0 {
            return Err(invalid());
        }
        bytes.extend_from_slice(&block[..read]);
    }
    stable()?;
    // Match a second bounded observation on the original descriptor. Metadata
    // alone is not enough on local filesystems with coarse timestamps.
    let mut offset = 0;
    while offset < bytes.len() {
        if !current() {
            return Err(invalid());
        }
        let maximum = block.len().min(bytes.len() - offset);
        let read = file.read_at(&mut block[..maximum], offset as u64)?;
        if read == 0 || block[..read] != bytes[offset..offset + read] {
            return Err(invalid());
        }
        offset += read;
    }
    stable()?;
    let result = project(std::str::from_utf8(&bytes).map_err(|_| invalid())?)?;
    stable()?;
    Ok(result)
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Intent {
    Pick { id: String },
    Cancel { id: String },
}
#[derive(Default)]
struct Gate {
    active: Option<((&'static str, String), Arc<AtomicBool>)>,
    cancelled: std::collections::VecDeque<(&'static str, String)>,
}
static PICKER: Mutex<Option<Gate>> = Mutex::new(None);

#[tauri::command]
pub(crate) async fn snapshot_selected_versions(
    _access: crate::modules::Access,
    window: tauri::Window,
    intent: Intent,
) -> Result<Option<ResultView>, ()> {
    pick_selected(
        window,
        intent,
        "toml",
        "选择一份环境备份以核对版本声明",
        project,
        ResultView::Unknown,
    )
    .await
}

#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TargetField {
    Missing,
    Incomplete,
    Present,
}
#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum UpdaterManifest {
    Unknown,
    Targets {
        macos: TargetField,
        windows: TargetField,
        linux: TargetField,
    },
}
#[derive(serde::Deserialize)]
struct ManifestWire {
    version: String,
    platforms: UpdaterPlatforms,
}
#[derive(serde::Deserialize)]
struct UpdaterPlatforms {
    #[serde(
        rename = "darwin-aarch64",
        default,
        deserialize_with = "manifest_entry"
    )]
    macos: Option<UpdaterEntry>,
    #[serde(
        rename = "windows-x86_64",
        default,
        deserialize_with = "manifest_entry"
    )]
    windows: Option<UpdaterEntry>,
    #[serde(rename = "linux-x86_64", default, deserialize_with = "manifest_entry")]
    linux: Option<UpdaterEntry>,
}
#[derive(serde::Deserialize)]
#[serde(untagged)]
enum UpdaterEntry {
    Fields { url: String, signature: String },
    Invalid(serde::de::IgnoredAny),
}
fn manifest_entry<'de, D: serde::Deserializer<'de>>(
    input: D,
) -> Result<Option<UpdaterEntry>, D::Error> {
    serde::Deserialize::deserialize(input).map(Some)
}
fn manifest_project(text: &str) -> io::Result<UpdaterManifest> {
    // Serde 也可将位置数组解析为具名结构。先检查对象形状，再从原文读取以拒绝重复键。
    let shape: serde_json::Value = serde_json::from_str(text).map_err(|_| invalid())?;
    if !shape
        .get("platforms")
        .is_some_and(serde_json::Value::is_object)
    {
        return Err(invalid());
    }
    let input: ManifestWire = serde_json::from_str(text).map_err(|_| invalid())?;
    let parts: Vec<_> = input.version.split('.').collect();
    if parts.len() != 3
        || !parts.iter().all(|part| {
            !part.is_empty()
                && part.len() <= 10
                && part.bytes().all(|b| b.is_ascii_digit())
                && (part.len() == 1 || !part.starts_with('0'))
        })
    {
        return Err(invalid());
    }
    let check = |entry: Option<UpdaterEntry>| {
        let (raw, signature) = match entry {
            None => return TargetField::Missing,
            Some(UpdaterEntry::Invalid(_)) => return TargetField::Incomplete,
            Some(UpdaterEntry::Fields { url, signature }) => (url, signature),
        };
        let url_ok = raw.len() <= 2048
            && !raw.chars().any(char::is_whitespace)
            && tauri::Url::parse(&raw).ok().is_some_and(|url| {
                url.scheme() == "https"
                    && url.host_str().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.fragment().is_none()
            });
        let signature_ok = !signature.is_empty()
            && signature.len() <= 8192
            && signature
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
        if url_ok && signature_ok {
            TargetField::Present
        } else {
            TargetField::Incomplete
        }
    };
    Ok(UpdaterManifest::Targets {
        macos: check(input.platforms.macos),
        windows: check(input.platforms.windows),
        linux: check(input.platforms.linux),
    })
}
#[tauri::command]
pub(crate) async fn updater_manifest_review(
    window: tauri::Window,
    intent: Intent,
) -> Result<Option<UpdaterManifest>, ()> {
    pick_selected(
        window,
        intent,
        "json",
        "选择本地更新清单",
        manifest_project,
        UpdaterManifest::Unknown,
    )
    .await
}

async fn pick_selected<T: Clone + Send + 'static>(
    window: tauri::Window,
    intent: Intent,
    extension: &'static str,
    title: &'static str,
    project: fn(&str) -> io::Result<T>,
    unknown: T,
) -> Result<Option<T>, ()> {
    if window.label() != "main" {
        return Ok(Some(unknown.clone()));
    }
    let (id, cancel) = match intent {
        Intent::Pick { id } => (id, false),
        Intent::Cancel { id } => (id, true),
    };
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Ok(Some(unknown.clone()));
    }
    let id = (extension, id);
    let fallback = unknown.clone();
    let claim = {
        let mut gate = PICKER.lock().map_err(|_| ())?;
        let gate = gate.get_or_insert_with(Gate::default);
        if cancel {
            if let Some((_, flag)) = gate.active.as_ref().filter(|(active, _)| active == &id) {
                flag.store(true, Ordering::Release);
            }
            if gate.cancelled.len() >= 64 {
                gate.cancelled.pop_front();
            }
            gate.cancelled.push_back(id);
            return Ok(None);
        }
        if gate.active.is_some() || gate.cancelled.contains(&id) {
            return Ok(Some(unknown.clone()));
        }
        let flag = Arc::new(AtomicBool::new(false));
        gate.active = Some((id, flag.clone()));
        flag
    };
    let worker = claim.clone();
    let visibility = window.clone();
    let started = Instant::now();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let valid = || {
            !worker.load(Ordering::Acquire)
                && started.elapsed() < TTL
                && window.is_visible().ok() == Some(true)
        };
        if !valid() {
            return None;
        }
        let chosen = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(title)
            .add_filter(
                if extension == "toml" { "TOML" } else { "JSON" },
                &[extension],
            )
            .blocking_pick_file();
        if !valid() {
            return None;
        }
        match chosen {
            Some(FilePath::Path(path)) => {
                Some(sample_selected(&path, extension, valid, project).unwrap_or(unknown.clone()))
            }
            Some(_) => Some(unknown.clone()),
            None => None,
        }
    })
    .await;
    // 查询窗口可能需要主线程，在获取选择器互斥锁之前完成。
    let visible = visibility.is_visible().ok() == Some(true);
    let mut gate = PICKER.lock().map_err(|_| ())?;
    if let Some(gate) = gate.as_mut() {
        gate.active = None;
    }
    if claim.load(Ordering::Acquire) || started.elapsed() >= TTL || !visible {
        return Ok(None);
    }
    Ok(answer.unwrap_or(Some(fallback)))
}

#[cfg(test)]
#[test]
fn selected_preview_uses_only_held_bounded_v2_input() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().canonicalize().unwrap().join("backup.toml");
    let body = "format_version = 2\nplatform = 'macos'\nbrew = []\n[tools]\nnode = ['22.1.0']\n[global_env]\nPRIVATE = 'CANARY'\n";
    std::fs::write(&path, body).unwrap();
    assert!(sample(&path, || false).is_err());
    assert!(project(&body.replace("format_version = 2", "format_version = 1")).is_err());
    assert!(project(&body.replace("macos", "unknown")).is_err());
    assert_eq!(
        project(&body.replace("node =", "nodejs =")).unwrap(),
        ResultView::Preview {
            node: Pin::Unknown,
            python: Pin::Absent
        }
    );
    assert_eq!(
        sample(&path, || true).unwrap(),
        ResultView::Preview {
            node: Pin::Exact {
                version: "22.1.0".into()
            },
            python: Pin::Absent,
        }
    );
    let alias = path.with_file_name("alias.toml");
    std::os::unix::fs::symlink(&path, &alias).unwrap();
    assert!(sample(&alias, || true).is_err());
    let checks = std::cell::Cell::new(0);
    assert!(sample(&path, || {
        checks.set(checks.get() + 1);
        if checks.get() == 2 {
            std::fs::rename(&path, path.with_file_name("old.toml")).unwrap();
            std::fs::write(&path, body).unwrap();
        }
        true
    })
    .is_err());
    std::fs::write(&path, vec![b'x'; LIMIT as usize + 1]).unwrap();
    assert!(sample(&path, || true).is_err());
}

#[test]
fn updater_manifest_requires_named_objects_and_unique_targets() {
    for malformed in [
        r#"["0.7.6",{}]"#,
        r#"{"version":"0.7.6","platforms":[{"url":"https://example.test/a","signature":"AAAA"}]}"#,
        r#"{"version":"0.7.6","platforms":{},"platforms":{}}"#,
        r#"{"version":"0.7.6","platforms":{"darwin-aarch64":null,"darwin-aarch64":null}}"#,
    ] {
        assert!(manifest_project(malformed).is_err());
    }
    let array_entry =
        r#"{"version":"0.7.6","platforms":{"darwin-aarch64":["https://example.test/a","AAAA"]}}"#;
    assert!(matches!(
        manifest_project(array_entry),
        Ok(UpdaterManifest::Targets {
            macos: TargetField::Incomplete,
            ..
        })
    ));
}

#[test]
fn updater_manifest_reports_only_fixed_structural_states() {
    let manifest = r#"{"version":"0.7.6","platforms":{"darwin-aarch64":{"url":"https://example.test/do-not-show","signature":"Q0FOQVJZ"},"windows-x86_64":null, "darwin-x86_64":{"url":"https://example.test/no"}}}"#;
    let temp = tempfile::tempdir().unwrap();
    let target = temp.path().canonicalize().unwrap().join("latest.json");
    std::fs::write(&target, manifest).unwrap();
    let alias = target.with_file_name("alias.json");
    std::os::unix::fs::symlink(&target, &alias).unwrap();
    assert!(sample_selected(&alias, "json", || true, manifest_project).is_err());
    assert!(sample_selected(&target, "toml", || true, manifest_project).is_err());
    assert!(sample_selected(&target, "json", || false, manifest_project).is_err());
    let result = sample_selected(&target, "json", || true, manifest_project).unwrap();
    assert_eq!(
        result,
        UpdaterManifest::Targets {
            macos: TargetField::Present,
            windows: TargetField::Incomplete,
            linux: TargetField::Missing
        }
    );
    assert_eq!(
        serde_json::to_string(&result).unwrap(),
        r#"{"kind":"targets","macos":"present","windows":"incomplete","linux":"missing"}"#
    );
    assert!(manifest_project(&manifest.replace("0.7.6", "0.7.6-beta")).is_err());
    let duplicated = manifest.replace(
        r#""signature":"Q0FOQVJZ""#,
        r#""signature":"Q0FOQVJZ","signature":"AAAA""#,
    );
    assert!(matches!(
        manifest_project(&duplicated),
        Ok(UpdaterManifest::Targets {
            macos: TargetField::Incomplete,
            ..
        })
    ));
}
