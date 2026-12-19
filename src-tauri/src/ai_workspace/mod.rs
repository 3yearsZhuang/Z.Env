//! Project-scoped, declarative AI configuration. No server is started and no skill is executed.
mod adapters;
mod storage;
#[cfg(test)]
mod tests;

use crate::{error::AppError, operations};
use adapters::{destination, render, snippet};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use storage::{digest, read, Edit};
use tauri::Manager;

type Result<T> = std::result::Result<T, AppError>;
fn err<T>(message: impl Into<String>) -> Result<T> {
    Err(AppError::Other(message.into()))
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Client {
    Codex,
    Claude,
    Gemini,
}
const CLIENTS: [Client; 3] = [Client::Codex, Client::Claude, Client::Gemini];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Data {
    Http { url: String },
    Stdio { command: String, args: Vec<String> },
    Skill { description: String, body: String },
    Prompt { body: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Asset {
    name: String,
    title: String,
    data: Data,
    clients: Vec<Client>,
}

impl Asset {
    fn kind(&self) -> &'static str {
        match self.data {
            Data::Skill { .. } => "skill",
            Data::Prompt { .. } => "prompt",
            _ => "mcp",
        }
    }
    fn matches(&self, other: &Self) -> bool {
        self.name == other.name && self.kind() == other.kind()
    }
    fn writes(&self, client: Client) -> bool {
        // Gemini also discovers .agents/skills and gives it precedence over .gemini/skills.
        self.clients.contains(&client)
            && !(client == Client::Gemini
                && self.kind() == "skill"
                && self.clients.contains(&Client::Codex))
    }
    // A second copy can shadow the new Skill, or become shadowed by it.
    fn skill_alias(&self) -> Option<Client> {
        if self.kind() != "skill" || !self.clients.contains(&Client::Gemini) {
            return None;
        }
        Some(if self.writes(Client::Codex) {
            Client::Gemini
        } else {
            Client::Codex
        })
    }
    fn validate(&self) -> Result<()> {
        let id = &self.name;
        if id.is_empty()
            || id.len() > 64
            || id.starts_with('-')
            || id.ends_with('-')
            || id.contains("--")
            || !id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            || matches!(id.as_str(), "con" | "prn" | "aux" | "nul" | "synced")
            || ((id.starts_with("com") || id.starts_with("lpt"))
                && id.len() == 4
                && id.as_bytes()[3].is_ascii_digit())
        {
            return err("标识需为 1–64 个小写字母、数字或单个连接符，不能使用保留名称");
        }
        if self.title.trim().is_empty()
            || self.title.chars().count() > 80
            || self.title.contains(char::is_control)
        {
            return err("请填写 1–80 字的名称");
        }
        if self.clients.len() > 3
            || self
                .clients
                .iter()
                .enumerate()
                .any(|(i, c)| self.clients[..i].contains(c))
        {
            return err("目标工具重复");
        }
        if self.kind() == "skill"
            && self.clients.contains(&Client::Codex)
            && !self.clients.contains(&Client::Gemini)
        {
            return err("Codex 的项目 Skills 目录也会被 Gemini CLI 读取，请确认两个目标");
        }
        let body_ok =
            |s: &str| !s.trim().is_empty() && s.len() <= 65536 && !s.contains(['\0', '\r']);
        match &self.data {
            Data::Http { url } => {
                let Ok(parsed) = tauri::Url::parse(url) else {
                    return err("请输入完整的 MCP 地址");
                };
                let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
                if !(parsed.scheme() == "https" || (local && parsed.scheme() == "http"))
                    || parsed.host_str().is_none()
                    || !parsed.username().is_empty()
                    || parsed.password().is_some()
                    || parsed.query().is_some()
                    || parsed.fragment().is_some()
                    || url.len() > 2048
                    || url.contains(char::is_whitespace)
                {
                    return err("请使用 HTTPS 或本机 HTTP 地址，不能包含登录信息、查询参数或片段");
                }
            }
            Data::Stdio { command, args } => {
                if command.is_empty()
                    || command.len() > 1024
                    || command.starts_with('-')
                    || command.trim() != command
                    || command.contains(char::is_control)
                    || args.len() > 64
                    || args
                        .iter()
                        .any(|s| s.len() > 2048 || s.contains(char::is_control))
                {
                    return err("请检查可执行文件和参数，每行填写一个参数");
                }
                if args.iter().any(|arg| {
                    let arg = arg.to_ascii_lowercase();
                    [
                        "--api-key",
                        "--token",
                        "--password",
                        "authorization:",
                        "_api_key=",
                        "_token=",
                    ]
                    .iter()
                    .any(|s| arg.contains(s))
                }) {
                    return err("请勿把密钥写入 MCP 参数，改用服务端支持的环境变量");
                }
            }
            Data::Prompt { body } => {
                if !body_ok(body) || body.contains("zenv:prompt") {
                    return err("请填写不含 Z.Env 管理标记的提示词，最多 64 KiB");
                }
            }
            Data::Skill { description, body } => {
                if !body_ok(body)
                    || description.trim().is_empty()
                    || description.len() > 1024
                    || description.contains(char::is_control)
                {
                    return err("请填写单行技能说明和正文，正文最多 64 KiB");
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    asset: Asset,
    remove: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Library {
    version: u8,
    assets: Vec<Asset>,
    undo: Option<Change>,
}

#[derive(Serialize)]
pub(crate) struct Workspace {
    project: String,
    revision: String,
    assets: Vec<Asset>,
    undo: Option<Change>,
    warnings: Vec<String>,
}

struct Context {
    root: PathBuf,
    store: PathBuf,
    filename: String,
    original: Option<String>,
    library: Library,
    revision: String,
}

impl Context {
    fn open(store: &Path, project: &str) -> Result<Self> {
        let path = Path::new(project);
        if !path.is_absolute() || !path.is_dir() || path.parent().is_none() {
            return err("请选择已存在的项目目录");
        }
        let root = path.canonicalize()?;
        // 从已读项目切页、刷新、预览和确认都先核对目录，再按目录查找私有配置库。
        if !crate::project::matches_directory(path, &root) {
            return err("项目目录已变化，请重新读取项目配置。");
        }
        if root.parent().is_none() || root.to_str().is_none() {
            return err("项目路径无效");
        }
        if std::env::home_dir()
            .and_then(|p| p.canonicalize().ok())
            .is_some_and(|home| home == root)
        {
            return err("请选择具体项目，用户主目录包含全局 AI 配置");
        }
        let filename = format!(
            "ai-workspaces/{}.json",
            digest(root.to_string_lossy().as_bytes())
        );
        let original = read(store, &filename)?;
        let library: Library = match &original {
            None => Library {
                version: 1,
                assets: vec![],
                undo: None,
            },
            Some(text) => serde_json::from_str(text)
                .map_err(|_| AppError::Other("本地 AI 配置库解析失败，未写入任何文件".into()))?,
        };
        if library.version != 1 || library.assets.len() > 128 {
            return err("不支持的 AI 配置库版本或条目数量");
        }
        for (i, asset) in library.assets.iter().enumerate() {
            asset.validate()?;
            if library.assets[..i]
                .iter()
                .any(|previous| previous.matches(asset))
            {
                return err("配置库中有重复条目");
            }
        }
        let revision = digest(original.as_deref().unwrap_or("").as_bytes());
        Ok(Self {
            root,
            store: store.into(),
            filename,
            original,
            library,
            revision,
        })
    }
    fn workspace(self) -> Workspace {
        let mut warnings = Vec::new();
        for asset in &self.library.assets {
            if let Some(alias) = asset.skill_alias() {
                let path = destination(asset, alias);
                if !matches!(read(&self.root, &path), Ok(None)) {
                    warnings.push(format!(
                        "{} · {} · 请检查同名 Skill 的加载优先级",
                        asset.title, path
                    ));
                }
            }
            for client in CLIENTS.into_iter().filter(|c| asset.writes(*c)) {
                let path = destination(asset, client);
                let check = read(&self.root, &path).and_then(|text| {
                    let desired = render(asset, client, text.as_deref(), Some(asset), Some(asset))?;
                    if desired != text {
                        return err("缺少配置，可编辑后重新同步");
                    }
                    Ok(())
                });
                if let Err(e) = check {
                    warnings.push(format!("{} · {} · {e}", asset.title, path))
                }
            }
        }
        Workspace {
            project: self.root.to_string_lossy().into_owned(),
            revision: self.revision,
            assets: self.library.assets,
            undo: self.library.undo,
            warnings,
        }
    }
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    project: String,
    revision: String,
    change: Change,
}

#[derive(Serialize)]
struct Diff {
    path: String,
    before: Option<String>,
    after: Option<String>,
}
#[derive(Serialize)]
pub(crate) struct Preview {
    id: String,
    project: String,
    files: Vec<Diff>,
}

struct Batch {
    edits: Vec<Edit>,
    files: Vec<Diff>,
    project: String,
}
impl Batch {
    /// Keep only file digests and typed changes between preview and execution.
    fn fingerprint(&self) -> String {
        let mut key = self.project.clone();
        for edit in &self.edits {
            key.push_str(&digest(edit.path.as_bytes()));
            for text in [&edit.before, &edit.after] {
                key.push_str(
                    &text
                        .as_ref()
                        .map(|s| digest(s.as_bytes()))
                        .unwrap_or_else(|| "-".into()),
                );
            }
        }
        digest(key.as_bytes())
    }
}

fn prepare(store: &Path, request: &Request) -> Result<Batch> {
    let mut ctx = Context::open(store, &request.project)?;
    if request.revision != ctx.revision {
        return err("项目配置库已更新，请刷新后重试");
    }
    let Change { asset, remove } = &request.change;
    asset.validate()?;
    let library = &mut ctx.library;
    let old = library
        .assets
        .iter()
        .position(|a| a.matches(asset))
        .map(|idx| library.assets.remove(idx));
    if *remove && old.is_none() {
        return err("该配置已不存在");
    }
    let next = (!remove).then_some(asset);
    if next.is_some() && library.assets.len() >= 128 {
        return err("每个项目最多管理 128 项配置");
    }
    let mut edits = Vec::new();
    let mut files = Vec::new();
    for client in CLIENTS {
        let prior = old.as_ref().filter(|a| a.writes(client));
        let wanted = next.filter(|a| a.writes(client));
        if prior.is_none() && wanted.is_none() {
            if next.and_then(Asset::skill_alias) == Some(client) {
                let path = destination(asset, client);
                if read(&ctx.root, &path)?.is_some() {
                    return err(format!(
                        "{path} · 存在同名 Skill，可能互相覆盖，请使用其他标识"
                    ));
                }
                // Recheck the absent alias at commit time, including inside the write lock.
                edits.push(Edit {
                    root: ctx.root.clone(),
                    path,
                    before: None,
                    after: None,
                });
            }
            continue;
        }
        let path = destination(asset, client);
        let before = read(&ctx.root, &path)?;
        let after = render(asset, client, before.as_deref(), prior, wanted)
            .map_err(|e| AppError::Other(format!("{path} · {e}")))?;
        if before != after {
            let previous = match prior {
                Some(prior)
                    if render(asset, client, before.as_deref(), Some(prior), Some(prior))?
                        == before =>
                {
                    Some(snippet(prior, client))
                }
                _ => None,
            };
            files.push(Diff {
                path: path.clone(),
                before: previous,
                after: wanted.map(|a| snippet(a, client)),
            });
        }
        edits.push(Edit {
            root: ctx.root.clone(),
            path,
            before,
            after,
        });
    }
    if files.is_empty() && old.as_ref() == next {
        return err("当前内容与已保存的配置一致");
    }
    library.undo = Some(Change {
        asset: old.clone().unwrap_or_else(|| asset.clone()),
        remove: old.is_none(),
    });
    if let Some(asset) = next {
        library.assets.push(asset.clone())
    }
    let after = serde_json::to_string_pretty(library)
        .map_err(|_| AppError::Other("配置序列化失败".into()))?;
    edits.push(Edit {
        root: ctx.store,
        path: ctx.filename,
        before: ctx.original,
        after: Some(after),
    });
    Ok(Batch {
        edits,
        files,
        project: ctx.root.to_string_lossy().into_owned(),
    })
}

struct Pending {
    id: String,
    time: Instant,
    request: Request,
    fingerprint: String,
}
#[derive(Default)]
pub(crate) struct Service {
    plan: Mutex<Option<Pending>>,
    sequence: AtomicU64,
}
impl Service {
    pub(crate) fn discard_preview(&self) {
        *self.plan.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }
    fn preview(&self, store: &Path, request: Request) -> Result<Preview> {
        let batch = prepare(store, &request)?;
        let fingerprint = batch.fingerprint();
        let id = format!(
            "ai-{}-{}",
            self.sequence.fetch_add(1, Ordering::Relaxed),
            &fingerprint[..12]
        );
        let pending = Pending {
            id: id.clone(),
            time: Instant::now(),
            request,
            fingerprint,
        };
        self.plan
            .lock()
            .map_err(|_| AppError::Other("预览暂不可用".into()))?
            .replace(pending);
        Ok(Preview {
            id,
            project: batch.project,
            files: batch.files,
        })
    }
    fn apply(&self, store: &Path, id: &str) -> Result<()> {
        let plan = self
            .plan
            .lock()
            .map_err(|_| AppError::Other("预览暂不可用".into()))?
            .take_if(|p| p.id == id)
            .ok_or_else(|| AppError::Other("预览已过期或使用过，请重新预览".into()))?;
        operations::run(None, "同步 AI 工具配置", |job| {
            if plan.time.elapsed() > Duration::from_secs(300) {
                return err("预览已过期，请重新预览");
            }
            let batch = prepare(store, &plan.request)?;
            if batch.fingerprint() != plan.fingerprint {
                return err("预览后文件发生变化，请重新预览");
            }
            storage::commit(&batch.edits, job)
        })
    }
}

fn store(app: &tauri::AppHandle) -> std::result::Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录".into())
}

#[tauri::command(async)]
pub(crate) fn ai_workspace_load(
    _access: crate::modules::Access,
    app: tauri::AppHandle,
    project: String,
) -> std::result::Result<Workspace, String> {
    Ok(Context::open(&store(&app)?, &project)?.workspace())
}
#[tauri::command(async)]
pub(crate) fn ai_workspace_preview(
    _access: crate::modules::Access,
    app: tauri::AppHandle,
    service: tauri::State<'_, Service>,
    request: Request,
) -> std::result::Result<Preview, String> {
    Ok(service.preview(&store(&app)?, request)?)
}
#[tauri::command(async)]
pub(crate) fn ai_workspace_apply(
    _access: crate::modules::Access,
    app: tauri::AppHandle,
    service: tauri::State<'_, Service>,
    id: String,
) -> std::result::Result<(), String> {
    Ok(service.apply(&store(&app)?, &id)?)
}
