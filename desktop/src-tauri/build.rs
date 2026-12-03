const COMMANDS: &[&str] = &[
    "kit_run",
    "kit_inventory",
    "kit_sources",
    "kit_source_add",
    "kit_source_relocate",
    "kit_source_remove",
    "tool_status",
    "cli_install",
    "installs",
    "project_add",
    "project_remove",
    "models_state",
    "models_preview",
    "models_save",
    "templates_list",
    "templates_get",
    "templates_save",
    "templates_reset",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
