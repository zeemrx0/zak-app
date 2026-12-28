use crate::{settings::Runner, tools};
use serde_json::{json, Value};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager,
};
use tauri_plugin_dialog::DialogExt;

const TRAY: &str = "profiles";
/// The app menu item on Cmd+Q. The tray handler below receives app menu events too.
pub const CLOSE_ID: &str = "close-to-menu-bar";

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    let enabled = crate::login_item::enabled().unwrap_or(false);
    #[cfg(target_os = "macos")]
    app.manage(LoginMenuItem(
        CheckMenuItem::with_id(
            app,
            "open-at-login",
            "Open at Login",
            true,
            enabled,
            None::<&str>,
        )?,
        std::sync::Mutex::new(enabled),
    ));
    let menu = Menu::new(app)?;
    append_actions(app, &menu)?;
    TrayIconBuilder::with_id(TRAY)
        .menu(&menu)
        .icon(tauri::include_image!("icons/profile-menu.png"))
        .icon_as_template(true)
        .tooltip("zAgentKit profiles")
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "refresh" => refresh(app.clone()),
                #[cfg(target_os = "macos")]
                "open-at-login" => toggle_login_item(app),
                "open" => open(app),
                "quit" => app.exit(0),
                CLOSE_ID => hide(app),
                _ => {
                    if let Some(name) = id.strip_prefix("profile:") {
                        switch(app.clone(), name.to_owned());
                    }
                }
            }
        })
        .build(app)?;
    #[cfg(target_os = "macos")]
    {
        if let Err(error) = crate::login_item::observe(app) {
            app.dialog()
                .message(error)
                .title("Open at Login")
                .show(|_| {});
        }
        refresh_login_item(app);
    }
    refresh_inner(app.clone(), false);
    Ok(())
}

// The Dock icon and the Cmd+Tab entry exist only while the window is shown.
pub fn open(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

fn show_error(app: &AppHandle, error: &str) {
    app.dialog()
        .message(error)
        .title("Agent profiles")
        .show(|_| {});
}

fn validate_state(state: Value) -> Result<Value, String> {
    if state["apiVersion"] != 2 {
        return Err("Update the delegation kit to use profile switching. The installed helper does not support API v2.".into());
    }
    if let Some(error) = state
        .get("error")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        return Err(error.to_owned());
    }
    if !state["config"]["profiles"]
        .as_object()
        .is_some_and(|profiles| !profiles.is_empty())
    {
        return Err("The delegation helper returned no profiles.".into());
    }
    Ok(state)
}

pub fn refresh(app: AppHandle) {
    refresh_inner(app, true);
}

fn refresh_inner(app: AppHandle, report_error: bool) {
    static REFRESH_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    std::thread::spawn(move || {
        // The lock only orders refreshes. Each one reads a fresh state from the helper.
        let _guard = REFRESH_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let result = Runner::discover()
            .and_then(|runner| runner.state())
            .and_then(validate_state)
            .and_then(|state| render(&app, Some(&state)).map_err(|e| e.to_string()));
        if let Err(error) = result {
            if let Err(e) = render(&app, None) {
                eprintln!("Could not display the unavailable profiles menu: {e}");
            }
            if report_error {
                show_error(&app, &error);
            }
        }
    });
}

fn render(app: &AppHandle, state: Option<&Value>) -> tauri::Result<()> {
    let menu = Menu::new(app)?;
    if let Some(state) = state {
        append_profiles(app, &menu, state)?;
    } else {
        menu.append(&MenuItem::new(
            app,
            "Profiles unavailable",
            false,
            None::<&str>,
        )?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    append_actions(app, &menu)?;
    if let Some(tray) = app.tray_by_id(TRAY) {
        tray.set_menu(Some(menu))?;
    }
    Ok(())
}

fn append_profiles(app: &AppHandle, menu: &Menu<tauri::Wry>, state: &Value) -> tauri::Result<()> {
    let active = state["config"]["activeProfile"]
        .as_str()
        .unwrap_or("Default");
    if let Some(override_value) = tools::env_value("Z_AGENTS_PROFILE").filter(|s| !s.is_empty()) {
        let text = format!("Profile override: {}", override_value.to_string_lossy());
        menu.append(&MenuItem::new(app, text, false, None::<&str>)?)?;
    }
    if let Some(error) = state["profileError"].as_str().filter(|s| !s.is_empty()) {
        menu.append(&MenuItem::new(app, error, false, None::<&str>)?)?;
    }
    if let Some(profiles) = state["config"]["profiles"].as_object() {
        for name in profiles.keys() {
            if name == active {
                menu.append(&CheckMenuItem::new(app, name, false, true, None::<&str>)?)?;
            } else {
                menu.append(&MenuItem::with_id(
                    app,
                    format!("profile:{name}"),
                    format!("Switch to {name}"),
                    true,
                    None::<&str>,
                )?)?;
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
struct LoginMenuItem(CheckMenuItem<tauri::Wry>, std::sync::Mutex<bool>);

#[cfg(target_os = "macos")]
pub(crate) fn refresh_login_item(app: &AppHandle) {
    let item = app.state::<LoginMenuItem>();
    if let Ok(enabled) = crate::login_item::enabled() {
        *item.1.lock().unwrap_or_else(|e| e.into_inner()) = enabled;
        if let Err(error) = item.0.set_checked(enabled) {
            eprintln!("Could not update Open at Login: {error}");
        }
    }
}

#[cfg(target_os = "macos")]
fn toggle_login_item(app: &AppHandle) {
    let item = app.state::<LoginMenuItem>();
    let result = crate::login_item::toggle();
    let actual = crate::login_item::enabled();
    let mut last = item.1.lock().unwrap_or_else(|e| e.into_inner());
    if let Ok(enabled) = &actual {
        *last = *enabled;
    }
    let update = item.0.set_checked(*last).map_err(|e| e.to_string());
    let result = result
        .and_then(|desired| {
            actual.and_then(|actual| {
                if desired == actual {
                    Ok(())
                } else {
                    Err("macOS did not apply the login item change.".into())
                }
            })
        })
        .and(update);
    drop(last);
    if let Err(error) = result {
        app.dialog()
            .message(error)
            .title("Open at Login")
            .show(|_| {});
    }
}

fn append_actions(app: &AppHandle, menu: &Menu<tauri::Wry>) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    menu.append(&app.state::<LoginMenuItem>().0)?;
    for (id, label) in [
        ("refresh", "Refresh Profiles"),
        ("open", "Open zAgentKit"),
        ("quit", "Quit zAgentKit"),
    ] {
        menu.append(&MenuItem::with_id(app, id, label, true, None::<&str>)?)?;
    }
    Ok(())
}

fn switch_request(state: &Value, name: &str) -> Result<Value, String> {
    if !state["config"]["profiles"]
        .as_object()
        .is_some_and(|profiles| profiles.contains_key(name))
    {
        return Err("That profile no longer exists. Refresh profiles and try again.".into());
    }
    Ok(
        json!({"apiVersion":2,"baseHash":state["hash"],"ops":[{"op":"setActiveProfile","profile":name}]}),
    )
}

fn switch(app: AppHandle, name: String) {
    std::thread::spawn(move || {
        let result = (|| -> Result<(), String> {
            let runner = Runner::discover()?;
            let state = validate_state(runner.state()?)?;
            let reply = runner.save(&switch_request(&state, &name)?)?;
            if reply.status != 200 {
                return Err(format!(
                    "Could not switch profile ({}): {}",
                    reply.status, reply.body
                ));
            }
            app.emit("agent-profile-changed", ())
                .map_err(|e| e.to_string())?;
            Ok(())
        })();
        if let Err(ref error) = result {
            show_error(&app, error);
        }
        refresh_inner(app, result.is_ok());
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unavailable_profiles_reject_old_helpers_and_invalid_state() {
        assert!(validate_state(json!({"apiVersion":1}))
            .unwrap_err()
            .contains("API v2"));
        assert_eq!(
            validate_state(json!({"apiVersion":2, "error":"Invalid config"})).unwrap_err(),
            "Invalid config"
        );
        assert!(validate_state(json!({"apiVersion":2, "config":null})).is_err());
    }

    #[test]
    fn normalized_v1_config_and_override_errors_still_show_saved_profiles() {
        let state = json!({"apiVersion":2, "storedVersion":1, "profileError":"Unknown override",
            "config":{"activeProfile":"Default", "profiles":{"Default":{}}}});
        assert_eq!(validate_state(state.clone()).unwrap(), state);
    }

    #[test]
    fn activation_uses_hash_and_rejects_missing_profiles() {
        let state = json!({"hash":"abc", "config":{"profiles":{"Default":{},"Work":{}}}});
        assert_eq!(
            switch_request(&state, "Work").unwrap(),
            json!({"apiVersion":2,"baseHash":"abc","ops":[{"op":"setActiveProfile","profile":"Work"}]})
        );
        assert!(switch_request(&state, "Missing").is_err());
    }
}
