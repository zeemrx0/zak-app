//! Read-only view of what the kit installed (`zak-lock-<source>.json` per host and source) and the remembered
//! project list.
//!
//! The app never writes lock files. It only reads them to show version and kits.

use crate::tools;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const LOCK_VERSION: i64 = 3;
/// Lock files of the older single-source and tier-based installs. zak 0.5.x removes them.
const LEGACY_LOCKS: &[&str] = &["zak-lock.json", "z-lock.json", "z-global-lock.json"];

/// What one lock file says about one host and one source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Lock {
    pub source: String,
    pub kit_version: String,
    pub kits: Vec<String>,
    /// The lock records an explicit item list. A lock without one records kits only.
    pub saved: bool,
    /// The host this lock copies, when it is linked.
    pub follows: Option<String>,
    pub lock_path: String,
}

/// Locks of each host, one per source, ordered by source name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Hosts {
    pub claude: Vec<Lock>,
    pub codex: Vec<Lock>,
}

/// One place the kit can be installed: the global config roots (`path` is `None`) or a project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Location {
    pub path: Option<String>,
    pub hosts: Hosts,
    /// Set when a lock file exists but cannot be read or has the wrong shape.
    pub error: Option<String>,
    /// A lock of an older, tier-based zak is present. The new zak cannot manage it.
    pub legacy: bool,
}

#[derive(Debug, Serialize)]
pub struct Installs {
    pub global: Location,
    pub projects: Vec<Location>,
    /// Set when the remembered project list cannot be read. The global location is still reported.
    pub projects_error: Option<String>,
}

/// Result of adding a project: the canonical path that was stored and the full list.
#[derive(Debug, Serialize)]
pub struct Added {
    pub path: String,
    pub projects: Vec<String>,
}

/// Global host folders: `(claude, codex)`. `claude_dir` / `codex_dir` are the `CLAUDE_CONFIG_DIR` / `CODEX_HOME`
/// values when set and non-empty.
pub fn global_dirs(home: &Path, claude_dir: Option<&Path>, codex_dir: Option<&Path>) -> (PathBuf, PathBuf) {
    (
        claude_dir.map(Path::to_path_buf).unwrap_or_else(|| home.join(".claude")),
        codex_dir.map(Path::to_path_buf).unwrap_or_else(|| home.join(".codex")),
    )
}

/// Project host folders: `(claude, codex)`.
pub fn project_dirs(project: &Path) -> (PathBuf, PathBuf) {
    (project.join(".claude"), project.join(".codex"))
}

/// `zak-lock-<source>.json` with a valid source name: the source, else `None`.
fn source_of_lock_name(name: &str) -> Option<&str> {
    let source = name.strip_prefix("zak-lock-")?.strip_suffix(".json")?;
    let valid = source.starts_with(|c: char| c.is_ascii_lowercase()) && source.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    valid.then_some(source)
}

/// Reads one lock. `source` is the name the file name carries; the lock must agree.
pub fn read_lock(path: &Path, source: &str) -> Result<Lock, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let json: Value = serde_json::from_str(&text).map_err(|e| format!("{} is not valid JSON: {e}", path.display()))?;
    if json.get("lockVersion").and_then(Value::as_i64) != Some(LOCK_VERSION) {
        return Err(format!("{}: lockVersion must be {LOCK_VERSION}", path.display()));
    }
    if json.get("source").and_then(Value::as_str) != Some(source) {
        return Err(format!("{}: source must be {source}", path.display()));
    }
    let kit_version = json
        .get("kitVersion")
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{}: kitVersion must be a string", path.display()))?;
    let kits = json
        .get("kits")
        .and_then(Value::as_array)
        .and_then(|a| a.iter().map(|t| t.as_str().map(str::to_string)).collect::<Option<Vec<_>>>())
        .ok_or_else(|| format!("{}: kits must be an array of strings", path.display()))?;
    let saved = json.get("selectedResources").is_some_and(|v| !v.is_null());
    let follows = json.get("follows").and_then(Value::as_str).map(str::to_string);
    Ok(Lock { source: source.to_string(), kit_version: kit_version.to_string(), kits, saved, follows, lock_path: path.to_string_lossy().into_owned() })
}

/// Every source lock in one host folder, ordered by file name. A missing folder holds none. Bad locks add to
/// `errors` and do not hide the good ones.
pub fn read_host_locks(dir: &Path, errors: &mut Vec<String>) -> Vec<Lock> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(e) => {
            errors.push(format!("cannot read {}: {e}", dir.display()));
            return Vec::new();
        }
    };
    let mut files: Vec<(String, PathBuf)> = entries
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            source_of_lock_name(&name).map(|s| (s.to_string(), e.path()))
        })
        .collect();
    files.sort();
    let mut locks = Vec::new();
    for (source, path) in files {
        match read_lock(&path, &source) {
            Ok(lock) => locks.push(lock),
            Err(e) => errors.push(e),
        }
    }
    locks
}

/// Builds a location from its two host folders. Both are read so one bad file does not hide the others.
pub fn location(path: Option<String>, claude: &Path, codex: &Path) -> Location {
    let mut loc = Location { path, ..Location::default() };
    let mut errors = Vec::new();
    loc.hosts.claude = read_host_locks(claude, &mut errors);
    loc.hosts.codex = read_host_locks(codex, &mut errors);
    loc.legacy = [claude, codex].iter().any(|dir| LEGACY_LOCKS.iter().any(|name| dir.join(name).is_file()));
    if !errors.is_empty() {
        loc.error = Some(errors.join("; "));
    }
    loc
}

pub fn global_location(home: &Path, claude_dir: Option<&Path>, codex_dir: Option<&Path>) -> Location {
    let (claude, codex) = global_dirs(home, claude_dir, codex_dir);
    location(None, &claude, &codex)
}

pub fn project_location(project: &str) -> Location {
    let (claude, codex) = project_dirs(Path::new(project));
    location(Some(project.to_string()), &claude, &codex)
}

/// A set, non-empty environment value as a path.
/// The app's own environment first, then the login shell's (a Finder launch has neither).
pub fn env_path(key: &str) -> Option<PathBuf> {
    tools::env_value(key).map(PathBuf::from)
}

/// Reads the global location and every remembered project.
pub fn collect(home: &Path, projects: &[String]) -> Installs {
    Installs {
        global: global_location(home, env_path("CLAUDE_CONFIG_DIR").as_deref(), env_path("CODEX_HOME").as_deref()),
        projects: projects.iter().map(|p| project_location(p)).collect(),
        projects_error: None,
    }
}

/// Like `collect`, reading the project list from `store`. A bad store only empties the project list and sets
/// `projects_error`, so the global page keeps working.
pub fn collect_with_store(home: &Path, store: Result<&Path, String>) -> Installs {
    let loaded = store.and_then(load_projects);
    match loaded {
        Ok(projects) => collect(home, &projects),
        Err(e) => Installs { projects_error: Some(e), ..collect(home, &[]) },
    }
}

/// Loads the project list. A missing file is an empty list.
pub fn load_projects(file: &Path) -> Result<Vec<String>, String> {
    match fs::read_to_string(file) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("{} is not a valid project list: {e}", file.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(format!("cannot read {}: {e}", file.display())),
    }
}

pub fn save_projects(file: &Path, projects: &[String]) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(projects).map_err(|e| e.to_string())?;
    // Write a sibling temp file, then rename: a crash never leaves a truncated list behind.
    let mut tmp_name = file.file_name().ok_or_else(|| format!("{} has no file name", file.display()))?.to_os_string();
    tmp_name.push(".tmp");
    let tmp = file.with_file_name(tmp_name);
    fs::write(&tmp, text).map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, file).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("cannot write {}: {e}", file.display())
    })
}

/// Adds a project: absolute, existing directory, canonicalized, not already listed. Returns the stored
/// canonical path and the new list.
pub fn add_project(file: &Path, path: &str) -> Result<Added, String> {
    let path = path.trim();
    if !Path::new(path).is_absolute() {
        return Err("project path must be absolute".into());
    }
    let canonical = fs::canonicalize(path).map_err(|e| format!("cannot open {path}: {e}"))?;
    if !canonical.is_dir() {
        return Err(format!("{path} is not a directory"));
    }
    let canonical = canonical.to_string_lossy().into_owned();
    let mut list = load_projects(file)?;
    if list.contains(&canonical) {
        return Err(format!("{canonical} is already in the list"));
    }
    list.push(canonical.clone());
    save_projects(file, &list)?;
    Ok(Added { path: canonical, projects: list })
}

/// Forgets a project (never touches its files). Returns the new list.
pub fn remove_project(file: &Path, path: &str) -> Result<Vec<String>, String> {
    let path = path.trim();
    let mut list = load_projects(file)?;
    list.retain(|p| p != path);
    save_projects(file, &list)?;
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("zak-desktop-installs-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn lock_json(source: &str, kits: &str, extra: &str) -> String {
        format!(r#"{{"lockVersion":3,"source":"{source}","kitVersion":"0.9.0","kits":{kits}{extra}}}"#)
    }

    #[test]
    fn global_dirs_default_and_env_roots() {
        let (c, x) = global_dirs(Path::new("/h"), None, None);
        assert_eq!(c, Path::new("/h/.claude"));
        assert_eq!(x, Path::new("/h/.codex"));
        let (c, x) = global_dirs(Path::new("/h"), Some(Path::new("/cc")), Some(Path::new("/cx")));
        assert_eq!(c, Path::new("/cc"));
        assert_eq!(x, Path::new("/cx"));
    }

    #[test]
    fn project_dirs_are_the_host_folders() {
        let (c, x) = project_dirs(Path::new("/p"));
        assert_eq!(c, Path::new("/p/.claude"));
        assert_eq!(x, Path::new("/p/.codex"));
    }

    #[test]
    fn lock_names_carry_a_valid_source() {
        assert_eq!(source_of_lock_name("zak-lock-z-agent-kit.json"), Some("z-agent-kit"));
        for bad in ["zak-lock.json", "zak-lock-.json", "zak-lock-Team.json", "zak-lock-1a.json", "zak-lock-a.json.bak", "z-lock.json"] {
            assert_eq!(source_of_lock_name(bad), None, "{bad}");
        }
    }

    #[test]
    fn parses_valid_and_bad_locks() {
        let dir = scratch("locks");
        let ok = dir.join("zak-lock-a.json");
        fs::write(&ok, lock_json("a", r#"["general","unity"]"#, r#","extra":1"#)).unwrap();
        let lock = read_lock(&ok, "a").unwrap();
        assert_eq!(lock.source, "a");
        assert_eq!(lock.kit_version, "0.9.0");
        assert_eq!(lock.kits, ["general", "unity"]);
        assert_eq!(lock.lock_path, ok.to_string_lossy());
        assert!(!lock.saved, "a kits-only lock has no saved items");
        assert_eq!(lock.follows, None);

        let saved = dir.join("zak-lock-b.json");
        fs::write(&saved, lock_json("b", r#"["general"]"#, r#","selectedResources":["general/skills/z-a"],"follows":"claude""#)).unwrap();
        let lock = read_lock(&saved, "b").unwrap();
        assert!(lock.saved);
        assert_eq!(lock.follows.as_deref(), Some("claude"));

        for (name, text) in [
            ("junk", "{not json".to_string()),
            ("old-version", r#"{"lockVersion":2,"source":"x","kitVersion":"1","kits":[]}"#.to_string()),
            ("other-source", lock_json("other", "[]", "")),
            ("version", r#"{"lockVersion":3,"source":"x","kitVersion":7,"kits":[]}"#.to_string()),
            ("kits", r#"{"lockVersion":3,"source":"x","kitVersion":"1","kits":"general"}"#.to_string()),
            ("kit-item", r#"{"lockVersion":3,"source":"x","kitVersion":"1","kits":["a",2]}"#.to_string()),
            ("empty", "{}".to_string()),
        ] {
            let p = dir.join(format!("{name}.json"));
            fs::write(&p, text).unwrap();
            assert!(read_lock(&p, "x").is_err(), "{name} must be an error");
        }
        assert!(read_lock(&dir.join("missing.json"), "x").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn host_reads_every_source_lock_in_name_order() {
        let dir = scratch("multi");
        fs::write(dir.join("zak-lock-team-kit.json"), lock_json("team-kit", r#"["web"]"#, "")).unwrap();
        fs::write(dir.join("zak-lock-z-agent-kit.json"), lock_json("z-agent-kit", r#"["general"]"#, "")).unwrap();
        fs::write(dir.join("settings.json"), "{}").unwrap();
        let mut errors = Vec::new();
        let locks = read_host_locks(&dir, &mut errors);
        assert!(errors.is_empty());
        assert_eq!(locks.iter().map(|l| l.source.as_str()).collect::<Vec<_>>(), ["team-kit", "z-agent-kit"]);
        assert!(read_host_locks(&dir.join("absent"), &mut errors).is_empty());
        assert!(errors.is_empty(), "a missing host folder is not an error");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn location_keeps_good_locks_when_another_is_malformed() {
        let dir = scratch("location");
        let (claude, codex) = (dir.join("claude"), dir.join("codex"));
        fs::create_dir_all(&claude).unwrap();
        fs::create_dir_all(&codex).unwrap();
        fs::write(claude.join("zak-lock-a.json"), lock_json("a", r#"["general"]"#, "")).unwrap();
        fs::write(claude.join("zak-lock-b.json"), "nope").unwrap();
        let loc = location(Some("/p".into()), &claude, &codex);
        assert_eq!(loc.hosts.claude.len(), 1);
        assert!(loc.hosts.codex.is_empty());
        assert!(loc.error.is_some());
        assert!(!loc.legacy);
        let none = location(None, &dir.join("a"), &dir.join("b"));
        assert_eq!(none, Location::default());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_locks_set_the_legacy_flag() {
        for name in ["zak-lock.json", "z-lock.json", "z-global-lock.json"] {
            let dir = scratch("legacy");
            let (claude, codex) = (dir.join("claude"), dir.join("codex"));
            fs::create_dir_all(&codex).unwrap();
            fs::write(codex.join(name), "{}").unwrap();
            let loc = location(None, &claude, &codex);
            assert!(loc.legacy, "{name}");
            assert!(loc.error.is_none(), "a legacy lock is not a read error");
            assert!(loc.hosts.codex.is_empty());
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn global_location_reads_env_roots() {
        let dir = scratch("global");
        fs::write(dir.join("zak-lock-a.json"), lock_json("a", "[]", "")).unwrap();
        let loc = global_location(Path::new("/nonexistent-home"), Some(&dir), None);
        assert_eq!(loc.path, None);
        assert_eq!(loc.hosts.claude[0].kit_version, "0.9.0");
        assert!(loc.hosts.codex.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn project_store_add_duplicate_remove() {
        let dir = scratch("store");
        let store = dir.join("data/projects.json");
        let proj = dir.join("proj");
        fs::create_dir_all(&proj).unwrap();
        let file = dir.join("file.txt");
        fs::write(&file, "x").unwrap();

        assert_eq!(load_projects(&store).unwrap(), Vec::<String>::new());
        let added = add_project(&store, &format!("  {}  ", proj.display())).unwrap();
        let canonical = fs::canonicalize(&proj).unwrap().to_string_lossy().into_owned();
        assert_eq!(added.path, canonical);
        assert_eq!(added.projects, std::slice::from_ref(&canonical));
        assert!(!dir.join("data/projects.json.tmp").exists(), "temp file is renamed away");
        assert_eq!(load_projects(&store).unwrap(), std::slice::from_ref(&canonical));

        assert!(add_project(&store, proj.to_str().unwrap()).unwrap_err().contains("already"));
        assert!(add_project(&store, "relative/dir").unwrap_err().contains("absolute"));
        assert!(add_project(&store, file.to_str().unwrap()).unwrap_err().contains("not a directory"));
        assert!(add_project(&store, dir.join("nope").to_str().unwrap()).is_err());

        assert_eq!(remove_project(&store, &canonical).unwrap(), Vec::<String>::new());
        assert!(proj.is_dir(), "remove only forgets");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_store_keeps_the_global_location() {
        let dir = scratch("corrupt");
        let store = dir.join("projects.json");
        fs::write(&store, "{truncated").unwrap();
        let got = collect_with_store(&dir, Ok(&store));
        assert!(got.projects.is_empty());
        assert!(got.projects_error.unwrap().contains("not a valid project list"));
        let ok = collect_with_store(&dir, Ok(&dir.join("missing.json")));
        assert!(ok.projects_error.is_none());
        let unresolved = collect_with_store(&dir, Err("no app dir".into()));
        assert_eq!(unresolved.projects_error.as_deref(), Some("no app dir"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_replaces_an_existing_store_atomically() {
        let dir = scratch("atomic");
        let store = dir.join("projects.json");
        save_projects(&store, &["/a".to_string()]).unwrap();
        save_projects(&store, &["/b".to_string(), "/c".to_string()]).unwrap();
        assert_eq!(load_projects(&store).unwrap(), ["/b", "/c"]);
        assert!(!dir.join("projects.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
