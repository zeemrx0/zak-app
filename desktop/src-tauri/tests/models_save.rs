use serde_json::json;
use std::{fs, path::{Path, PathBuf}};
use zak_desktop_lib::{settings::Runner, tools};

fn helper(config: &Path) -> Option<(PathBuf, PathBuf)> {
    let Some(node) = tools::find_node() else { eprintln!("skipped: node is not available"); return None; };
    let sibling = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../z-agent-kit/kits/delegation/agents/skills/z-delegation/scripts/z-delegate.cjs");
    let candidates = [std::env::var_os("ZAK_DELEGATE_HELPER").map(PathBuf::from), Some(sibling), tools::find_z_delegate()];
    for script in candidates.into_iter().flatten().filter(|p| p.is_file()) {
        let runner = Runner::new(node.clone(), script.clone(), vec![("Z_AGENTS_CONFIG".into(), config.to_string_lossy().into_owned()), ("Z_AGENTS_PROFILE".into(), "".into())]);
        if runner.state().ok().is_some_and(|state| state["apiVersion"] == 2) { return Some((node, script)); }
    }
    eprintln!("skipped: no v2-capable z-delegate helper found");
    None
}

#[test]
fn v2_migrates_and_rejects_stale_save() {
    let dir = std::env::temp_dir().join(format!("zak-desktop-v2-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let config = dir.join("agents.json");
    fs::write(&config, json!({"configVersion":1,"models":{"aliases":{}}}).to_string()).unwrap();
    let Some((node, script)) = helper(&config) else { fs::remove_dir_all(dir).unwrap(); return; };
    let runner = Runner::new(node, script, vec![("Z_AGENTS_CONFIG".into(), config.to_string_lossy().into_owned()), ("Z_AGENTS_PROFILE".into(), "".into())]);
    let state = runner.state().unwrap();
    assert_eq!(state["apiVersion"], 2);
    assert_eq!(state["storedVersion"], 1);
    let hash = state["hash"].clone();
    let ops = json!([{ "op":"duplicateProfile", "from":"Default", "name":"Copy" }, { "op":"setActiveProfile", "profile":"Copy" }]);
    let preview = runner.preview(&json!({"apiVersion":2,"baseHash":hash,"profile":"Copy","ops":ops})).unwrap();
    assert_eq!(preview.status, 200, "{:?}", preview.body);
    let request = json!({"apiVersion":2,"baseHash":hash,"ops":ops});
    let saved = runner.save(&request).unwrap();
    assert_eq!(saved.status, 200, "{:?}", saved.body);
    assert!(saved.body["backupPath"].as_str().is_some());
    assert_eq!(runner.state().unwrap()["config"]["activeProfile"], "Copy");
    assert_eq!(runner.save(&request).unwrap().status, 409);
    let fresh = runner.state().unwrap()["hash"].clone();
    let bad = json!({"apiVersion":2,"baseHash":fresh,"ops":[{"op":"duplicateProfile","from":"Default","name":"Copy"}]});
    let rejected = runner.save(&bad).unwrap();
    assert_eq!(rejected.status, 422, "{:?}", rejected.body);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn groups_and_profile_replacement_persist() {
    let dir = std::env::temp_dir().join(format!("zak-desktop-groups-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let config = dir.join("agents.json");
    fs::write(&config, json!({"configVersion":2,"activeProfile":"Default","profiles":{"Default":{"aliases":{"test-agent":{"model":[{"id":"openai-codex/gpt-5","thinking":"high"}]}}},"Copy":{"aliases":{"test-agent":{"model":[{"id":"openai-codex/gpt-5","thinking":"high"}]}}}}}).to_string()).unwrap();
    let Some((node, script)) = helper(&config) else { fs::remove_dir_all(dir).unwrap(); return; };
    let runner = Runner::new(node, script, vec![("Z_AGENTS_CONFIG".into(), config.to_string_lossy().into_owned()), ("Z_AGENTS_PROFILE".into(), "".into())]);
    let state = runner.state().unwrap();
    let ops = json!([{ "op":"moveAgent", "agent":"test-agent", "groupId":"agent-kit" }, { "op":"renameGroup", "id":"agent-kit", "name":"Renamed" }, { "op":"replaceModel", "profile":"Copy", "from":"openai-codex/gpt-5", "to":"openai-codex/gpt-6", "thinking":"high" }]);
    let saved = runner.save(&json!({"apiVersion":2,"baseHash":state["hash"],"ops":ops})).unwrap();
    assert_eq!(saved.status, 200, "{:?}", saved.body);
    let result = runner.state().unwrap();
    assert_eq!(result["config"]["groups"]["membership"]["test-agent"], "agent-kit");
    assert!(result["config"]["groups"]["items"].as_array().unwrap().iter().any(|g| g["id"] == "agent-kit" && g["name"] == "Renamed"));
    assert_eq!(result["config"]["profiles"]["Default"]["aliases"]["test-agent"]["model"][0]["id"], "openai-codex/gpt-5");
    assert_eq!(result["config"]["profiles"]["Copy"]["aliases"]["test-agent"]["model"][0]["id"], "openai-codex/gpt-6");
    let members: Vec<_> = result["config"]["groups"]["membership"].as_object().unwrap().iter().filter(|(_, id)| *id == "agent-kit").map(|(name, _)| name.clone()).collect();
    let chain = json!({"apiVersion":2,"baseHash":result["hash"],"ops":[{"op":"setGroupChain","profile":"Default","groupId":"agent-kit","agents":members,"model":[{"id":"openai-codex/gpt-5","thinking":"high"}]}]});
    let saved_chain = runner.save(&chain).unwrap();
    assert_eq!(saved_chain.status, 200, "{:?}", saved_chain.body);
    assert_eq!(runner.state().unwrap()["config"]["profiles"]["Default"]["aliases"]["test-agent"]["model"][0]["id"], "openai-codex/gpt-5");
    fs::remove_dir_all(dir).unwrap();
}
