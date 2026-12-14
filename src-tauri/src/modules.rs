//! 内置模块的设备偏好与命令准入。CommandArg 在原生侧生成，调用方不能提供许可。
//! 每个许可持有到命令返回；停用只在该模块空闲时提交并撤销未消费的计划。
use crate::{ai_workspace, config, operation_plan::OperationPlanService};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::ipc::{CommandArg, CommandItem, InvokeError};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Ord, PartialOrd)]
#[serde(rename_all = "camelCase")]
enum Module {
    Development,
    Ai,
    Containers,
    Maintenance,
}
use Module::*;
const ALL: [Module; 4] = [Development, Ai, Containers, Maintenance];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Selection {
    pub(crate) development: bool,
    pub(crate) ai: bool,
    pub(crate) containers: bool,
    maintenance: bool,
}
impl Selection {
    const ALL: Self = Self {
        development: true,
        ai: true,
        containers: true,
        maintenance: true,
    };
    fn allows(self, id: Module) -> bool {
        match id {
            Development => self.development,
            Ai => self.ai,
            Containers => self.containers,
            Maintenance => self.maintenance,
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Definition {
    id: Module,
    name: String,
    description: String,
    requirements: String,
    access: String,
}
fn definitions() -> Vec<Definition> {
    serde_json::from_str(include_str!("../../src/data/modules.json")).expect("内置模块声明格式错误")
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    schema_version: u8,
    revision: u32,
    enabled: Selection,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Catalog {
    #[serde(flatten)]
    settings: Settings,
    first_run: bool,
    platform: &'static str,
    modules: Vec<Definition>,
}
type Result<T> = std::result::Result<T, String>;
const CONFLICT: &str = "功能模块设置已在其他窗口修改，请重新打开应用后再试。";
const INVALID: &str = "无法读取功能模块设置，请检查 ~/.zenv/modules-v1.json。已暂停可选模块。";

fn read(path: &Path) -> Result<Settings> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() && meta.len() <= 16384 => {
            let settings: Settings = serde_json::from_slice(&fs::read(path).map_err(|_| INVALID)?)
                .map_err(|_| INVALID)?;
            if settings.schema_version != 1 || settings.revision == 0 {
                return Err(INVALID.into());
            }
            Ok(settings)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Settings {
            schema_version: 1,
            revision: 0,
            enabled: Selection::ALL,
        }),
        _ => Err(INVALID.into()),
    }
}

#[derive(Default)]
struct State {
    loaded: Option<Settings>,
    active: BTreeMap<Module, usize>,
}

struct SettingsLock(fs::File);
impl SettingsLock {
    fn acquire(dir: &Path) -> Result<Self> {
        let file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(dir.join("modules-v1.lock"))
            .map_err(|_| "无法打开模块设置锁。")?;
        file.try_lock()
            .map_err(|_| "其他窗口正在保存设置，请稍后重试。")?;
        Ok(Self(file))
    }
}
impl Drop for SettingsLock {
    fn drop(&mut self) {
        // 并发启动子进程时可能短暂共享文件描述符。显式释放，不等最后一个副本关闭。
        let _ = self.0.unlock();
    }
}

#[derive(Clone)]
pub(crate) struct Registry {
    path: Option<PathBuf>,
    state: Arc<Mutex<State>>,
}
impl Registry {
    pub fn local() -> Self {
        Self::new(
            std::env::var_os("HOME")
                .or_else(|| std::env::var_os("USERPROFILE"))
                .map(PathBuf::from)
                .filter(|dir| dir.is_absolute())
                .map(|dir| dir.join(".zenv/modules-v1.json")),
        )
    }
    fn new(path: Option<PathBuf>) -> Self {
        Self {
            path,
            state: Default::default(),
        }
    }
    fn path(&self) -> Result<&Path> {
        self.path
            .as_deref()
            .ok_or_else(|| "无法定位本机模块设置目录。".into())
    }
    fn current(&self, state: &mut State) -> Result<Settings> {
        let disk = read(self.path()?)?;
        if state.loaded.as_ref().is_some_and(|known| known != &disk) {
            return Err(CONFLICT.into());
        }
        state.loaded = Some(disk.clone());
        Ok(disk)
    }
    fn catalog(&self, settings: Settings) -> Catalog {
        Catalog {
            first_run: settings.revision == 0
                && self
                    .path
                    .as_deref()
                    .and_then(Path::parent)
                    .is_some_and(|dir| !dir.exists()),
            settings,
            platform: std::env::consts::OS,
            modules: definitions(),
        }
    }
    fn load(&self) -> Result<Catalog> {
        let mut state = self.state.lock().map_err(|_| INVALID)?;
        Ok(self.catalog(self.current(&mut state)?))
    }
    /// 仅用于核心界面的只读提示。执行模块命令仍必须持有 Access。
    pub(crate) fn selection(&self) -> Result<Selection> {
        let mut state = self.state.lock().map_err(|_| INVALID)?;
        Ok(self.current(&mut state)?.enabled)
    }
    fn save(
        &self,
        revision: u32,
        enabled: Selection,
        plans: &OperationPlanService,
        ai: &ai_workspace::Service,
    ) -> Result<Catalog> {
        let mut state = self.state.lock().map_err(|_| INVALID)?;
        let path = self.path()?;
        let dir = path.parent().ok_or(INVALID)?;
        // 首次启动靠目录是否存在来识别。拒绝过期或忙碌请求时不能留下设置目录。
        let previous = self.current(&mut state)?;
        if previous.revision != revision {
            return Err(CONFLICT.into());
        }
        let disabled = ALL
            .into_iter()
            .filter(|id| previous.enabled.allows(*id) && !enabled.allows(*id))
            .collect::<Vec<_>>();
        let busy = definitions()
            .into_iter()
            .filter_map(|m| {
                let count = state.active.get(&m.id).copied().unwrap_or(0);
                (disabled.contains(&m.id) && count > 0)
                    .then(|| format!("{}（{} 项）", m.name, count))
            })
            .collect::<Vec<_>>();
        if !busy.is_empty() {
            return Err(format!(
                "{}仍有任务在运行，请等任务结束后再停用。",
                busy.join("、")
            ));
        }
        fs::create_dir_all(dir).map_err(|_| "无法创建模块设置目录。")?;
        let _writer = SettingsLock::acquire(dir)?;
        // 取得跨进程写锁后再次检查，避免覆盖预检后由另一窗口提交的设置。
        self.current(&mut state)?;
        if previous.enabled == enabled && revision != 0 {
            return Ok(self.catalog(previous));
        }
        let next = Settings {
            schema_version: 1,
            revision: revision.checked_add(1).ok_or(INVALID)?,
            enabled,
        };
        let bytes = serde_json::to_vec_pretty(&next).map_err(|_| INVALID)?;
        config::atomic_write(path, &bytes).map_err(|_| "保存功能模块设置失败，原设置仍有效。")?;
        if disabled.contains(&Containers) {
            plans.discard_container_plans();
        }
        if disabled.contains(&Development) {
            plans.discard_tool_plans();
        }
        if disabled.contains(&Ai) {
            ai.discard_preview();
        }
        state.loaded = Some(next.clone());
        Ok(self.catalog(next))
    }
    fn enter(&self, command: &str) -> Result<Access> {
        let mut state = self.state.lock().map_err(|_| INVALID)?;
        let settings = self.current(&mut state)?;
        let id = match command {
            "system_stats" | "service_list" | "service_action" | "cache_list" | "cache_clean" => {
                Maintenance
            }
            "runtime_overview" | "runtime_context_plan" | "runtime_context_execute" => Containers,
            s if s.starts_with("docker_") => Containers,
            s if s.starts_with("ai_workspace_") => Ai,
            _ => Development,
        };
        if !settings.enabled.allows(id) {
            let name = definitions()
                .into_iter()
                .find(|d| d.id == id)
                .ok_or(INVALID)?
                .name;
            return Err(format!(
                "「{name}」已停用，请在设置的功能模块中启用后重试。"
            ));
        }
        let mut held = vec![id];
        if matches!(command, "doctor_run" | "snapshot_export") && settings.enabled.containers {
            held.push(Containers);
        }
        for module in &held {
            *state.active.entry(*module).or_default() += 1;
        }
        Ok(Access {
            registry: self.clone(),
            held,
        })
    }
}

pub(crate) struct Access {
    registry: Registry,
    held: Vec<Module>,
}
impl Access {
    pub fn containers(&self) -> bool {
        self.held.contains(&Containers)
    }
}
impl Drop for Access {
    fn drop(&mut self) {
        let mut state = self
            .registry
            .state
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        for module in &self.held {
            if let Some(count) = state.active.get_mut(module) {
                *count -= 1;
            }
        }
    }
}
impl<'de, R: tauri::Runtime> CommandArg<'de, R> for Access {
    fn from_command(command: CommandItem<'de, R>) -> std::result::Result<Self, InvokeError> {
        let name = command.name;
        let registry = tauri::State::<Registry>::from_command(command)?;
        registry.enter(name).map_err(InvokeError::from)
    }
}

#[tauri::command(async)]
pub(crate) fn module_catalog(registry: tauri::State<'_, Registry>) -> Result<Catalog> {
    registry.load()
}
#[tauri::command(async)]
pub(crate) fn module_save(
    registry: tauri::State<'_, Registry>,
    plans: tauri::State<'_, OperationPlanService>,
    ai: tauri::State<'_, ai_workspace::Service>,
    revision: u32,
    enabled: Selection,
) -> Result<Catalog> {
    registry.save(revision, enabled, &plans, &ai)
}

#[cfg(test)]
pub(crate) mod tests;
