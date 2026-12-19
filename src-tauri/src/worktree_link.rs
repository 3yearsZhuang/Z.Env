//! macOS: only the fixed metadata relationship under two explicitly chosen roots.
use crate::snapshot::selected::{local, open_at};
use std::{
    collections::VecDeque,
    ffi::{CString, OsStr},
    fs::{File, Metadata},
    io,
    os::unix::{
        ffi::OsStrExt,
        fs::{FileExt, MetadataExt},
        io::AsRawFd,
    },
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri_plugin_dialog::{DialogExt, FilePath};

type Id = (u64, u64);
const TTL: Duration = Duration::from_secs(90);
const MAX: u64 = 4096;
fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}
fn id(m: &Metadata) -> Id {
    (m.dev(), m.ino())
}
fn name(value: &OsStr) -> io::Result<CString> {
    CString::new(value.as_bytes()).map_err(|_| invalid())
}
fn dir(parent: &File, key: &OsStr) -> io::Result<File> {
    let out = open_at(parent, &name(key)?, true)?;
    local(&out)?;
    Ok(out)
}
struct Root {
    path: PathBuf,
    chain: Vec<Id>,
    fd: File,
}
fn root(path: &Path) -> io::Result<Root> {
    let raw = path.to_str().ok_or_else(invalid)?;
    if raw.len() > 2048
        || !raw.starts_with('/')
        || raw == "/"
        || raw.chars().any(char::is_control)
        || raw[1..].split('/').any(|p| matches!(p, "" | "." | ".."))
    {
        return Err(invalid());
    }
    let mut fd = File::open("/")?;
    local(&fd)?;
    let mut chain = vec![id(&fd.metadata()?)];
    for part in path.components().skip(1) {
        let Component::Normal(part) = part else {
            return Err(invalid());
        };
        if chain.len() >= 32 {
            return Err(invalid());
        }
        fd = dir(&fd, part)?;
        chain.push(id(&fd.metadata()?));
    }
    Ok(Root {
        path: path.into(),
        chain,
        fd,
    })
}
impl Root {
    fn current(&self) -> bool {
        root(&self.path).is_ok_and(|fresh| fresh.chain == self.chain)
    }
}

type Stamp = (Id, u64, i64, i64, i64, i64);
fn stamp(file: &File) -> io::Result<Stamp> {
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 || m.len() == 0 || m.len() > MAX {
        return Err(invalid());
    }
    Ok((
        id(&m),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec(),
    ))
}
fn regular(parent: &File, key: &str) -> io::Result<(File, Stamp)> {
    let key = name(OsStr::new(key))?;
    let mut named = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            key.as_ptr(),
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
    let file = open_at(parent, &key, false)?;
    local(&file)?;
    let expected = stamp(&file)?;
    if expected.0 != (named.st_dev as u64, named.st_ino as u64) {
        return Err(invalid());
    }
    Ok((file, expected))
}
fn body(file: &File, expected: Stamp, current: &impl Fn() -> bool) -> io::Result<Vec<u8>> {
    let mut bytes = vec![0; expected.1 as usize];
    if !current() {
        return Err(invalid());
    }
    file.read_exact_at(&mut bytes, 0)?;
    if stamp(file)? != expected || !current() {
        return Err(invalid());
    }
    Ok(bytes)
}
fn one_line(s: &[u8]) -> io::Result<&str> {
    std::str::from_utf8(s.strip_suffix(b"\n").unwrap_or(s))
        .ok()
        .filter(|s| !s.is_empty() && !s.chars().any(char::is_control))
        .ok_or_else(invalid)
}

fn verify(main: &Root, linked: &Root, owner: impl Fn() -> bool) -> io::Result<()> {
    let lost = std::cell::Cell::new(false);
    let current = || {
        if !lost.get() && !(owner() && main.current() && linked.current() && owner()) {
            lost.set(true);
        }
        !lost.get()
    };
    if main.chain.last() == linked.chain.last() || !current() {
        return Err(invalid());
    }
    let git = dir(&main.fd, OsStr::new(".git"))?;
    let worktrees = dir(&git, OsStr::new("worktrees"))?;
    let (gitfile, gs) = regular(&linked.fd, ".git")?;
    let git_current = || {
        current() && regular(&linked.fd, ".git").is_ok_and(|(_, stamp)| stamp == gs) && current()
    };
    let gitbytes = body(&gitfile, gs, &git_current)?;
    let prefix = format!("gitdir: {}/.git/worktrees/", main.path.display());
    let leaf = one_line(&gitbytes)?
        .strip_prefix(&prefix)
        .ok_or_else(invalid)?;
    if leaf.len() > 128
        || !leaf
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        || !leaf
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err(invalid());
    }
    let admin = dir(&worktrees, OsStr::new(leaf))?;
    let (back, bs) = regular(&admin, "gitdir")?;
    let (common, cs) = regular(&admin, "commondir")?;
    let named = || -> io::Result<bool> {
        if !current() {
            return Ok(false);
        }
        let g = dir(&main.fd, OsStr::new(".git"))?;
        let w = dir(&g, OsStr::new("worktrees"))?;
        let a = dir(&w, OsStr::new(leaf))?;
        Ok(id(&g.metadata()?) == id(&git.metadata()?)
            && id(&w.metadata()?) == id(&worktrees.metadata()?)
            && id(&a.metadata()?) == id(&admin.metadata()?)
            && regular(&linked.fd, ".git")?.1 == gs
            && regular(&a, "gitdir")?.1 == bs
            && regular(&a, "commondir")?.1 == cs
            && current())
    };
    if !named()? {
        return Err(invalid());
    }
    let exact = || named().unwrap_or(false);
    let backlink = body(&back, bs, &exact)?;
    let commondir = body(&common, cs, &exact)?;
    let expected = linked.path.join(".git");
    if one_line(&backlink)?.as_bytes() != expected.as_os_str().as_bytes()
        || one_line(&commondir)? != "../.."
        || !named()?
        || body(&gitfile, gs, &exact)? != gitbytes
        || body(&back, bs, &exact)? != backlink
        || body(&common, cs, &exact)? != commondir
        || !named()?
    {
        return Err(invalid());
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Intent {
    Main { id: String },
    Linked { id: String },
    Cancel { id: String },
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ResultView {
    MainSelected,
    LinkedMetadata,
    Unknown,
}
struct Claim {
    id: String,
    started: Instant,
    stop: Arc<AtomicBool>,
    window: tauri::Window,
}
impl Claim {
    fn live(&self) -> bool {
        !self.stop.load(Ordering::Acquire)
            && self.started.elapsed() < TTL
            && self.window.is_visible().ok() == Some(true)
    }
}
#[derive(Default)]
struct Gate {
    active: Option<Arc<Claim>>,
    pending: Option<(Arc<Claim>, Root)>,
    cancelled: VecDeque<String>,
}
static GATE: Mutex<Option<Gate>> = Mutex::new(None);

#[tauri::command]
pub(crate) async fn project_worktree_link(
    _access: crate::modules::Access,
    window: tauri::Window,
    intent: Intent,
) -> Result<Option<ResultView>, ()> {
    if window.label() != "main" {
        return Ok(Some(ResultView::Unknown));
    }
    let (id, phase) = match intent {
        Intent::Main { id } => (id, 0),
        Intent::Linked { id } => (id, 1),
        Intent::Cancel { id } => (id, 2),
    };
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Ok(Some(ResultView::Unknown));
    }
    let (claim, main) = {
        let mut locked = GATE.lock().map_err(|_| ())?;
        let gate = locked.get_or_insert_with(Gate::default);
        if phase == 2 {
            if let Some(active) = gate.active.as_ref().filter(|c| c.id == id) {
                active.stop.store(true, Ordering::Release);
            }
            if gate.pending.as_ref().is_some_and(|(c, _)| c.id == id) {
                gate.pending = None;
            }
            if gate.cancelled.len() >= 64 {
                gate.cancelled.pop_front();
            }
            gate.cancelled.push_back(id);
            return Ok(None);
        }
        if gate.active.is_some() || gate.cancelled.contains(&id) {
            return Ok(Some(ResultView::Unknown));
        }
        let (claim, main) = if phase == 0 {
            gate.pending = None;
            (
                Arc::new(Claim {
                    id,
                    started: Instant::now(),
                    stop: Arc::new(AtomicBool::new(false)),
                    window: window.clone(),
                }),
                None,
            )
        } else {
            if gate.pending.as_ref().is_none_or(|(c, _)| c.id != id) {
                return Ok(Some(ResultView::Unknown));
            }
            let (claim, main) = gate.pending.take().ok_or(())?;
            (claim, Some(main))
        };
        gate.active = Some(claim.clone());
        (claim, main)
    };
    let worker = claim.clone();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let live = || worker.live() && window.is_visible().ok() == Some(true);
        if !live() || main.as_ref().is_some_and(|r| !r.current()) {
            return (None, None);
        }
        let picked = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(if phase == 0 {
                "选择主仓库目录"
            } else {
                "选择要核对的链接目录"
            })
            .blocking_pick_folder();
        if !live() {
            return (None, None);
        }
        let Some(FilePath::Path(path)) = picked else {
            return (None, None);
        };
        let Ok(selected) = root(&path) else {
            return (Some(ResultView::Unknown), None);
        };
        match main {
            Some(main) => (
                Some(if verify(&main, &selected, live).is_ok() {
                    ResultView::LinkedMetadata
                } else {
                    ResultView::Unknown
                }),
                None,
            ),
            None => (Some(ResultView::MainSelected), Some(selected)),
        }
    })
    .await;
    let ok = claim.live();
    let mut locked = GATE.lock().map_err(|_| ())?;
    let gate = locked.as_mut().ok_or(())?;
    if gate
        .active
        .as_ref()
        .is_none_or(|active| !Arc::ptr_eq(active, &claim))
    {
        return Ok(None);
    }
    gate.active = None;
    if !ok || claim.stop.load(Ordering::Acquire) {
        return Ok(None);
    }
    let (result, selected) = answer.map_err(|_| ())?;
    if let Some(root) = selected {
        gate.pending = Some((claim, root));
    }
    Ok(result)
}

#[cfg(test)]
#[test]
fn accepts_only_the_named_bidirectional_relationship() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let main = base.join("main");
    let linked = base.join("linked");
    let leaf = main.join(".git/worktrees/linked");
    std::fs::create_dir_all(&leaf).unwrap();
    std::fs::create_dir(&linked).unwrap();
    std::fs::write(linked.join(".git"), format!("gitdir: {}\n", leaf.display())).unwrap();
    std::fs::write(
        leaf.join("gitdir"),
        format!("{}\n", linked.join(".git").display()),
    )
    .unwrap();
    std::fs::write(leaf.join("commondir"), "../..\n").unwrap();
    let selected_main = root(&main).unwrap();
    let selected_linked = root(&linked).unwrap();
    assert!(verify(&selected_main, &selected_linked, || true).is_ok());
    std::fs::write(leaf.join("gitdir"), "/outside/.git\n").unwrap();
    assert!(verify(&selected_main, &selected_linked, || true).is_err());
    std::fs::write(
        linked.join(".git"),
        "gitdir: /outside/.git/worktrees/linked\n",
    )
    .unwrap();
    assert!(verify(&selected_main, &selected_linked, || true).is_err());
    std::fs::rename(&linked, base.join("old")).unwrap();
    std::fs::create_dir(&linked).unwrap();
    assert!(verify(&selected_main, &selected_linked, || true).is_err());
}
