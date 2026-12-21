//! Tauri commands exposed to the front-end.

use crate::preferences::{self, Preferences, WindowStyle};
use tauri::{AppHandle, State};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

/// Window state persisted by the plugin: everything except visibility (the front-end shows the window)
/// and decorations (`create_main_window` owns them).
pub const WINDOW_STATE_FLAGS: StateFlags = StateFlags::all()
    .difference(StateFlags::VISIBLE)
    .difference(StateFlags::DECORATIONS);

/// The effective style the main window was created with.
pub struct CurrentWindowStyle(pub WindowStyle);

#[tauri::command]
pub fn get_window_style(current: State<'_, CurrentWindowStyle>) -> WindowStyle {
    current.0
}

/// Persists the preference. Returns `true` when a restart is needed to apply it.
#[tauri::command]
pub fn set_window_style(
    app: AppHandle,
    current: State<'_, CurrentWindowStyle>,
    style: WindowStyle,
) -> Result<bool, String> {
    let path = preferences::preferences_path(&app);
    let mut prefs: Preferences = preferences::load(&path);
    prefs.window_style = Some(style);
    preferences::save(&path, &prefs)
        .map_err(|_| "Impossible d'enregistrer la préférence".to_string())?;
    Ok(style.effective() != current.0)
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    // `restart()` never emits `RunEvent::Exit`, when the plugin normally saves the state.
    let _ = app.save_window_state(WINDOW_STATE_FLAGS);
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_state_flags_leave_visibility_and_decorations_to_the_app() {
        assert!(!WINDOW_STATE_FLAGS.contains(StateFlags::VISIBLE));
        assert!(!WINDOW_STATE_FLAGS.contains(StateFlags::DECORATIONS));
        assert!(WINDOW_STATE_FLAGS.contains(StateFlags::SIZE));
    }
}
