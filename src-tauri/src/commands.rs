//! Tauri commands exposed to the front-end.

use crate::preferences::{self, Preferences, WindowStyle};
use tauri::{AppHandle, State};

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
    app.restart();
}
