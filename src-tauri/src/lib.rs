pub mod commands;
pub mod preferences;
pub mod window;

use commands::WINDOW_STATE_FLAGS;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // The window is shown by the front-end once mounted, so never persist visibility.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(WINDOW_STATE_FLAGS)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            commands::get_window_style,
            commands::set_window_style,
            commands::restart_app
        ])
        .setup(|app| {
            let prefs = preferences::load(&preferences::preferences_path(app.handle()));
            let style = prefs.window_style_or_default().effective();
            app.manage(commands::CurrentWindowStyle(style));
            window::create_main_window(app.handle(), style)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
