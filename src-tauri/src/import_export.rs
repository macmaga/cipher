//! Import and export commands. The file dialogs open from Rust only (no `dialog:*` permission for
//! the front) and never while the session mutex is held: the auto-lock keeps working behind them.
//! The front receives file names and counts, never a full path nor a secret.

use crate::commands::{Activity, SessionState, call};
use crate::dto::{CsvPreview, ImportResult, SessionError, VaultStatus};
use crate::files;
use crate::transfer::MAX_FILE_BYTES;
use crate::vault::{SecretText, now_millis};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::Instant;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};
use tauri_plugin_opener::OpenerExt;

/// Folder of the last CSV read, for `open_import_folder`.
#[derive(Default)]
pub struct ImportFolder(Mutex<Option<PathBuf>>);

struct FileKind {
    label: &'static str,
    extension: &'static str,
    /// Name proposed for an export.
    export_name: &'static str,
}

const BACKUP: FileKind = FileKind {
    label: "Sauvegarde Cipher",
    extension: "cipher",
    export_name: "Cipher-sauvegarde.cipher",
};
const CSV: FileKind = FileKind {
    label: "Fichier CSV",
    extension: "csv",
    export_name: "Cipher-export-en-clair.csv",
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChosenCsv {
    file_name: String,
    #[serde(flatten)]
    preview: CsvPreview,
}

/// Work on the disk, off the main thread and off the async workers.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, SessionError> + Send + 'static,
) -> Result<T, SessionError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| SessionError::ReadFailed)?
}

fn dialog(app: &AppHandle, kind: &FileKind) -> FileDialogBuilder<tauri::Wry> {
    let dialog = app
        .dialog()
        .file()
        .add_filter(kind.label, &[kind.extension]);
    match app.get_webview_window("main") {
        Some(window) => dialog.set_parent(&window),
        None => dialog,
    }
}

/// Asks for a file and reads it. `None`: the user cancelled.
async fn pick(
    app: &AppHandle,
    kind: &'static FileKind,
) -> Result<Option<(PathBuf, zeroize::Zeroizing<Vec<u8>>)>, SessionError> {
    let app = app.clone();
    blocking(move || {
        let Some(chosen) = dialog(&app, kind).blocking_pick_file() else {
            return Ok(None);
        };
        let path = chosen.into_path().map_err(|_| SessionError::InvalidFile)?;
        let bytes = files::read(&path, MAX_FILE_BYTES)?;
        Ok(Some((path, bytes)))
    })
    .await
}

/// Asks where to write. `None`: the user cancelled.
async fn pick_destination(
    app: &AppHandle,
    kind: &'static FileKind,
) -> Result<Option<PathBuf>, SessionError> {
    let app = app.clone();
    blocking(move || {
        let chosen = dialog(&app, kind)
            .set_file_name(kind.export_name)
            .blocking_save_file();
        let Some(chosen) = chosen else {
            return Ok(None);
        };
        let chosen = chosen.into_path().map_err(|_| SessionError::ExportFailed)?;
        let vault_dir = crate::data_dir(&app).map_err(|_| SessionError::ExportFailed)?;
        files::destination(&chosen, kind.extension, &vault_dir).map(Some)
    })
    .await
}

async fn write(
    path: PathBuf,
    bytes: zeroize::Zeroizing<Vec<u8>>,
) -> Result<Option<String>, SessionError> {
    blocking(move || {
        files::write(&path, &bytes)?;
        Ok(Some(files::name(&path)))
    })
    .await
}

/// Refuses before a dialog opens rather than after.
async fn check_status(
    state: &State<'_, SessionState>,
    allowed: &'static [VaultStatus],
) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        if allowed.contains(&s.status()) {
            Ok(())
        } else {
            Err(SessionError::Locked)
        }
    })
    .await
}

/// Chooses an encrypted backup, for `import_backup` or `open_backup`. Returns its name.
#[tauri::command]
pub async fn choose_backup(
    app: AppHandle,
    state: State<'_, SessionState>,
) -> Result<Option<String>, SessionError> {
    check_status(&state, &[VaultStatus::Unlocked, VaultStatus::NoVault]).await?;
    let Some((path, bytes)) = pick(&app, &BACKUP).await? else {
        return Ok(None);
    };
    call(&state.0, Activity::Touch, move |s| s.stage_backup(bytes)).await?;
    Ok(Some(files::name(&path)))
}

#[tauri::command]
pub async fn import_backup(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<ImportResult, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.import_backup(&password, Instant::now())
    })
    .await
}

/// First launch only: the chosen backup becomes the vault.
#[tauri::command]
pub async fn open_backup(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.open_backup(&password, Instant::now())
    })
    .await
}

/// Chooses a CSV file and says what `import_csv` would add.
#[tauri::command]
pub async fn choose_csv(
    app: AppHandle,
    state: State<'_, SessionState>,
    folder: State<'_, ImportFolder>,
) -> Result<Option<ChosenCsv>, SessionError> {
    check_status(&state, &[VaultStatus::Unlocked]).await?;
    let Some((path, bytes)) = pick(&app, &CSV).await? else {
        return Ok(None);
    };
    let preview = call(&state.0, Activity::Touch, move |s| {
        s.stage_csv(&bytes, now_millis())
    })
    .await?;
    *folder.0.lock().unwrap_or_else(PoisonError::into_inner) = path.parent().map(Path::to_path_buf);
    Ok(Some(ChosenCsv {
        file_name: files::name(&path),
        preview,
    }))
}

#[tauri::command]
pub async fn import_csv(state: State<'_, SessionState>) -> Result<ImportResult, SessionError> {
    call(&state.0, Activity::Touch, |s| s.import_csv()).await
}

/// Forgets the chosen file.
#[tauri::command]
pub async fn cancel_import(state: State<'_, SessionState>) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, |s| {
        s.cancel_transfer();
        Ok(())
    })
    .await
}

/// Opens the folder of the last CSV read, so that the user can delete the file.
#[tauri::command]
pub async fn open_import_folder(
    app: AppHandle,
    folder: State<'_, ImportFolder>,
) -> Result<(), SessionError> {
    let folder = folder
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
        .ok_or(SessionError::NotFound)?;
    blocking(move || {
        app.opener()
            .open_path(folder.to_string_lossy(), None::<&str>)
            .map_err(|_| SessionError::NotFound)
    })
    .await
}

/// Writes an encrypted copy of the vault. Returns the name of the file.
#[tauri::command]
pub async fn export_backup(
    app: AppHandle,
    state: State<'_, SessionState>,
) -> Result<Option<String>, SessionError> {
    check_status(&state, &[VaultStatus::Unlocked]).await?;
    let Some(path) = pick_destination(&app, &BACKUP).await? else {
        return Ok(None);
    };
    let bytes = call(&state.0, Activity::Touch, |s| s.export_backup()).await?;
    write(path, bytes.into()).await
}

/// Writes every password in a readable file. The front warns and asks twice; the master password
/// is checked here, before the dialog.
#[tauri::command]
pub async fn export_csv(
    app: AppHandle,
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<Option<String>, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.allow_csv_export(&password, Instant::now())
    })
    .await?;
    let path = match pick_destination(&app, &CSV).await {
        Ok(Some(path)) => path,
        // Cancelled or refused: the next export asks for the password again.
        other => {
            call(&state.0, Activity::Touch, |s| {
                s.cancel_transfer();
                Ok(())
            })
            .await?;
            return other.map(|_| None);
        }
    };
    let bytes = call(&state.0, Activity::Touch, |s| s.export_csv()).await?;
    write(path, bytes).await
}
