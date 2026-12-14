use super::{err, Result};
use crate::operations;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    path::{Component, Path, PathBuf},
};

const MAX_BYTES: usize = 2 * 1024 * 1024;

pub(super) fn digest(input: &[u8]) -> String {
    format!("{:x}", Sha256::digest(input))
}

/// All relative paths are constructed by the adapters. Refuse links at every level,
/// including a dangling link at the destination and Windows directory junctions.
pub(super) fn checked(root: &Path, relative: &str) -> Result<PathBuf> {
    let mut path = root.to_owned();
    for part in Path::new(relative).components() {
        let Component::Normal(name) = part else {
            return err("目标文件路径无效");
        };
        path.push(name);
        match fs::symlink_metadata(&path) {
            Ok(meta) => {
                #[cfg(windows)]
                let linked = {
                    use std::os::windows::fs::MetadataExt;
                    meta.file_attributes() & 0x400 != 0
                };
                #[cfg(not(windows))]
                let linked = meta.is_symlink();
                if linked || !(meta.is_dir() || meta.is_file()) {
                    return err("路径中包含链接或非常规文件，已停止操作");
                }
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(path)
}

pub(super) fn read(root: &Path, relative: &str) -> Result<Option<String>> {
    let path = checked(root, relative)?;
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    let mut raw = String::new();
    file.take((MAX_BYTES + 1) as u64).read_to_string(&mut raw)?;
    if raw.len() > MAX_BYTES {
        return err("文件超过 2 MiB，已停止读取");
    }
    Ok(Some(raw))
}

pub(super) struct Edit {
    pub root: PathBuf,
    pub path: String,
    pub before: Option<String>,
    pub after: Option<String>,
}

impl Edit {
    fn check(&self, expected: &Option<String>) -> Result<()> {
        if read(&self.root, &self.path)? != *expected {
            return err(format!("{} 已在别处修改，请重新预览", self.path));
        }
        Ok(())
    }

    fn replace(&self, expected: &Option<String>, next: &Option<String>) -> Result<()> {
        self.check(expected)?;
        if expected == next {
            return Ok(());
        }
        let path = checked(&self.root, &self.path)?;
        let permissions = if expected.is_some() {
            let permissions = fs::metadata(&path)?.permissions();
            if permissions.readonly() {
                return err(format!("{} 为只读文件，已停止操作", self.path));
            }
            Some(permissions)
        } else {
            None
        };
        if let Some(text) = next {
            if text.len() > MAX_BYTES {
                return err("写入结果超过 2 MiB");
            }
            let dir = path
                .parent()
                .ok_or_else(|| std::io::Error::other("缺少父目录"))?;
            fs::create_dir_all(dir)?;
            let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
            tmp.write_all(text.as_bytes())?;
            if let Some(permissions) = permissions {
                tmp.as_file().set_permissions(permissions)?;
            }
            tmp.as_file().sync_all()?;
            self.check(expected)?;
            // Existing files use atomic replacement, new files must never clobber a concurrent create.
            if expected.is_some() {
                tmp.persist(path).map_err(|e| e.error)?;
            } else {
                tmp.persist_noclobber(path).map_err(|e| e.error)?;
            }
        } else {
            fs::remove_file(path)?;
        }
        Ok(())
    }
}

/// Commit the private catalog last. Only undo our own writes, never a concurrent user's changes.
pub(super) fn commit(edits: &[Edit], job: &str) -> Result<()> {
    for edit in edits {
        edit.check(&edit.before)?;
    }
    let mut written = 0;
    let result = (|| {
        for edit in edits {
            if operations::cancelled(job) {
                return err("操作已取消");
            }
            edit.replace(&edit.before, &edit.after)?;
            written += 1;
            edit.check(&edit.after)?;
        }
        Ok(())
    })();
    if let Err(cause) = result {
        let mut conflicts = Vec::new();
        for edit in edits[..written].iter().rev() {
            if edit.before != edit.after && edit.replace(&edit.after, &edit.before).is_err() {
                conflicts.push(edit.path.as_str());
            }
        }
        if !conflicts.is_empty() {
            operations::partial(job);
            return err(format!(
                "{cause}。以下文件恢复失败，请手动检查：{}",
                conflicts.join("、")
            ));
        }
        return Err(cause);
    }
    Ok(())
}
