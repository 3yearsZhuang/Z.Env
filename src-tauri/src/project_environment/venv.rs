//! 项目页独立读取 .venv。只检查配置和文件引用，不导入项目、不运行虚拟环境中的程序。
use super::{
    files::{directory_stamp, Reader},
    python, selected_root, Match, PythonProjectEnvironment, PythonProjectRequest,
};
use crate::{
    domain::{Health, InventorySnapshot, ProviderId, ToolId},
    inventory::has_complete_coverage,
};
use serde::Serialize;
use std::{io::ErrorKind, path::Path};

#[derive(Debug, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum VirtualEnvironment {
    Absent,
    Broken {
        reason: &'static str,
    },
    Unknown {
        reason: &'static str,
    },
    Mismatch {
        reason: &'static str,
    },
    Linked {
        base_executable: String,
        provider_id: ProviderId,
        version: String,
        requirement_match: Match,
    },
}

/// 额外观测只在项目页返回，不参与配方的声明证据或任何写入批准。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PythonProjectInspection {
    #[serde(flatten)]
    pub report: PythonProjectEnvironment,
    pub virtual_environment: VirtualEnvironment,
}

pub fn inspect_python_project(
    snapshot: &InventorySnapshot,
    request: &PythonProjectRequest,
) -> Result<PythonProjectInspection, &'static str> {
    if snapshot.request_id != request.snapshot_request_id {
        return Err("Python 清单已变化，请重新核对");
    }
    let directory = selected_root(&request.path)?;
    let report = python::inspect_at(snapshot, request, directory)?;
    let virtual_environment = inspect(snapshot, &report).unwrap_or_else(metadata_error);
    Ok(PythonProjectInspection {
        report,
        virtual_environment,
    })
}

use VirtualEnvironment::{Absent, Broken, Linked, Mismatch, Unknown};

fn metadata_error(error: std::io::Error) -> VirtualEnvironment {
    if error.kind() == ErrorKind::NotFound {
        Broken {
            reason: "虚拟环境的配置或解释器已缺失，可能是项目移动或基础 Python 已卸载。",
        }
    } else {
        Unknown {
            reason: "无法读取虚拟环境，请检查目录和文件权限。",
        }
    }
}

fn inspect(
    snapshot: &InventorySnapshot,
    report: &PythonProjectEnvironment,
) -> std::io::Result<VirtualEnvironment> {
    let root = Path::new(&report.project_directory).join(".venv");
    match root.symlink_metadata() {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Absent),
        Err(error) => return Err(error),
        Ok(meta) if !meta.is_dir() => {
            return Ok(Unknown {
                reason: ".venv 是外部链接或非常规目录，未继续读取。",
            })
        }
        _ => {}
    }
    let cfg = root.join("pyvenv.cfg");
    let bin = root.join(if cfg!(windows) { "Scripts" } else { "bin" });
    let interpreter = bin.join(if cfg!(windows) {
        "python.exe"
    } else {
        "python"
    });
    let changed = || Unknown {
        reason: "核对期间文件已变化，请刷新后重试。",
    };
    let Ok(before) = directory_stamp(&root) else {
        return Ok(changed());
    };
    if !cfg.symlink_metadata()?.is_file() || !bin.symlink_metadata()?.is_dir() {
        return Ok(Unknown {
            reason: "配置文件或可执行目录为链接或非常规文件，未继续读取。",
        });
    }
    let mut reader = Reader::default();
    let Ok(Some(text)) = reader.read(&cfg) else {
        return Ok(Unknown {
            reason: "无法完整读取 pyvenv.cfg，未推断基础版本。",
        });
    };
    let mut version = None;
    let mut home = None;
    let mut executable = None;
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        let field = match key.trim().to_ascii_lowercase().as_str() {
            "version" => &mut version,
            "home" => &mut home,
            "executable" | "base-executable" => &mut executable,
            _ => continue,
        };
        if value.is_empty() || value.chars().any(char::is_control) || field.replace(value).is_some()
        {
            return Ok(Unknown {
                reason: "pyvenv.cfg 的关键字段重复或无效。",
            });
        }
    }
    let Some(home) = home.map(Path::new).filter(|p| p.is_absolute()) else {
        return Ok(Unknown {
            reason: "pyvenv.cfg 缺少可确认的 Python 基础目录。",
        });
    };
    let target = interpreter.canonicalize()?;
    let meta = target.metadata()?;
    if !meta.is_file() {
        return Ok(Broken {
            reason: "虚拟环境的解释器没有指向普通文件。",
        });
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return Ok(Broken {
                reason: "虚拟环境的解释器缺少执行权限。",
            });
        }
    }
    if target.starts_with(&root) {
        return Ok(Unknown {
            reason: "解释器保存在虚拟环境内部，仅凭文件副本无法确认基础实例。",
        });
    }
    let mut bases = snapshot.installations.iter().filter(|i| {
        i.tool_id == ToolId::from("python")
            && !i.stale
            && i.health == Health::Healthy
            && i.provider_package.provider_id != ProviderId::Path
            && i.canonical_executable_path.as_deref().map(Path::new) == Some(&target)
            && snapshot.providers.iter().any(|p| {
                p.provider_id == i.provider_package.provider_id
                    && has_complete_coverage(p, &i.tool_id)
            })
    });
    let Some(base) = bases.next() else {
        return Ok(Unknown {
            reason: "当前清单未找到已核对的基础实例，请刷新 Python 来源。",
        });
    };
    if bases.next().is_some() {
        return Ok(Unknown {
            reason: "多个安装实例指向同一文件，无法确定唯一来源。",
        });
    }
    let Some(actual) = base
        .version
        .as_deref()
        .filter(|v| crate::providers::python::stable(v))
    else {
        return Ok(Unknown {
            reason: "基础实例缺少可确认的精确版本。",
        });
    };
    if version.is_some_and(|v| v != actual) {
        return Ok(Mismatch {
            reason: "pyvenv.cfg 记录的版本与当前基础实例不同。",
        });
    }
    if let Some(recorded) = executable.map(Path::new) {
        if !recorded.is_absolute() || recorded.canonicalize().ok().as_ref() != Some(&target) {
            return Ok(Mismatch {
                reason: "pyvenv.cfg 记录的解释器与当前链接目标不同。",
            });
        }
    }
    let home = home.canonicalize()?;
    if ![
        Some(target.as_path()),
        base.executable_path.as_deref().map(Path::new),
        executable.map(Path::new),
    ]
    .into_iter()
    .flatten()
    .filter_map(Path::parent)
    .any(|dir| dir.canonicalize().ok().as_ref() == Some(&home))
    {
        return Ok(Mismatch {
            reason: "pyvenv.cfg 的基础目录与已识别的解释器不一致。",
        });
    }
    if !reader.unchanged()
        || directory_stamp(&root).ok() != Some(before)
        || interpreter.canonicalize().ok().as_ref() != Some(&target)
    {
        return Ok(changed());
    }
    let requirement_match = report
        .candidates
        .iter()
        .find(|item| item.installation_id == base.installation_id)
        .map_or(Match::Unknown, |item| item.requirement_match.clone());
    Ok(Linked {
        base_executable: target.to_string_lossy().into_owned(),
        provider_id: base.provider_package.provider_id,
        version: actual.to_owned(),
        requirement_match,
    })
}
