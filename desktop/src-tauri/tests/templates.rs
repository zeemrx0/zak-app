use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use zak_desktop_lib::{templates::Runner, tools};

const GIT: [(&str, &str, &str); 4] = [
    ("gitignore", "Git ignore", "z-unity-ignore"),
    ("git-exclude", "Local exclude", "z-unity-exclude"),
    ("gitattributes-lfs", "LFS attributes", "z-unity-lfs"),
    ("gitattributes-merge", "Merge attributes", "z-unity-merge"),
];

struct Fixture {
    root: PathBuf,
    runner: Runner,
}

impl Fixture {
    fn new(tag: &str) -> Self {
        let root = std::env::temp_dir().join(format!("zak-git-{tag}-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        // The macOS temporary path often begins with the /var symlink.
        let root = root.canonicalize().unwrap();
        // Exercise the actual resources copied by tauri-build, independent of the current directory.
        let resources = Path::new(env!("CARGO_BIN_EXE_zak-desktop"))
            .parent()
            .unwrap();
        let runner = Runner::new(
            tools::find_node().expect("Node.js is required to run the template helper"),
            resources.join("git-templates/templates.cjs"),
            vec![(
                "Z_TEMPLATES_DIR".into(),
                root.to_string_lossy().into_owned(),
            )],
        );
        Self { root, runner }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.root).unwrap();
    }
}

#[test]
fn bundled_git_templates_round_trip_and_detect_stale_changes() {
    let fixture = Fixture::new("edit");
    let runner = &fixture.runner;
    let dir = fixture.root.join("z-unity-setup");
    let catalog = runner.list().unwrap();
    assert_eq!(catalog["dir"], dir.to_str().unwrap());
    let items = catalog["templates"].as_array().unwrap();
    assert_eq!(items.len(), GIT.len());
    assert!(!dir.exists());
    for (item, (name, label, _)) in items.iter().zip(GIT) {
        assert_eq!(item["name"], name);
        assert_eq!(item["label"], label);
        assert_eq!(item["format"], "text");
        assert_eq!(item["overridden"], false);
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("git-templates")
            .join(name);
        let default = fs::read_to_string(source).unwrap();
        let before = runner.get(name).unwrap();
        assert_eq!(before["default"], default);
        assert_eq!(before["content"], default);
        assert!(before["hash"].is_null());

        let file = dir.join(name);
        let draft = format!("{default}\n# café\r\n");
        let saved = runner.save(name, &draft, None).unwrap();
        assert_eq!(saved.status, 200, "{:?}", saved.body);
        assert_eq!(fs::read(&file).unwrap(), draft.as_bytes());
        assert_eq!(
            fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        let after = runner.get(name).unwrap();
        assert_eq!(after["content"], draft);
        assert_eq!(after["overridden"], true);
        assert_eq!(after["hash"], saved.body["hash"]);
        let hash = after["hash"].as_str().unwrap();
        assert_eq!(hash.len(), 64);

        fs::write(&file, &default).unwrap();
        assert_eq!(runner.save(name, &draft, Some(hash)).unwrap().status, 409);
        assert_eq!(runner.reset(name, Some(hash)).unwrap().status, 409);
        assert_eq!(fs::read(&file).unwrap(), default.as_bytes());
        let fresh = runner.get(name).unwrap();
        assert_eq!(
            runner.reset(name, fresh["hash"].as_str()).unwrap().status,
            200
        );
        assert!(!file.exists());
        assert_eq!(runner.get(name).unwrap(), before);
    }
}

#[test]
fn bundled_helper_rejects_unknown_names_markers_and_invalid_merge_rules() {
    let fixture = Fixture::new("invalid");
    let runner = &fixture.runner;
    for name in ["../outside", "default-layout.json", "fork-settings.json"] {
        assert!(runner.get(name).is_err());
        assert_eq!(runner.save(name, "{}", None).unwrap().status, 422);
        assert_eq!(runner.reset(name, None).unwrap().status, 422);
    }
    for (name, _, marker) in GIT {
        for boundary in ["BEGIN", "END"] {
            let body = format!("# {boundary} {marker}\n*.meta merge=unityyamlmerge");
            assert_eq!(runner.save(name, &body, None).unwrap().status, 422);
        }
    }
    for body in [
        "",
        "# comment",
        "*.txt merge=other",
        "folder/*.meta merge=unityyamlmerge",
    ] {
        assert_eq!(
            runner
                .save("gitattributes-merge", body, None)
                .unwrap()
                .status,
            422
        );
    }
    assert!(!fixture.root.join("z-unity-setup").exists());
}

#[test]
fn unsafe_override_paths_cannot_hide_the_catalog_or_change_other_files() {
    let fixture = Fixture::new("paths");
    let runner = &fixture.runner;
    let dir = fixture.root.join("z-unity-setup");
    let target = fixture.root.join("gitignore");
    fs::write(&target, "outside").unwrap();
    let check = || {
        assert_eq!(
            runner.list().unwrap()["templates"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        let detail = runner.get("gitignore").unwrap();
        assert_eq!(detail["content"], detail["default"]);
        assert!(detail["warning"].is_string());
        assert_eq!(
            runner.save("gitignore", "unsafe", None).unwrap().status,
            422
        );
        assert_eq!(runner.reset("gitignore", None).unwrap().status, 422);
        assert_eq!(fs::read_to_string(&target).unwrap(), "outside");
    };
    symlink(&fixture.root, &dir).unwrap();
    check();
    fs::remove_file(&dir).unwrap();
    fs::create_dir(&dir).unwrap();
    let file = dir.join("gitignore");
    symlink(&target, &file).unwrap();
    check();
    fs::remove_file(&file).unwrap();
    fs::create_dir(&file).unwrap();
    check();
}
