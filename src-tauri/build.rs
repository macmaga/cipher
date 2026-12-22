use tauri_build::{AppManifest, Attributes};

/// Every app command: each gets an `allow-<kebab-name>` permission, granted in
/// `capabilities/default.json`. A command missing here is refused at runtime.
const COMMANDS: &[&str] = &[
    "get_window_style",
    "set_window_style",
    "restart_app",
    "close_main_window",
    "get_preferences",
    "update_preferences",
    "app_info",
    "vault_location",
    "open_vault_folder",
    "open_source_page",
    "vault_status",
    "create_vault",
    "unlock_vault",
    "lock_vault",
    "change_master_password",
    "has_recovery_key",
    "begin_recovery_key",
    "confirm_recovery_key",
    "copy_recovery_key",
    "recover_vault",
    "archive_vault",
    "restore_backup",
    "report_activity",
    "list_entries",
    "get_entry",
    "reveal_password",
    "create_entry",
    "update_entry",
    "duplicate_entry",
    "trash_entry",
    "restore_entry",
    "delete_entry",
    "empty_trash",
    "generate_password",
    "copy_entry_field",
    "copy_generated",
    "open_entry_url",
];

fn main() {
    if let Err(error) = tauri_build::try_build(
        Attributes::new().app_manifest(AppManifest::new().commands(COMMANDS)),
    ) {
        panic!("tauri build failed: {error:#}");
    }
}
