#[cfg(feature = "admin-test")]
pub mod admin_test;
pub mod browser;
pub mod browser_export;
pub mod clipboard;
pub mod commands;
pub mod crypto;
#[cfg(test)]
mod damage;
pub mod dto;
pub mod email;
pub mod files;
pub mod format;
pub mod generator;
pub mod import_export;
pub mod preferences;
pub mod recovery;
pub mod session;
pub mod storage;
pub mod transfer;
pub mod tray;
pub mod vault;
pub mod window;
pub mod wordlist;

#[cfg(all(feature = "admin-test", not(debug_assertions)))]
compile_error!("the admin-test feature is for development builds only");

use clipboard::ClipboardState;
use commands::{SessionState, WINDOW_STATE_FLAGS};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, RunEvent};

/// If the front-end never shows the window (crash, load failure), Rust shows it after this delay.
const SHOW_FALLBACK_DELAY: Duration = Duration::from_secs(3);

/// Folder of the vault. The test mode has its own, in the project: it never sees a real vault.
pub(crate) fn data_dir(app: &tauri::AppHandle) -> tauri::Result<std::path::PathBuf> {
    #[cfg(feature = "admin-test")]
    {
        let _ = app;
        Ok(admin_test::data_dir())
    }
    #[cfg(not(feature = "admin-test"))]
    app.path().app_data_dir()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Must be registered first: a second launch only focuses the existing window.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        tray::show_main_window(app);
    }));
    let app = builder
        // Opener: called from Rust only (`open_entry_url`); no `opener:*` permission is granted.
        .plugin(tauri_plugin_opener::init())
        // File dialogs: opened from Rust only (`import_export`); no `dialog:*` permission.
        .plugin(tauri_plugin_dialog::init())
        // The window is shown by the front-end once mounted, so never persist visibility.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(WINDOW_STATE_FLAGS)
                .build(),
        )
        .on_window_event(commands::on_main_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::get_window_style,
            commands::set_window_style,
            commands::restart_app,
            commands::close_main_window,
            commands::get_preferences,
            commands::update_preferences,
            commands::app_info,
            commands::vault_location,
            commands::open_vault_folder,
            commands::open_source_page,
            commands::vault_status,
            commands::create_vault,
            commands::unlock_vault,
            commands::lock_vault,
            commands::change_master_password,
            commands::has_recovery_key,
            commands::old_backups_remain,
            commands::begin_recovery_key,
            commands::confirm_recovery_key,
            commands::copy_recovery_key,
            commands::recover_vault,
            commands::archive_vault,
            commands::email_status,
            commands::send_verification_email,
            commands::send_reset_email,
            commands::restore_backup,
            commands::open_automatic_backup,
            commands::report_activity,
            commands::list_entries,
            commands::get_entry,
            commands::reveal_password,
            commands::create_entry,
            commands::update_entry,
            commands::duplicate_entry,
            commands::trash_entry,
            commands::restore_entry,
            commands::delete_entry,
            commands::empty_trash,
            commands::generate_password,
            commands::copy_entry_field,
            commands::copy_generated,
            commands::open_entry_url,
            import_export::choose_backup,
            import_export::import_backup,
            import_export::open_backup,
            import_export::choose_csv,
            import_export::import_csv,
            import_export::cancel_import,
            import_export::open_import_folder,
            import_export::export_browsers,
            import_export::open_browser_export,
            import_export::find_browser_export,
            import_export::delete_import_file,
            import_export::export_backup,
            import_export::export_csv,
            browser::commands::browser_status,
            browser::commands::set_browser_fill,
            browser::commands::unlink_browser,
            browser::commands::browser_request,
            browser::commands::answer_browser_request,
            browser::commands::open_extension_folder,
            #[cfg(feature = "admin-test")]
            admin_test::admin_reset,
            #[cfg(feature = "admin-test")]
            admin_test::admin_first_run,
            #[cfg(feature = "admin-test")]
            admin_test::admin_auto_lock,
            #[cfg(feature = "admin-test")]
            admin_test::admin_damage,
            #[cfg(feature = "admin-test")]
            admin_test::admin_errors,
            #[cfg(feature = "admin-test")]
            admin_test::admin_open_credentials,
            #[cfg(feature = "admin-test")]
            admin_test::admin_mailbox,
            #[cfg(feature = "admin-test")]
            admin_test::admin_open_link,
            #[cfg(feature = "admin-test")]
            admin_test::admin_expire_links,
            #[cfg(feature = "admin-test")]
            admin_test::admin_mail_down,
            #[cfg(feature = "admin-test")]
            admin_test::admin_age_outage
        ])
        .setup(|app| {
            let prefs = preferences::load(&preferences::preferences_path(app.handle()));
            let style = prefs.window_style_or_default().effective();
            app.manage(commands::CurrentWindowStyle(style));

            #[cfg(feature = "admin-test")]
            let session = {
                let (session, mail) = admin_test::session(prefs.auto_lock_after());
                app.manage(mail);
                session
            };
            #[cfg(not(feature = "admin-test"))]
            let session = session::Session::new(
                data_dir(app.handle())?,
                prefs.auto_lock_after(),
                crypto::calibrate,
                std::time::Instant::now(),
            );
            let session = Arc::new(Mutex::new(session));
            app.manage(SessionState(Arc::clone(&session)));
            app.manage(import_export::ImportFiles::default());
            let fill = prefs.browser_fill.unwrap_or(false);
            browser::commands::start(app.handle(), Arc::clone(&session), fill)?;
            // The real clipboard is only opened on the first copy.
            let clip = ClipboardState::new();
            clipboard::spawn_clearer(Arc::clone(&clip.0));
            commands::spawn_auto_lock_watcher(app.handle().clone(), session, Arc::clone(&clip.0));
            app.manage(clip);

            // Tray icon only when the red button hides the window (added later if the option changes).
            if prefs.close_behavior == Some(preferences::CloseBehavior::Hide) {
                let _ = tray::ensure(app.handle());
            }

            let window = window::create_main_window(app.handle(), &prefs, style)?;
            // Safety net: `show()` is idempotent, so this is harmless when the front already showed it.
            std::thread::spawn(move || {
                std::thread::sleep(SHOW_FALLBACK_DELAY);
                let _ = window.show();
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            // Wipe the key from memory before the process ends (session guard dropped at once)...
            if let Some(state) = app.try_state::<SessionState>()
                && let Ok(mut session) = commands::acquire(&state.0)
            {
                session.lock();
            }
            // ...then clear our clipboard copy, which would otherwise outlive the process.
            if let Some(clip) = app.try_state::<ClipboardState>() {
                clipboard::clear_on_lock(&clip.0);
            }
        }
    });
}
