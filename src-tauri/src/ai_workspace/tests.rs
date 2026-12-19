use super::*;
use std::fs;
use tempfile::TempDir;

struct Case {
    _dir: TempDir,
    store: PathBuf,
    project: String,
    service: Service,
}
impl Case {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("private");
        let root = dir.path().join("project");
        fs::create_dir(&root).unwrap();
        Self {
            _dir: dir,
            store,
            project: root.canonicalize().unwrap().to_str().unwrap().into(),
            service: Service::default(),
        }
    }
    fn path(&self, tail: &str) -> PathBuf {
        Path::new(&self.project).join(tail)
    }
    fn snapshot(&self) -> Workspace {
        Context::open(&self.store, &self.project)
            .unwrap()
            .workspace()
    }
    fn request(&self, asset: &Asset, remove: bool) -> Request {
        Request {
            project: self.project.clone(),
            revision: self.snapshot().revision,
            change: Change {
                asset: asset.clone(),
                remove,
            },
        }
    }
    fn plan(&self, asset: &Asset, remove: bool) -> Result<Preview> {
        self.service
            .preview(&self.store, self.request(asset, remove))
    }
    fn execute(&self, p: &Preview) -> Result<()> {
        self.service.apply(&self.store, &p.id)
    }
    fn save(&self, a: &Asset) {
        self.execute(&self.plan(a, false).unwrap()).unwrap();
    }
}
fn example(data: Data) -> Asset {
    Asset {
        name: "review".into(),
        title: "审查".into(),
        clients: CLIENTS.to_vec(),
        data,
    }
}
fn endpoint() -> Asset {
    example(Data::Http {
        url: "https://example.org/mcp".into(),
    })
}

#[test]
fn module_cycle_invalidates_ai_preview_without_writing_project_files() {
    let c = Case::new();
    let preview = c.plan(&endpoint(), false).unwrap();
    let plans =
        crate::operation_plan::OperationPlanService::new(c._dir.path().join("journal.json"));
    crate::modules::tests::cycle_module("maintenance", &plans, &c.service);
    assert!(c.service.plan.lock().unwrap().is_some());
    crate::modules::tests::cycle_module("ai", &plans, &c.service);
    assert!(c.service.plan.lock().unwrap().is_none());
    assert!(c
        .execute(&preview)
        .unwrap_err()
        .to_string()
        .contains("过期"));
    assert!(!c.store.exists());
    assert_eq!(fs::read_dir(&c.project).unwrap().count(), 0);
}

#[test]
fn mcp_formats_preserve_siblings_and_exclude_unrelated_secrets_from_ui() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let c = Case::new();
    fs::create_dir_all(c.path(".codex")).unwrap();
    fs::write(
        c.path(".codex/config.toml"),
        "# existing\nmodel = 'local'\n[mcp_servers.existing]\ncommand = 'other'\n",
    )
    .unwrap();
    fs::write(
        c.path(".mcp.json"),
        r#"{"mcpServers":{"existing":{"env":{"TOKEN":"private-sentinel"}}},"other":true}"#,
    )
    .unwrap();
    let mut asset = endpoint();
    let plan = c.plan(&asset, false).unwrap();
    assert_eq!(plan.files.len(), 3);
    assert!(!serde_json::to_string(&plan)
        .unwrap()
        .contains("private-sentinel"));
    assert!(!c.store.exists());
    assert!(!c.path(".gemini").exists());
    c.execute(&plan).unwrap();
    assert!(c.execute(&plan).is_err());
    let toml = fs::read_to_string(c.path(".codex/config.toml")).unwrap();
    assert!(toml.starts_with("# existing"));
    let v: toml::Table = toml::from_str(&toml).unwrap();
    assert_eq!(
        v["mcp_servers"]["review"]["url"].as_str(),
        Some("https://example.org/mcp")
    );
    let json =
        |path: &str| adapters::parse_json(&fs::read_to_string(c.path(path)).unwrap()).unwrap();
    assert_eq!(json(".mcp.json")["mcpServers"]["review"]["type"], "http");
    assert_eq!(
        json(".gemini/settings.json")["mcpServers"]["review"]["httpUrl"],
        "https://example.org/mcp"
    );
    assert!(!serde_json::to_string(&c.snapshot())
        .unwrap()
        .contains("private-sentinel"));
    asset.data = Data::Stdio {
        command: "server".into(),
        args: vec!["a b".into(), "--stdio".into()],
    };
    c.save(&asset);
    assert_eq!(json(".mcp.json")["mcpServers"]["review"]["args"][0], "a b");
    assert_eq!(json(".mcp.json")["mcpServers"]["review"]["type"], "stdio");
    assert_eq!(
        json(".gemini/settings.json")["mcpServers"]["review"]["command"],
        "server"
    );
    asset.clients.clear();
    c.save(&asset);
    assert!(json(".mcp.json")["mcpServers"].get("review").is_none());
    assert_eq!(
        json(".mcp.json")["mcpServers"]["existing"]["env"]["TOKEN"],
        "private-sentinel"
    );
    assert_eq!(c.snapshot().assets, vec![asset.clone()]);
    let delete = c.plan(&asset, true).unwrap();
    assert!(delete.files.is_empty());
    c.execute(&delete).unwrap();
    assert!(c.snapshot().assets.is_empty());
}

#[test]
fn prompt_blocks_keep_existing_content_and_undo_survives_reopen() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let c = Case::new();
    let original = "my rules\r\n";
    fs::write(c.path("AGENTS.md"), original).unwrap();
    let mut asset = example(Data::Prompt {
        body: "测试\n保持中文".into(),
    });
    c.save(&asset);
    let mut other = asset.clone();
    other.name = "check".into();
    c.save(&other);
    asset.clients.clear();
    c.save(&asset);
    let text = fs::read_to_string(c.path("AGENTS.md")).unwrap();
    assert!(text.starts_with(original) && text.contains("prompt check"));
    assert!(!text.contains("prompt review"));
    let change = c.snapshot().undo.unwrap();
    let reopened = Service::default();
    let plan = reopened
        .preview(&c.store, c.request(&change.asset, change.remove))
        .unwrap();
    reopened.apply(&c.store, &plan.id).unwrap();
    for file in ["AGENTS.md", "CLAUDE.md", "GEMINI.md"] {
        assert!(fs::read_to_string(c.path(file))
            .unwrap()
            .contains("prompt review"));
    }
    c.execute(&c.plan(&other, true).unwrap()).unwrap();
    c.execute(&c.plan(&change.asset, true).unwrap()).unwrap();
    assert_eq!(fs::read_to_string(c.path("AGENTS.md")).unwrap(), original);
    assert!(!c.path("CLAUDE.md").exists());
}

#[test]
fn skills_use_shared_alias_and_can_migrate_to_gemini_only() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let c = Case::new();
    let mut a = example(Data::Skill {
        description: "review: a \"test\"".into(),
        body: "1. Check".into(),
    });
    let p = c.plan(&a, false).unwrap();
    assert_eq!(p.files.len(), 2);
    c.execute(&p).unwrap();
    let shared = c.path(".agents/skills/review/SKILL.md");
    let gemini = c.path(".gemini/skills/review/SKILL.md");
    assert!(shared.exists() && !gemini.exists());
    let body = fs::read_to_string(&shared).unwrap();
    assert!(body.starts_with("---\nname: review\ndescription: \"review: "));
    a.clients = vec![Client::Gemini];
    c.save(&a);
    assert!(gemini.exists() && !shared.exists());
    assert_eq!(fs::read_to_string(&gemini).unwrap(), body);
    fs::write(&gemini, "external").unwrap();
    assert!(!c.snapshot().warnings.is_empty());
    assert!(c.plan(&a, true).is_err());
    assert_eq!(fs::read_to_string(&gemini).unwrap(), "external");
    a.clients = vec![Client::Codex];
    assert!(a.validate().is_err());
}

#[test]
fn stale_preview_revision_change_and_conflicts_never_write() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let c = Case::new();
    let asset = endpoint();
    let old = c.request(&asset, false);
    let plan = c.plan(&asset, false).unwrap();
    fs::write(c.path(".mcp.json"), "{}").unwrap();
    assert!(c.execute(&plan).is_err());
    assert!(!c.path(".codex/config.toml").exists());
    assert!(!c.store.exists());
    let stale = c.plan(&asset, false).unwrap();
    let valid = c.plan(&asset, false).unwrap();
    assert!(c.execute(&stale).is_err());
    c.execute(&valid).unwrap();
    assert!(c.service.preview(&c.store, old).is_err());
    fs::write(
        c.path(".mcp.json"),
        r#"{"mcpServers":{"review":{"command":"other"}}}"#,
    )
    .unwrap();
    assert!(c.plan(&asset, true).is_err());
    assert!(c.path(".codex/config.toml").exists());
}

#[test]
fn malformed_config_including_duplicates_aborts_before_writing() {
    let c = Case::new();
    for raw in [
        r#"{"mcpServers":{"review":{}}}"#,
        r#"{"x":1,"x":2}"#,
        "null",
        "[]",
        "bad json",
    ] {
        fs::write(c.path(".mcp.json"), raw).unwrap();
        assert!(c.plan(&endpoint(), false).is_err());
        assert_eq!(fs::read_to_string(c.path(".mcp.json")).unwrap(), raw);
    }
    assert!(!c.path(".codex").exists());
}

#[test]
fn invalid_names_secrets_and_urls_are_rejected() {
    for name in ["../out", "a/b", "NUL", "com2", "-oops", "x..y", "a--b"] {
        let mut asset = endpoint();
        asset.name = name.into();
        assert!(asset.validate().is_err());
    }
    for url in [
        "http://example.org/mcp",
        "https://user:pass@example.org",
        "https://example.org/mcp?token=x",
        "file:///etc/none",
    ] {
        assert!(example(Data::Http { url: url.into() }).validate().is_err());
    }
    assert!(example(Data::Http {
        url: "http://127.0.0.1:2000/mcp".into()
    })
    .validate()
    .is_ok());
    assert!(example(Data::Stdio {
        command: "demo".into(),
        args: vec!["--token".into()]
    })
    .validate()
    .is_err());
}

#[test]
fn later_write_failure_restores_the_earlier_files() {
    let c = Case::new();
    let root = PathBuf::from(&c.project);
    let first = Edit {
        root: root.clone(),
        path: "AGENTS.md".into(),
        before: Some("old".into()),
        after: Some("new".into()),
    };
    let second = Edit {
        root,
        path: "CLAUDE.md".into(),
        before: None,
        after: Some("x".repeat(2 * 1024 * 1024 + 1)),
    };
    fs::write(c.path("AGENTS.md"), "old").unwrap();
    assert!(storage::commit(&[first, second], "ai-test").is_err());
    assert_eq!(fs::read_to_string(c.path("AGENTS.md")).unwrap(), "old");
    assert!(!c.path("CLAUDE.md").exists());
}

#[cfg(unix)]
#[test]
fn redirected_project_rejects_load_preview_and_apply_before_opening_the_other_library() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let c = Case::new();
    let request = c.request(&endpoint(), false);
    let plan = c.plan(&endpoint(), false).unwrap();
    let other = c._dir.path().join("other");
    fs::create_dir(&other).unwrap();
    let other_context =
        Context::open(&c.store, other.canonicalize().unwrap().to_str().unwrap()).unwrap();
    let library = c.store.join(other_context.filename);
    fs::create_dir_all(library.parent().unwrap()).unwrap();
    fs::write(&library, "invalid json").unwrap();
    fs::rename(&c.project, c._dir.path().join("original")).unwrap();
    std::os::unix::fs::symlink(&other, &c.project).unwrap();
    for result in [
        Context::open(&c.store, &c.project).map(|_| ()),
        c.service.preview(&c.store, request).map(|_| ()),
        c.execute(&plan),
    ] {
        assert!(result.unwrap_err().to_string().contains("目录已变化"));
    }
    assert_eq!(fs::read_to_string(library).unwrap(), "invalid json");
    assert_eq!(fs::read_dir(other).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn symlink_destination_and_parent_are_rejected() {
    let c = Case::new();
    let outside = c._dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, c.path(".codex")).unwrap();
    assert!(c.plan(&endpoint(), false).is_err());
    std::os::unix::fs::symlink(outside.join("missing"), c.path("AGENTS.md")).unwrap();
    assert!(c
        .plan(
            &example(Data::Prompt {
                body: "rules".into()
            }),
            false
        )
        .is_err());
    assert!(!outside.join("missing").exists());
}

#[test]
fn user_home_cannot_be_treated_as_project_configuration() {
    if let Some(home) = std::env::home_dir() {
        let c = Case::new();
        assert!(Context::open(&c.store, home.to_str().unwrap()).is_err());
        assert!(!c.store.exists());
    }
}

#[test]
fn skill_alias_collision_is_blocked_in_both_directions_and_on_apply() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    for (clients, shadow) in [
        (vec![Client::Gemini], ".agents"),
        (vec![Client::Codex, Client::Gemini], ".gemini"),
    ] {
        let c = Case::new();
        let mut a = example(Data::Skill {
            description: "review".into(),
            body: "review".into(),
        });
        a.clients = clients;
        let plan = c.plan(&a, false).unwrap();
        let path = c.path(&format!("{shadow}/skills/review/SKILL.md"));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "external").unwrap();
        assert!(c.execute(&plan).is_err());
        assert!(c.plan(&a, false).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external");
        assert!(!c.store.exists());
        fs::remove_file(&path).unwrap();
        c.save(&a);
        fs::write(&path, "external").unwrap();
        assert_eq!(c.snapshot().warnings.len(), 1);
        c.execute(&c.plan(&a, true).unwrap()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "external");
    }
}

#[test]
fn missing_managed_entry_is_previewed_as_addition_even_in_existing_file() {
    let _lock = operations::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let c = Case::new();
    let asset = endpoint();
    c.save(&asset);
    fs::write(c.path(".mcp.json"), r#"{"other":true}"#).unwrap();
    let repair = c.plan(&asset, false).unwrap();
    assert_eq!(repair.files.len(), 1);
    assert!(repair.files[0].before.is_none());
    assert!(repair.files[0].after.is_some());
    c.execute(&repair).unwrap();
    assert!(c.snapshot().warnings.is_empty());
}
