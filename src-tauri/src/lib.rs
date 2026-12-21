pub mod commands;
pub mod crypto;
pub mod dto;
pub mod format;
pub mod preferences;
pub mod session;
pub mod storage;
pub mod vault;
pub mod window;

use commands::WINDOW_STATE_FLAGS;
use std::time::Duration;
use tauri::Manager;

/// If the front-end never shows the window (crash, load failure), Rust shows it after this delay.
const SHOW_FALLBACK_DELAY: Duration = Duration::from_secs(3);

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
            let window = window::create_main_window(app.handle(), style)?;
            // Safety net: `show()` is idempotent, so this is harmless when the front already showed it.
            std::thread::spawn(move || {
                std::thread::sleep(SHOW_FALLBACK_DELAY);
                let _ = window.show();
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
