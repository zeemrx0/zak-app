//! zAgentKit: a thin Tauri shell over the `zak` CLI and the installed `z-delegate settings` commands.

pub mod cli_install;
pub mod installs;
pub mod kit;
#[cfg(target_os = "macos")]
mod login_item;
mod profile_menu;
pub mod settings;
pub mod templates;
pub mod tools;

use serde_json::Value;
use settings::Runner;
use std::path::PathBuf;
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItem};
use tauri::{AppHandle, Manager};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("task failed: {e}"))?
}

#[tauri::command]
async fn tool_status() -> Result<tools::ToolStatus, String> {
    blocking(|| Ok(tools::status())).await
}

/// Installs the zak CLI with the official `install.sh` of the latest stable or beta release.
#[tauri::command]
async fn cli_install(channel: cli_install::Channel) -> Result<cli_install::InstallResult, String> {
    blocking(move || cli_install::install(channel)).await
}

#[tauri::command]
async fn kit_run(request: kit::KitRequest) -> Result<kit::RunResult, String> {
    blocking(move || kit::run(&request)).await
}

/// Per-source kits, items, digest and per-host selection for one scope, from `zak kit inventory`.
#[tauri::command]
async fn kit_inventory(scope: kit::Scope) -> Result<Value, String> {
    blocking(move || kit::inventory(&scope)).await
}

/// Registered kit sources from `zak kit source list --json`.
#[tauri::command]
async fn kit_sources() -> Result<Value, String> {
    blocking(kit::sources_list).await
}

#[tauri::command]
async fn kit_source_add(path: String) -> Result<String, String> {
    blocking(move || kit::source_add(&path)).await
}

#[tauri::command]
async fn kit_source_relocate(name: String, path: String) -> Result<String, String> {
    blocking(move || kit::source_relocate(&name, &path)).await
}

#[tauri::command]
async fn kit_source_remove(name: String) -> Result<String, String> {
    blocking(move || kit::source_remove(&name)).await
}

/// `<app_data_dir>/projects.json`, creating the directory.
fn projects_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("cannot resolve the app data dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    Ok(dir.join("projects.json"))
}

#[tauri::command]
async fn installs(app: AppHandle) -> Result<installs::Installs, String> {
    let file = projects_file(&app);
    blocking(move || {
        let home = tools::home_dir().ok_or("cannot resolve the home directory")?;
        Ok(installs::collect_with_store(&home, file.as_deref().map_err(Clone::clone)))
    })
    .await
}

#[tauri::command]
async fn project_add(app: AppHandle, path: String) -> Result<installs::Added, String> {
    let file = projects_file(&app)?;
    blocking(move || installs::add_project(&file, &path)).await
}

#[tauri::command]
async fn project_remove(app: AppHandle, path: String) -> Result<Vec<String>, String> {
    let file = projects_file(&app)?;
    blocking(move || installs::remove_project(&file, &path)).await
}

/// `z-delegate settings state` output as is.
#[tauri::command]
async fn models_state() -> Result<Value, String> {
    blocking(|| Runner::discover()?.state()).await
}

#[tauri::command]
async fn models_preview(request: Value) -> Result<settings::ApiReply, String> {
    blocking(move || Runner::discover()?.preview(&request)).await
}

/// Passes 200, 409, 422 and any other status through as `{ status, body }`.
#[tauri::command]
async fn models_save(app: AppHandle, request: Value) -> Result<settings::ApiReply, String> {
    let reply = blocking(move || Runner::discover()?.save(&request)).await?;
    if reply.status == 200 {
        profile_menu::refresh(app);
    }
    Ok(reply)
}

/// `templates list` output as is: `{dir, templates}`.
#[tauri::command]
async fn templates_list(app: AppHandle) -> Result<Value, String> {
    blocking(move || templates::Runner::discover(&app)?.list()).await
}

#[tauri::command]
async fn templates_get(app: AppHandle, name: String) -> Result<Value, String> {
    blocking(move || templates::Runner::discover(&app)?.get(&name)).await
}

/// Passes 200, 409 and 422 through as `{ status, body }`.
#[tauri::command]
async fn templates_save(app: AppHandle, name: String, content: String, base_hash: Option<String>) -> Result<settings::ApiReply, String> {
    blocking(move || templates::Runner::discover(&app)?.save(&name, &content, base_hash.as_deref())).await
}

#[tauri::command]
async fn templates_reset(app: AppHandle, name: String, base_hash: Option<String>) -> Result<settings::ApiReply, String> {
    blocking(move || templates::Runner::discover(&app)?.reset(&name, base_hash.as_deref())).await
}

/// The default menu, except that Cmd+Q closes to the menu bar: the predefined Quit ends the process.
#[cfg(target_os = "macos")]
fn app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    // The app submenu is first. A Tauri upgrade that changes this fails loudly at launch.
    let items = menu.items()?;
    let submenu = items.first().and_then(|item| item.as_submenu()).expect("the default menu has an app submenu");
    let quit_at = submenu
        .items()?
        .iter()
        .position(|item| {
            item.as_predefined_menuitem().and_then(|p| p.text().ok()).is_some_and(|text| text.starts_with("Quit"))
        })
        .expect("the default app submenu has a Quit item");
    submenu.remove_at(quit_at)?;
    let close = MenuItem::with_id(app, profile_menu::CLOSE_ID, "Close to Menu Bar", true, Some("Cmd+Q"))?;
    submenu.insert(&close, quit_at)?;
    Ok(menu)
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_menu).activate_ignoring_other_apps(false);
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            let show_window = !login_item::launched_at_login();
            #[cfg(not(target_os = "macos"))]
            let show_window = true;
            profile_menu::setup(app.handle())?;
            if show_window {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Regular);
                if let Some(window) = app.get_webview_window("main") {
                    window.show()?;
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                profile_menu::hide(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            kit_run,
            kit_inventory,
            kit_sources,
            kit_source_add,
            kit_source_relocate,
            kit_source_remove,
            tool_status,
            cli_install,
            installs,
            project_add,
            project_remove,
            models_state,
            models_preview,
            models_save,
            templates_list,
            templates_get,
            templates_save,
            templates_reset
        ])
        .build(tauri::generate_context!())
        .expect("error while building the zAgentKit app");
    #[cfg(target_os = "macos")]
    let app = {
        let mut app = app;
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        app
    };
    app.run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                profile_menu::open(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
