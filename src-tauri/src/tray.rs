//! Notification-area icon, used when the red button hides the window (`close_behavior = hide`).
//!
//! Created at startup only when that option is active, added or removed when it changes, and
//! ensured again before each hide. Every function here runs on the main thread.

use crate::commands;
use crate::preferences::CloseBehavior;
use tauri::menu::{IsMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

/// Id of the single tray icon.
pub const TRAY_ID: &str = "cipher-tray";

/// What a tray menu item does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayAction {
    Show,
    Lock,
    Quit,
}

/// Menu items: id, French label (UI text) and action.
pub const MENU_ITEMS: [(&str, &str, TrayAction); 3] = [
    ("show", "Afficher Cipher", TrayAction::Show),
    ("lock", "Verrouiller", TrayAction::Lock),
    ("quit", "Quitter", TrayAction::Quit),
];

/// The action of a menu item id; unknown ids do nothing.
pub fn menu_action(id: &str) -> Option<TrayAction> {
    MENU_ITEMS
        .iter()
        .find(|(item_id, _, _)| *item_id == id)
        .map(|(_, _, action)| *action)
}

/// Creates the tray icon if it does not exist yet (idempotent).
pub fn ensure(app: &AppHandle) -> tauri::Result<()> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }
    // Reuses the app icon (bundled by `generate_context!`). Without it the icon would be
    // invisible: fail, so the red button keeps the window shown instead of hiding it.
    let icon = app.default_window_icon().cloned().ok_or_else(|| {
        tauri::Error::InvalidIcon(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "no default window icon",
        ))
    })?;
    let mut items = Vec::with_capacity(MENU_ITEMS.len());
    for (id, label, _) in MENU_ITEMS {
        items.push(MenuItem::with_id(app, id, label, true, None::<&str>)?);
    }
    let refs: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
    let menu = Menu::with_items(app, &refs)?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Cipher")
        .menu(&menu)
        // Left click shows the window; the menu opens on right click.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if let Some(action) = menu_action(event.id().as_ref()) {
                run(app, action);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                run(tray.app_handle(), TrayAction::Show);
            }
        })
        .build(app)?;
    Ok(())
}

/// Adds or removes the icon to match the preference.
pub fn sync(app: &AppHandle, behavior: CloseBehavior) {
    match behavior {
        CloseBehavior::Hide => {
            let _ = ensure(app);
        }
        CloseBehavior::Quit => {
            let _ = app.remove_tray_by_id(TRAY_ID);
        }
    }
}

/// Shows, restores and focuses the main window (the front replays its open animation on focus).
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn run(app: &AppHandle, action: TrayAction) {
    match action {
        TrayAction::Show => show_main_window(app),
        // The session mutex may be held for seconds (Argon2): never wait on it here.
        TrayAction::Lock => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { commands::lock_app(&app).await });
        }
        // Same path as the red button in quit mode: lock and clear, then exit.
        TrayAction::Quit => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                commands::lock_app(&app).await;
                app.exit(0);
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_menu_ids_map_to_actions() {
        assert_eq!(menu_action("show"), Some(TrayAction::Show));
        assert_eq!(menu_action("lock"), Some(TrayAction::Lock));
        assert_eq!(menu_action("quit"), Some(TrayAction::Quit));
        assert_eq!(menu_action("other"), None);
        let labels: Vec<_> = MENU_ITEMS.iter().map(|(_, label, _)| *label).collect();
        assert_eq!(labels, ["Afficher Cipher", "Verrouiller", "Quitter"]);
    }
}
