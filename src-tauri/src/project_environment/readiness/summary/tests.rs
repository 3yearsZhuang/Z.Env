use super::*;
use crate::project_environment::project_readiness;
use std::{fs, path::Path};

fn report(root: &Path, development: bool, ai: bool, containers: bool) -> ReadinessReport {
    let modules = serde_json::from_value(serde_json::json!({
        "development":development, "ai":ai, "containers":containers, "maintenance":false
    }))
    .unwrap();
    project_readiness(root.canonicalize().unwrap().to_str().unwrap())
        .unwrap()
        .summarize(modules)
}

#[test]
fn mixed_project_is_evidence_not_proof_of_local_readiness() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    for (file, text) in [
        (
            "package.json",
            r#"{"engines":{"node":"22"},"scripts":{"postinstall":"PRIVATE"}}"#,
        ),
        ("pnpm-lock.yaml", "PRIVATE"),
        ("pyproject.toml", "[project]\nrequires-python = '>=3.12'"),
        (".mcp.json", "PRIVATE"),
        ("compose.yaml", "PRIVATE"),
    ] {
        fs::write(dir.join(file), text).unwrap();
    }
    let summary = report(dir, true, true, true);
    let [node, python, deps, ai, docker] = &summary.domains;
    assert_eq!(node.required, "22");
    assert_eq!(python.required, ">=3.12");
    assert_eq!(deps.required, "pnpm-lock.yaml");
    assert_eq!(node.next_action, NextAction::CheckVersion);
    assert_eq!(ai.required, "MCP 配置");
    assert_eq!(docker.required, "Docker Compose");
    assert_eq!(docker.scope, "本机容器引擎");
    assert_eq!(ai.next_action, NextAction::OpenAi);
    assert_eq!(docker.next_action, NextAction::OpenContainers);
    assert!(summary.domains.iter().all(|d| d.status == Status::Pending));
    let json = serde_json::to_value(summary).unwrap();
    assert_eq!(json["domains"][0]["nextAction"], "checkVersion");
    assert_eq!(json["domains"][4]["evidence"][0], "compose.yaml");
    assert!(!json.to_string().contains("PRIVATE"));
    assert_eq!(fs::read_dir(dir).unwrap().count(), 5);
}

#[test]
fn disabled_domains_keep_project_evidence_but_no_local_actions() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    for file in ["uv.lock", ".mcp.json", "compose.yml"] {
        fs::write(dir.join(file), "").unwrap();
    }
    let summary = report(dir, false, true, false);
    let [node, python, deps, ai, docker] = &summary.domains;
    assert_eq!(node.next_action, NextAction::None);
    assert_eq!(python.evidence, ["uv.lock"]);
    assert_eq!(docker.evidence, ["compose.yml"]);
    for d in [python, deps, docker] {
        assert_eq!(d.status, Status::Skipped);
        assert_eq!(d.next_action, NextAction::EnableModule);
    }
    assert_eq!(ai.status, Status::Pending);
    assert_eq!(
        report(dir, true, false, true).domains[3].status,
        Status::Skipped
    );
}

#[test]
fn fresh_read_reflects_conflicts_and_cleared_files_without_authority() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let read = || report(dir, true, true, true);
    assert!(read()
        .domains
        .iter()
        .all(|d| d.status == Status::Undeclared && d.next_action == NextAction::None));
    for (name, text) in [
        (".nvmrc", "18"),
        (".node-version", "22"),
        ("package-lock.json", ""),
        ("npm-shrinkwrap.json", ""),
    ] {
        fs::write(dir.join(name), text).unwrap();
    }
    assert_eq!(read().domains[2].status, Status::Pending);
    fs::write(dir.join("yarn.lock"), "").unwrap();
    let summary = read();
    for i in [0, 2] {
        assert_eq!(summary.domains[i].status, Status::Conflict);
        assert_eq!(summary.domains[i].next_action, NextAction::ReviewFiles);
    }
    fs::remove_file(dir.join(".node-version")).unwrap();
    fs::write(dir.join(".python-version"), "PRIVATE").unwrap();
    let updated = read();
    assert_eq!(updated.domains[0].required, "18");
    assert_eq!(updated.domains[1].status, Status::Unknown);
    assert!(!serde_json::to_string(&updated).unwrap().contains("PRIVATE"));
}

#[test]
fn unreadable_markers_never_become_machine_actions() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    for name in ["compose.yml", "AGENTS.md", "yarn.lock"] {
        fs::create_dir(dir.join(name)).unwrap();
    }
    let summary = report(dir, true, true, true);
    for d in &summary.domains[2..] {
        assert_eq!(d.status, Status::Unknown);
        assert_eq!(d.next_action, NextAction::ReviewFiles);
        assert!(d.evidence[0].contains("未确认"));
    }
}
