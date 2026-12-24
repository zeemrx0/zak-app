//! `zak kit ...` invocation: a pure argv builder plus the process runner.

use crate::tools;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Stdio;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Check,
    Install,
    Update,
    Uninstall,
}

impl Action {
    fn as_str(self) -> &'static str {
        match self {
            Action::Check => "check",
            Action::Install => "install",
            Action::Update => "update",
            Action::Uninstall => "uninstall",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", content = "path", rename_all = "lowercase")]
pub enum Scope {
    Global,
    Project(String),
}

#[derive(Debug, Clone, Deserialize)]
pub struct KitRequest {
    pub action: Action,
    pub targets: Vec<String>,
    /// Name of the registered kit source this run belongs to. Always sent, so the CLI never has to guess.
    pub source: String,
    pub kits: Vec<String>,
    /// Project scope only: kits that must be removed from the install.
    #[serde(default)]
    pub no_kits: Vec<String>,
    /// Item IDs (`kit/kind/name`). Install and update only; excludes `kits` and `no_kits`.
    #[serde(default)]
    pub select: Vec<String>,
    /// Host whose selection this host copies and keeps following. One target, install and update only.
    #[serde(default)]
    pub follow: Option<String>,
    /// Stops following and keeps the installed files. Install and update only.
    #[serde(default)]
    pub no_follow: bool,
    pub scope: Scope,
    /// Required, so a malformed request can never become a real run by omission.
    pub dry_run: bool,
}

const TARGETS: &[&str] = &["claude", "codex"];

fn valid_kit(t: &str) -> bool {
    t.starts_with(|c: char| c.is_ascii_alphanumeric())
        && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A source name as `zak kit source add` derives it: `[a-z][a-z0-9-]*`.
fn valid_source(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_lowercase()) && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

const KINDS: &[&str] = &["skills", "rules", "agents"];

/// `kit/kind/name`: a valid kit, `skills|rules|agents`, and a name as the CLI accepts it.
fn valid_item(id: &str) -> bool {
    let parts: Vec<&str> = id.split('/').collect();
    let [kit, kind, name] = parts[..] else { return false };
    valid_source(kit)
        && KINDS.contains(&kind)
        && name.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn project_path(path: &str) -> Result<&str, String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("project scope needs a folder path".into());
    }
    if path.starts_with('-') {
        return Err("project path must not start with '-'".into());
    }
    Ok(path)
}

/// Builds the arguments after the `zak` program name. Always non-interactive: explicit targets, `--json`,
/// the source, and kits whenever the CLI needs them (global scope).
pub fn build_argv(req: &KitRequest) -> Result<Vec<String>, String> {
    if req.targets.is_empty() {
        return Err("select at least one target".into());
    }
    let mut targets: Vec<&str> = Vec::new();
    for t in &req.targets {
        if !TARGETS.contains(&t.as_str()) {
            return Err(format!("unknown target: {t}"));
        }
        if !targets.contains(&t.as_str()) {
            targets.push(t);
        }
    }
    if !valid_source(&req.source) {
        return Err(format!("invalid source name: {:?}", req.source));
    }
    if let Some(bad) = req.kits.iter().find(|t| !valid_kit(t)) {
        return Err(format!("invalid kit name: {bad:?}"));
    }
    if let Some(bad) = req.no_kits.iter().find(|t| !valid_kit(t)) {
        return Err(format!("invalid kit name: {bad:?}"));
    }
    let applies = matches!(req.action, Action::Install | Action::Update);
    if let Some(bad) = req.select.iter().find(|id| !valid_item(id)) {
        return Err(format!("invalid item id: {bad:?}"));
    }
    if !req.select.is_empty() {
        if !applies {
            return Err("select applies to install and update only".into());
        }
        if !req.kits.is_empty() || !req.no_kits.is_empty() {
            return Err("select cannot be combined with kits or no_kits".into());
        }
    }
    if req.follow.is_some() || req.no_follow {
        if !applies {
            return Err("follow and no_follow apply to install and update only".into());
        }
        if req.follow.is_some() && req.no_follow {
            return Err("follow and no_follow exclude each other".into());
        }
    }
    if let Some(source) = &req.follow {
        if !TARGETS.contains(&source.as_str()) {
            return Err(format!("unknown follow host: {source}"));
        }
        if targets.len() != 1 {
            return Err("follow needs exactly one target".into());
        }
        if targets[0] == source {
            return Err("a host cannot follow itself".into());
        }
    }
    let mut argv = vec!["kit".to_string(), req.action.as_str().to_string(), "--target".into(), targets.join(",")];
    match &req.scope {
        Scope::Global => {
            if req.action == Action::Install && req.kits.is_empty() && req.select.is_empty() {
                return Err("global install needs at least one kit or item".into());
            }
            if !req.no_kits.is_empty() {
                return Err("global scope takes an exact kit list; no_kits applies to projects only".into());
            }
            argv.push("--global".into());
        }
        Scope::Project(path) => {
            argv.push(project_path(path)?.to_string());
        }
    }
    argv.push("--source".into());
    argv.push(req.source.clone());
    if !req.kits.is_empty() {
        argv.push("--kit".into());
        argv.push(req.kits.join(","));
    }
    if !req.no_kits.is_empty() {
        argv.push("--no-kit".into());
        argv.push(req.no_kits.join(","));
    }
    if !req.select.is_empty() {
        argv.push("--select".into());
        argv.push(req.select.join(","));
    }
    if let Some(source) = &req.follow {
        argv.push("--follow".into());
        argv.push(source.clone());
    }
    if req.no_follow {
        argv.push("--no-follow".into());
    }
    if req.dry_run && req.action != Action::Check {
        argv.push("--dry-run".into());
    }
    argv.push("--json".into());
    Ok(argv)
}

/// `zak kit ... --json` prints one pretty JSON object per target, back to back.
pub fn parse_json_stream(stdout: &str) -> Result<Vec<Value>, String> {
    serde_json::Deserializer::from_str(stdout)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct RunResult {
    pub exit_code: Option<i32>,
    pub argv: Vec<String>,
    /// Parsed JSON objects (one per target) when stdout was JSON.
    pub reports: Option<Vec<Value>>,
    pub stdout: String,
    pub stderr: String,
}

fn run_zak(argv: Vec<String>) -> Result<RunResult, String> {
    let zak = tools::find_zak().ok_or("zak CLI not found; install it or add it to your login-shell PATH")?;
    let out = tools::command(&zak)
        .args(&argv)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("cannot run zak: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let reports = parse_json_stream(&stdout).ok().filter(|v| !v.is_empty());
    Ok(RunResult {
        exit_code: out.status.code(),
        argv,
        reports,
        stdout,
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

pub fn run(req: &KitRequest) -> Result<RunResult, String> {
    run_zak(build_argv(req)?)
}

/// Registered kit sources as `zak kit source list --json` prints them: `{ schema: 1, sources: [...] }`.
pub fn sources_list() -> Result<Value, String> {
    let r = run_zak(vec!["kit".into(), "source".into(), "list".into(), "--json".into()])?;
    if r.exit_code != Some(0) {
        return Err(error_text(&r));
    }
    parse_sources(&r.stdout)
}

/// Checks the shape of the `kit source list` output before the UI reads it.
pub fn parse_sources(stdout: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(stdout).map_err(|e| format!("kit source list returned invalid JSON: {e}"))?;
    if v.get("schema").and_then(Value::as_i64) != Some(1) || !v.get("sources").is_some_and(Value::is_array) {
        return Err("kit source list returned an unexpected shape".into());
    }
    Ok(v)
}

/// `path` is one kit folder: a folder that holds skills, rules or agents folders. The UI adds several folders with one call each.
pub fn source_add_args(path: &str) -> Result<Vec<String>, String> {
    let path = path.trim();
    if path.is_empty() || path.starts_with('-') {
        return Err("choose a kit source folder".into());
    }
    Ok(vec!["kit".into(), "source".into(), "add".into(), path.into()])
}

pub fn source_relocate_args(name: &str, path: &str) -> Result<Vec<String>, String> {
    source_remove_args(name)?;
    let add = source_add_args(path)?;
    Ok(vec!["kit".into(), "source".into(), "relocate".into(), name.into(), add[3].clone()])
}

pub fn source_remove_args(name: &str) -> Result<Vec<String>, String> {
    if !valid_source(name) {
        return Err(format!("invalid source name: {name:?}"));
    }
    Ok(vec!["kit".into(), "source".into(), "remove".into(), name.into()])
}

fn run_source(argv: Vec<String>) -> Result<String, String> {
    let r = run_zak(argv)?;
    if r.exit_code == Some(0) {
        Ok(r.stdout.trim().to_string())
    } else {
        Err(error_text(&r))
    }
}

pub fn source_add(path: &str) -> Result<String, String> {
    run_source(source_add_args(path)?)
}

pub fn source_relocate(name: &str, path: &str) -> Result<String, String> {
    run_source(source_relocate_args(name, path)?)
}

pub fn source_remove(name: &str) -> Result<String, String> {
    run_source(source_remove_args(name)?)
}

/// Arguments of `zak kit inventory` for both hosts in one scope.
pub fn inventory_argv(scope: &Scope) -> Result<Vec<String>, String> {
    let place = match scope {
        Scope::Global => "--global".to_string(),
        Scope::Project(path) => project_path(path)?.to_string(),
    };
    Ok(["kit", "inventory", "--target", "claude,codex"].map(String::from).into_iter().chain([place, "--json".into()]).collect())
}

/// Per-source kits, items, digest and per-host selection, as the CLI prints them: `{ schema: 2, sources: [...] }`.
pub fn inventory(scope: &Scope) -> Result<Value, String> {
    let r = run_zak(inventory_argv(scope)?)?;
    if r.exit_code != Some(0) {
        return Err(error_text(&r));
    }
    parse_inventory(&r.stdout)
}

pub fn parse_inventory(stdout: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(stdout).map_err(|e| format!("kit inventory returned invalid JSON: {e}"))?;
    if v.get("schema").and_then(Value::as_i64) != Some(2) || !v.get("sources").is_some_and(Value::is_array) {
        return Err("kit inventory returned an unexpected shape".into());
    }
    Ok(v)
}

fn error_text(r: &RunResult) -> String {
    let e = r.stderr.trim();
    if e.is_empty() {
        r.stdout.trim().to_string()
    } else {
        e.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(action: Action, scope: Scope) -> KitRequest {
        KitRequest {
            action,
            targets: vec!["claude".into(), "codex".into()],
            source: "z-agent-kit".into(),
            kits: vec!["general".into(), "unity".into()],
            no_kits: vec![],
            select: vec![],
            follow: None,
            no_follow: false,
            scope,
            dry_run: false,
        }
    }

    #[test]
    fn global_check_argv() {
        let argv = build_argv(&req(Action::Check, Scope::Global)).unwrap();
        assert_eq!(argv, ["kit", "check", "--target", "claude,codex", "--global", "--source", "z-agent-kit", "--kit", "general,unity", "--json"]);
    }

    #[test]
    fn project_dry_run_install() {
        let mut r = req(Action::Install, Scope::Project("/work/app".into()));
        r.dry_run = true;
        let argv = build_argv(&r).unwrap();
        assert_eq!(
            argv,
            ["kit", "install", "--target", "claude,codex", "/work/app", "--source", "z-agent-kit", "--kit", "general,unity", "--dry-run", "--json"]
        );
    }

    #[test]
    fn check_never_gets_dry_run() {
        let mut r = req(Action::Check, Scope::Global);
        r.dry_run = true;
        assert!(!build_argv(&r).unwrap().contains(&"--dry-run".to_string()));
    }

    #[test]
    fn project_scope_without_kits_omits_kit_flag() {
        let mut r = req(Action::Check, Scope::Project("/p".into()));
        r.kits.clear();
        assert!(!build_argv(&r).unwrap().contains(&"--kit".to_string()));
    }

    #[test]
    fn project_no_kits_keep_no_kit_flag_without_a_kit_list() {
        let mut r = req(Action::Update, Scope::Project("/p".into()));
        r.no_kits = vec!["luna".into(), "web".into()];
        let argv = build_argv(&r).unwrap();
        assert_eq!(
            argv,
            ["kit", "update", "--target", "claude,codex", "/p", "--source", "z-agent-kit", "--kit", "general,unity", "--no-kit", "luna,web", "--json"]
        );
        r.kits.clear();
        let argv = build_argv(&r).unwrap();
        assert!(!argv.contains(&"--kit".to_string()));
        assert!(argv.windows(2).any(|w| w == ["--no-kit", "luna,web"]));
    }

    #[test]
    fn no_kits_are_validated_and_rejected_for_global() {
        let mut r = req(Action::Update, Scope::Project("/p".into()));
        r.no_kits = vec!["--force".into()];
        assert!(build_argv(&r).is_err());
        r.no_kits = vec!["a;b".into()];
        assert!(build_argv(&r).is_err());
        let mut g = req(Action::Update, Scope::Global);
        g.no_kits = vec!["luna".into()];
        assert!(build_argv(&g).unwrap_err().contains("projects only"));
    }

    #[test]
    fn rejects_unsafe_or_incomplete_input() {
        let mut r = req(Action::Update, Scope::Global);
        r.targets = vec![];
        assert!(build_argv(&r).is_err());
        r.targets = vec!["claude;rm".into()];
        assert!(build_argv(&r).is_err());
        let mut r = req(Action::Install, Scope::Global);
        r.kits.clear();
        assert!(build_argv(&r).is_err());
        r.kits = vec!["--force".into()];
        assert!(build_argv(&r).is_err());
        assert!(build_argv(&req(Action::Check, Scope::Project("--global".into()))).is_err());
        assert!(build_argv(&req(Action::Check, Scope::Project("  ".into()))).is_err());
    }

    #[test]
    fn duplicate_targets_collapse() {
        let mut r = req(Action::Check, Scope::Global);
        r.targets = vec!["claude".into(), "claude".into()];
        assert_eq!(build_argv(&r).unwrap()[3], "claude");
    }

    #[test]
    fn request_deserializes_from_ui_shape() {
        let r: KitRequest = serde_json::from_str(
            r#"{"action":"update","targets":["claude"],"source":"z-agent-kit","kits":["general"],"scope":{"kind":"project","path":"/p"},"dry_run":true}"#,
        )
        .unwrap();
        assert_eq!(r.scope, Scope::Project("/p".into()));
        assert!(r.no_kits.is_empty());
        let g: KitRequest = serde_json::from_str(
            r#"{"action":"check","targets":["codex"],"source":"z-agent-kit","kits":[],"no_kits":["x"],"scope":{"kind":"global"},"dry_run":false}"#,
        )
        .unwrap();
        assert_eq!(g.scope, Scope::Global);
        assert_eq!(g.no_kits, ["x"]);
    }

    #[test]
    fn dry_run_is_required() {
        let missing = serde_json::from_str::<KitRequest>(r#"{"action":"update","targets":["claude"],"source":"z-agent-kit","kits":["general"],"scope":{"kind":"global"}}"#);
        assert!(missing.is_err());
    }

    #[test]
    fn parses_concatenated_json_objects() {
        let v = parse_json_stream("{\n \"target\": \"claude\"\n}\n{\n \"target\": \"codex\"\n}\n").unwrap();
        assert_eq!(v.len(), 2);
        assert_eq!(v[1]["target"], "codex");
        assert!(parse_json_stream("not json").is_err());
    }

    #[test]
    fn source_add_and_remove_args() {
        assert_eq!(source_add_args("/a b").unwrap(), ["kit", "source", "add", "/a b"]);
        assert_eq!(source_add_args("  /kit ").unwrap(), ["kit", "source", "add", "/kit"]);
        assert!(source_add_args("").is_err());
        assert!(source_add_args("   ").is_err());
        assert!(source_add_args("--x").is_err());
        assert_eq!(source_relocate_args("general", " /kit ").unwrap(), ["kit", "source", "relocate", "general", "/kit"]);
        assert!(source_relocate_args("Bad", "/kit").is_err());
        assert!(source_relocate_args("general", "--bad").is_err());
        assert_eq!(source_remove_args("z-agent-kit").unwrap(), ["kit", "source", "remove", "z-agent-kit"]);
        for bad in ["", "-x", "Z", "a b", "a;b", "1kit", "a_b"] {
            assert!(source_remove_args(bad).is_err(), "{bad:?} must be rejected");
        }
    }

    #[test]
    fn source_is_required_and_validated() {
        let mut r = req(Action::Check, Scope::Global);
        for bad in ["", "--force", "Mixed", "a b", "x;y", "-a"] {
            r.source = bad.into();
            assert!(build_argv(&r).unwrap_err().contains("invalid source"), "{bad:?}");
        }
        let missing = serde_json::from_str::<KitRequest>(r#"{"action":"check","targets":["claude"],"kits":[],"scope":{"kind":"global"},"dry_run":false}"#);
        assert!(missing.is_err(), "a request without a source is malformed");
    }

    #[test]
    fn each_source_builds_its_own_argv() {
        let mut a = req(Action::Update, Scope::Global);
        a.kits.clear();
        let mut b = a.clone();
        b.source = "team-kit".into();
        let (a, b) = (build_argv(&a).unwrap(), build_argv(&b).unwrap());
        assert_eq!(a, ["kit", "update", "--target", "claude,codex", "--global", "--source", "z-agent-kit", "--json"]);
        assert_eq!(b, ["kit", "update", "--target", "claude,codex", "--global", "--source", "team-kit", "--json"]);
    }

    #[test]
    fn parses_source_list_with_an_invalid_source() {
        let ok = r#"{"schema":1,"sources":[{"name":"general","path":"/k","version":null,"kits":[{"id":"general","name":"general"}],"error":null},{"name":"gone","path":"/x","version":null,"kits":[],"error":"not a kit source"}]}"#;
        let v = parse_sources(ok).unwrap();
        assert_eq!(v["sources"].as_array().unwrap().len(), 2);
        assert_eq!(v["sources"][1]["error"], "not a kit source");
        assert!(v["sources"][0]["version"].is_null(), "a local source has no version");
        assert!(parse_sources(r#"{"schema":1,"sources":[]}"#).is_ok());
        assert!(parse_sources(r#"{"schema":2,"sources":[]}"#).is_err());
        assert!(parse_sources(r#"{"schema":1}"#).is_err());
        assert!(parse_sources("nope").is_err());
    }

    #[test]
    fn inventory_needs_schema_two_and_sources() {
        assert!(parse_inventory(r#"{"schema":2,"scope":"global","sources":[{"name":"a","path":"/a","error":"bad"}]}"#).is_ok());
        assert!(parse_inventory(r#"{"schema":1,"items":[]}"#).is_err());
        assert!(parse_inventory(r#"{"schema":2}"#).is_err());
        assert!(parse_inventory("").is_err());
    }

    const ID_A: &str = "general/skills/z-ste";
    const ID_B: &str = "unity/rules/z-unity-core.md";

    fn selecting(action: Action, scope: Scope, ids: &[&str]) -> KitRequest {
        let mut r = req(action, scope);
        r.kits.clear();
        r.select = ids.iter().map(|s| s.to_string()).collect();
        r
    }

    #[test]
    fn select_becomes_one_ordered_flag() {
        let r = selecting(Action::Update, Scope::Project("/p".into()), &[ID_B, ID_A]);
        assert_eq!(
            build_argv(&r).unwrap(),
            ["kit", "update", "--target", "claude,codex", "/p", "--source", "z-agent-kit", "--select", "unity/rules/z-unity-core.md,general/skills/z-ste", "--json"]
        );
    }

    #[test]
    fn select_with_kits_or_no_kits_is_rejected() {
        let mut r = selecting(Action::Install, Scope::Global, &[ID_A]);
        r.kits = vec!["general".into()];
        assert!(build_argv(&r).unwrap_err().contains("cannot be combined"));
        let mut r = selecting(Action::Update, Scope::Project("/p".into()), &[ID_A]);
        r.no_kits = vec!["luna".into()];
        assert!(build_argv(&r).is_err());
    }

    #[test]
    fn select_is_for_install_and_update_only() {
        for action in [Action::Check, Action::Uninstall] {
            assert!(build_argv(&selecting(action, Scope::Global, &[ID_A])).is_err());
        }
    }

    #[test]
    fn plain_item_names_are_accepted() {
        let ids = ["plain-kit/rules/style.md", "plain-kit/skills/my_skill", "plain-kit/agents/Helper.v2.md", "plain-kit/rules/_shared"];
        assert!(build_argv(&selecting(Action::Update, Scope::Global, &ids)).is_ok());
    }

    #[test]
    fn bad_item_ids_are_rejected() {
        for bad in [
            "",
            "general",
            "general/skills",
            "general/skills/z-a/extra",
            "general/tools/z-a",
            "general/skills/a b",
            "general/skills/a,b",
            "general/skills/.hidden",
            "general/skills/..",
            "general/skills/-flag",
            "general/skills/caf\u{e9}",
            "general/skills/a\nb",
            "-general/skills/z-a",
            "General/skills/x",
            "1kit/skills/x",
            "a_b/skills/x",
            "gen eral/skills/z-a",
            "--force",
        ] {
            let r = selecting(Action::Update, Scope::Project("/p".into()), &[ID_A, bad]);
            assert!(build_argv(&r).is_err(), "{bad:?} must be rejected");
        }
    }

    #[test]
    fn follow_argv_and_no_follow_argv() {
        let mut r = req(Action::Install, Scope::Project("/p".into()));
        r.targets = vec!["codex".into()];
        r.kits.clear();
        r.follow = Some("claude".into());
        assert_eq!(
            build_argv(&r).unwrap(),
            ["kit", "install", "--target", "codex", "/p", "--source", "z-agent-kit", "--follow", "claude", "--json"]
        );
        r.follow = None;
        r.no_follow = true;
        r.action = Action::Update;
        assert_eq!(
            build_argv(&r).unwrap(),
            ["kit", "update", "--target", "codex", "/p", "--source", "z-agent-kit", "--no-follow", "--json"]
        );
    }

    #[test]
    fn follow_may_carry_the_source_kits() {
        let mut r = req(Action::Install, Scope::Global);
        r.targets = vec!["codex".into()];
        r.kits = vec!["general".into(), "unity".into()];
        r.follow = Some("claude".into());
        assert_eq!(
            build_argv(&r).unwrap(),
            ["kit", "install", "--target", "codex", "--global", "--source", "z-agent-kit", "--kit", "general,unity", "--follow", "claude", "--json"]
        );
    }

    #[test]
    fn follow_rules() {
        let mut r = req(Action::Update, Scope::Project("/p".into()));
        r.kits.clear();
        r.follow = Some("claude".into());
        assert!(build_argv(&r).unwrap_err().contains("exactly one target"));
        r.targets = vec!["claude".into()];
        assert!(build_argv(&r).unwrap_err().contains("itself"));
        r.targets = vec!["codex".into()];
        r.follow = Some("omp".into());
        assert!(build_argv(&r).is_err());
        r.follow = Some("claude".into());
        r.no_follow = true;
        assert!(build_argv(&r).unwrap_err().contains("exclude each other"));
        r.no_follow = false;
        r.action = Action::Check;
        assert!(build_argv(&r).is_err());
        r.follow = None;
        r.no_follow = true;
        r.action = Action::Uninstall;
        assert!(build_argv(&r).is_err());
    }

    #[test]
    fn global_scope_kits_are_required_for_install_only() {
        for action in [Action::Check, Action::Update, Action::Uninstall] {
            let mut r = req(action, Scope::Global);
            r.kits.clear();
            assert_eq!(
                build_argv(&r).unwrap(),
                ["kit", action.as_str(), "--target", "claude,codex", "--global", "--source", "z-agent-kit", "--json"]
            );
        }
        let mut r = req(Action::Install, Scope::Global);
        r.kits.clear();
        assert!(build_argv(&r).is_err());
        assert!(build_argv(&selecting(Action::Install, Scope::Global, &[ID_A])).is_ok());
    }

    #[test]
    fn request_defaults_for_the_new_fields() {
        let r: KitRequest = serde_json::from_str(
            r#"{"action":"update","targets":["codex"],"source":"z-agent-kit","kits":[],"select":["general/skills/z-ste"],"follow":"claude","scope":{"kind":"global"},"dry_run":false}"#,
        )
        .unwrap();
        assert_eq!(r.select, ["general/skills/z-ste"]);
        assert_eq!(r.follow.as_deref(), Some("claude"));
        assert!(!r.no_follow);
        let old: KitRequest =
            serde_json::from_str(r#"{"action":"update","targets":["claude"],"source":"z-agent-kit","kits":["general"],"scope":{"kind":"global"},"dry_run":true}"#).unwrap();
        assert!(old.select.is_empty() && old.follow.is_none() && !old.no_follow);
    }

    #[test]
    fn inventory_argv_for_both_scopes() {
        assert_eq!(
            inventory_argv(&Scope::Global).unwrap(),
            ["kit", "inventory", "--target", "claude,codex", "--global", "--json"]
        );
        assert_eq!(
            inventory_argv(&Scope::Project(" /work/app ".into())).unwrap(),
            ["kit", "inventory", "--target", "claude,codex", "/work/app", "--json"]
        );
        assert!(inventory_argv(&Scope::Project("".into())).is_err());
        assert!(inventory_argv(&Scope::Project("--global".into())).is_err());
    }
}
