//! 仅解释当前项目根目录内的 HEAD。不会调用 git、向上找仓库或跟随 gitdir 指针。
use crate::project_environment::local_text;
use serde::Serialize;
use std::path::Path;

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Baseline {
    Absent,
    Unknown,
    Commit { branch: Option<String>, oid: String },
}

pub(super) fn safe_text(value: &str) -> bool {
    !value.chars().any(|c| {
        c.is_control() || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
    })
}

pub(super) fn read(root: &Path) -> Baseline {
    let git = root.join(".git");
    match git.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Baseline::Absent,
        Ok(m) if m.is_dir() => read_head(&git).unwrap_or(Baseline::Unknown),
        _ => Baseline::Unknown,
    }
}

fn commit(oid: &str, branch: Option<&str>) -> Option<Baseline> {
    (matches!(oid.len(), 40 | 64)
        && oid.bytes().all(|b| b.is_ascii_hexdigit())
        && oid.bytes().any(|b| b != b'0'))
    .then(|| Baseline::Commit {
        branch: branch.map(String::from),
        oid: oid.to_ascii_lowercase(),
    })
}

fn read_head(git: &Path) -> Option<Baseline> {
    let head = local_text(&git.join("HEAD"), 512).ok()??;
    let head = head.trim_end_matches(['\r', '\n']);
    let Some(reference) = head.strip_prefix("ref: ") else {
        return commit(head, None);
    };
    let branch = reference.strip_prefix("refs/heads/")?;
    if !safe_text(branch)
        || branch.contains([' ', '~', '^', ':', '?', '*', '[', '\\'])
        || branch.contains("..")
        || branch.contains("@{")
        || branch.ends_with('.')
        || branch
            .split('/')
            .any(|p| p.is_empty() || p.starts_with('.') || p.ends_with(".lock"))
    {
        return None;
    }
    if let Some(oid) = local_text(&git.join(reference), 128).ok()? {
        return commit(oid.trim_end_matches(['\r', '\n']), Some(branch));
    }
    let packed = local_text(&git.join("packed-refs"), 1024 * 1024).ok()??;
    let mut matches = packed.lines().filter_map(|line| {
        let (oid, name) = line.split_once(' ')?;
        (name == reference).then_some(oid)
    });
    let oid = matches.next()?;
    if matches.next().is_some() {
        return None;
    }
    commit(oid, Some(branch))
}
