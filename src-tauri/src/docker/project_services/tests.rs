use super::*;
use serde_json::{json, Value};
use std::os::unix::fs::{symlink, PermissionsExt};

const CLI: &str = r#"#!/bin/sh
set -eu
cd "$DOCKER_CONFIG"
echo "$*" >> calls
if [ "$1" = context ]; then
  test "$#" = 4 && test "$2" = ls && test "$3" = --format && test "$4" = '{{json .}}' || exit 8
  cat contexts
  exit 0
fi
test "$1" = --host && test "$2" = unix:///tmp/mock.sock || exit 9
shift 2
if [ "$1" = info ]; then
  test "$#" = 3 && test "$2" = --format && test "$3" = '{{.ID}}' || exit 10
  cat engine
  exit 0
fi
test "$#" = 8 && test "$1" = container && test "$2" = ls && test "$3" = --all && test "$4" = --no-trunc || exit 11
test "$5" = --filter && test "$6" = label=com.docker.compose.project && test "$7" = --format || exit 12
cat rows
case "$(cat change)" in
  engine) echo other > engine;;
  context) echo '{"Name":"other","Current":true,"DockerEndpoint":"unix:///tmp/mock.sock"}' > contexts;;
  config) echo '{"auths":{"PRIVATE":{}}}' > config.json;;
  new) echo PRIVATE > project/compose.yml;;
  file) echo PRIVATE_CHANGED > project/compose.yaml;;
  directory) mv project old; mkdir project; cp old/compose.yaml project/compose.yaml;;
  off) echo PRIVATE >&2; exit 17;;
esac
"#;

struct Fixture {
    tmp: tempfile::TempDir,
    path: String,
}
impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("project");
        fs::create_dir(&dir).unwrap();
        let path = dir
            .canonicalize()
            .unwrap()
            .into_os_string()
            .into_string()
            .unwrap();
        let f = Self { tmp, path };
        for (key, value) in [
            ("docker", CLI),
            ("engine", "mock-engine"),
            ("config.json", "{}"),
            (
                "contexts",
                r#"{"Name":"mock","Current":true,"DockerEndpoint":"unix:///tmp/mock.sock","Description":"PRIVATE"}"#,
            ),
            ("rows", ""),
            ("change", ""),
            ("project/compose.yaml", "PRIVATE unusable YAML : ["),
        ] {
            f.set(key, value);
        }
        fs::set_permissions(
            f.tmp.path().join("docker"),
            fs::Permissions::from_mode(0o700),
        )
        .unwrap();
        f
    }
    fn set(&self, key: &str, value: &str) {
        fs::write(self.tmp.path().join(key), value).unwrap();
    }
    fn observe(&self) -> Result<ProjectServices> {
        observe(&self.path, || Ok(Source::fixture(self.tmp.path())))
    }
    fn trace(&self) -> String {
        fs::read_to_string(self.tmp.path().join("calls")).unwrap_or_default()
    }
}

fn row(path: &str, id: usize) -> Value {
    json!({"id": format!("{id:064x}"),"state":"running","project":"PRIVATE_project","service":"PRIVATE_web","directory":path,"files":format!("{path}/compose.yaml"),"oneoff":"False"})
}

#[test]
fn explicit_local_list_counts_replicas_and_returns_no_labels_or_authority() {
    let f = Fixture::new();
    let path = &f.path;
    let mut rows = [row(path, 1), row(path, 2), row(path, 3)];
    rows[2]["state"] = "exited".into();
    rows[2]["project"] = "unrelated-name".into();
    f.set(
        "rows",
        &rows
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n"),
    );
    let before = crate::project_environment::now();
    let report = f.observe().unwrap();
    assert!((before..=crate::project_environment::now()).contains(&report.observed_at));
    assert_eq!(
        serde_json::to_value(&report).unwrap(),
        json!({
            "projectDirectory":path,"configFile":"compose.yaml","observedAt":report.observed_at,
            "states":{"running":2,"exited":1}
        })
    );
    let commands = f.trace();
    let host = "--host unix:///tmp/mock.sock";
    let context = "context ls --format {{json .}}";
    let info = format!("{host} info --format {{{{.ID}}}}");
    let list=format!("{host} container ls --all --no-trunc --filter label=com.docker.compose.project --format {FORMAT}");
    assert_eq!(
        commands.lines().collect::<Vec<_>>(),
        [context, &info, &list, context, &info]
    );
    for label in [
        "project",
        "service",
        "project.working_dir",
        "project.config_files",
        "oneoff",
    ] {
        assert!(FORMAT.contains(&format!("(.Label \"com.docker.compose.{label}\")")));
    }
    assert!(!FORMAT.contains(".Labels"));
    assert!(!commands.contains(path));
}

#[test]
fn no_match_is_not_a_probe_failure_and_similar_labels_do_not_establish_a_match() {
    let f = Fixture::new();
    assert!(f.observe().unwrap().states.is_empty());
    let path = "/work/dir/同名";
    for (key, value) in [
        ("directory", "/other/dir/同名"),
        ("directory", "/work/dir/同名/"),
        ("directory", ""),
        ("files", "compose.yaml"),
        ("files", "/other/dir/同名/compose.yaml"),
        ("files", "/work/dir/同名/./compose.yaml"),
        ("files", "/work/dir/同名/../同名/compose.yaml"),
        ("files", "/work/dir/同名/compose.yaml,/tmp/other"),
        ("files", "/work/dir/同名/compose.yaml "),
        ("files", "/work/dir/同名/compose.yml"),
        ("files", ""),
        ("project", ""),
        ("service", ""),
        ("oneoff", "True"),
        ("oneoff", ""),
    ] {
        let mut item = row(path, 1);
        item[key] = value.into();
        assert!(
            count(&item.to_string(), path, "compose.yaml")
                .unwrap()
                .is_empty(),
            "{key}"
        );
    }
}

#[test]
fn bad_rows_duplicate_ids_and_partial_or_excessive_output_reject_the_whole_batch() {
    let path = "/work/project";
    let valid = row(path, 1);
    let mut extra = valid.clone();
    extra["command"] = "PRIVATE".into();
    let mut missing = valid.clone();
    missing.as_object_mut().unwrap().remove("service");
    let mut rows = vec![
        valid.to_string(),
        "{".into(),
        extra.to_string(),
        missing.to_string(),
    ];
    for (key, value) in [("id", "short"), ("state", "maybe"), ("files", "bad\nline")] {
        let mut item = row(path, 2);
        item[key] = value.into();
        rows.push(item.to_string());
    }
    for line in rows {
        assert_eq!(
            count(&format!("{valid}\n{line}"), path, "compose.yaml").unwrap_err(),
            INVALID
        );
    }
    let many = (0..2049)
        .map(|i| row(path, i).to_string())
        .collect::<Vec<_>>()
        .join("\n");
    assert_eq!(count(&many, path, "compose.yaml").unwrap_err(), INVALID);
}

#[test]
fn only_one_standard_regular_root_file_and_a_canonical_directory_can_reach_the_cli() {
    let f = Fixture::new();
    let root = Path::new(&f.path);
    let original = root.join("compose.yaml");
    let target = f.tmp.path().join("PRIVATE");
    for filename in FILES {
        let file = root.join(filename);
        fs::rename(&original, &file).unwrap();
        assert_eq!(snapshot(&f.path).unwrap().basename, filename);
        fs::rename(&file, &original).unwrap();
    }
    f.set("project/docker-compose.yml", "PRIVATE");
    assert!(f.observe().is_err());
    fs::remove_file(root.join("docker-compose.yml")).unwrap();
    let alias = f.tmp.path().join("alias");
    symlink(root, &alias).unwrap();
    for path in [
        "/",
        "relative",
        alias.to_str().unwrap(),
        &format!("{}/", f.path),
        &format!("{}/../project", f.path),
    ] {
        assert!(snapshot(path).is_err());
    }
    let comma = f.tmp.path().join("comma,path");
    fs::rename(root, &comma).unwrap();
    assert!(snapshot(comma.canonicalize().unwrap().to_str().unwrap()).is_err());
    fs::rename(&comma, root).unwrap();
    fs::rename(&original, &target).unwrap();
    f.set("project/Dockerfile", "PRIVATE");
    assert!(f.observe().is_err());
    symlink(&target, &original).unwrap();
    assert!(f.observe().is_err());
    fs::remove_file(&original).unwrap();
    fs::hard_link(&target, &original).unwrap();
    assert!(f.observe().is_err());
    fs::remove_file(&original).unwrap();
    fs::create_dir(&original).unwrap();
    assert!(f.observe().is_err());
    assert!(f.trace().is_empty());
}

#[test]
fn overrides_remote_or_malformed_context_never_reach_engine_queries() {
    let f = Fixture::new();
    for key in ["DOCKER_CONFIG", "DOCKER_CONTEXT", "DOCKER_HOST"] {
        let result = observe(&f.path, || {
            reject_overrides(|candidate| candidate == key)?;
            Ok(Source::fixture(f.tmp.path()))
        });
        assert_eq!(result.unwrap_err(), OVERRIDE);
    }
    assert!(f.trace().is_empty());
    let local = r#"{"Name":"local","Current":true,"DockerEndpoint":"unix:///tmp/mock.sock"}"#;
    for text in [
        local.replace("unix:///tmp/mock.sock", "ssh://PRIVATE"),
        local.replace("unix:///tmp/mock.sock", "tcp://PRIVATE"),
        format!("{local}\n{local}"),
        format!("{local}\nmalformed"),
        format!("{local}\n{}", local.replace("true", "\"false\"")),
        local.replace("true", "false"),
    ] {
        f.set("contexts", &text);
        assert!(f.observe().is_err());
    }
    assert!(f.trace().lines().all(|c| c.starts_with("context ls")));
}

#[test]
fn changed_engine_context_files_or_project_and_cli_failure_discard_matches() {
    for change in [
        "engine",
        "context",
        "config",
        "new",
        "file",
        "directory",
        "off",
    ] {
        let f = Fixture::new();
        f.set("rows", &row(&f.path, 1).to_string());
        f.set("change", change);
        let err = f.observe().unwrap_err();
        assert!(
            matches!(err, CHANGED | PROJECT | OFFLINE),
            "{change}: {err}"
        );
        assert!(!err.contains("PRIVATE"));
        assert_eq!(f.trace().matches("container ls").count(), 1);
    }
}
