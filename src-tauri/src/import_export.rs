//! Import and export commands. The file dialogs open from Rust only (no `dialog:*` permission for
//! the front) and never while the session mutex is held: the auto-lock keeps working behind them.
//! The front receives file names and counts, never a full path nor a secret.

use crate::browser_export::{self, Browser, ReadFile, Watch};
use crate::commands::{Activity, SessionState, acquire, call};
use crate::dto::{CsvPreview, ImportResult, SessionError, VaultStatus};
use crate::files;
use crate::transfer::MAX_FILE_BYTES;
use crate::vault::{SecretText, now_millis};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};
use tauri_plugin_opener::OpenerExt;

/// The wait for a browser export and the last CSV read. Taken before the session mutex.
#[derive(Default)]
pub struct CsvFiles {
    watch: Option<Watch>,
    last: Option<ReadFile>,
}

#[derive(Default, Clone)]
pub struct ImportFiles(Arc<Mutex<CsvFiles>>);

impl ImportFiles {
    fn lock(&self) -> MutexGuard<'_, CsvFiles> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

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
    files: State<'_, ImportFiles>,
) -> Result<Option<ChosenCsv>, SessionError> {
    check_status(&state, &[VaultStatus::Unlocked]).await?;
    let Some((path, bytes)) = pick(&app, &CSV).await? else {
        return Ok(None);
    };
    let file_name = files::name(&path);
    let files = files.inner().clone();
    call(&state.0, Activity::Touch, move |s| {
        let preview = s.stage_csv(&bytes, now_millis())?;
        Ok((
            ReadFile::new(path, &bytes, preview.new_entries == 0),
            preview,
        ))
    })
    .await
    .map(|(file, preview)| {
        *files.lock() = CsvFiles {
            watch: None,
            last: Some(file),
        };
        Some(ChosenCsv { file_name, preview })
    })
}

/// Installed browsers that Cipher knows. Empty: no guided import on this system.
#[tauri::command]
pub async fn export_browsers() -> Result<Vec<Browser>, SessionError> {
    blocking(|| {
        Ok(Browser::ALL
            .into_iter()
            .filter(|browser| browser.find().is_some())
            .collect())
    })
    .await
}

/// Opens a browser, on its passwords or with the address of that page in the clipboard, and starts
/// to wait for the file it will write.
#[tauri::command]
pub async fn open_browser_export(
    app: AppHandle,
    state: State<'_, SessionState>,
    files: State<'_, ImportFiles>,
    browser: Browser,
) -> Result<(), SessionError> {
    check_status(&state, &[VaultStatus::Unlocked]).await?;
    let files = files.inner().clone();
    blocking(move || {
        let program = browser.find().ok_or(SessionError::NotFound)?;
        let folder = downloads(&app)?;
        files.lock().watch = Some(Watch::start(folder, browser, Instant::now()));
        let mut command = std::process::Command::new(program);
        if browser.opens_page() {
            command.arg(browser.page());
        } else {
            // Not a secret: an ordinary copy, that stays.
            arboard::Clipboard::new()
                .and_then(|mut clipboard| clipboard.set_text(browser.page()))
                .map_err(|_| SessionError::ClipboardUnavailable)?;
        }
        command.spawn().map_err(|_| SessionError::OpenFailed)?;
        Ok(())
    })
    .await
}

fn downloads(app: &AppHandle) -> Result<PathBuf, SessionError> {
    // The test mode can wait for its files elsewhere than among those of the person.
    #[cfg(feature = "admin-test")]
    if let Some(folder) = std::env::var_os("CIPHER_TEST_DOWNLOADS") {
        return Ok(folder.into());
    }
    app.path()
        .download_dir()
        .map_err(|_| SessionError::NotFound)
}

/// The file written since `open_browser_export`, read like `choose_csv` does. `None`: not yet.
/// Asked by the interface on its own: it does not postpone the auto-lock.
#[tauri::command]
pub async fn find_browser_export(
    state: State<'_, SessionState>,
    files: State<'_, ImportFiles>,
) -> Result<Option<ChosenCsv>, SessionError> {
    let session = Arc::clone(&state.0);
    let files = files.inner().clone();
    blocking(move || {
        // Held to the end: a cancel comes before the file is read, or forgets it.
        let mut files = files.lock();
        if !acquire(&session)?.is_unlocked() {
            files.watch = None;
            return Err(SessionError::Locked);
        }
        let found = browser_export::look(&mut files.watch, Instant::now(), |bytes, source| {
            acquire(&session)?.stage_csv_from(bytes, now_millis(), Some(source))
        })?;
        Ok(found.map(|(file, preview)| {
            let file_name = files::name(&file.path);
            files.last = Some(file);
            ChosenCsv { file_name, preview }
        }))
    })
    .await
}

#[tauri::command]
pub async fn import_csv(
    state: State<'_, SessionState>,
    files: State<'_, ImportFiles>,
) -> Result<ImportResult, SessionError> {
    let result = call(&state.0, Activity::Touch, |s| s.import_csv()).await?;
    if let Some(file) = &mut files.lock().last {
        file.spent = true;
    }
    Ok(result)
}

/// Deletes the CSV file whose passwords were just imported.
#[tauri::command]
pub async fn delete_import_file(
    state: State<'_, SessionState>,
    files: State<'_, ImportFiles>,
) -> Result<(), SessionError> {
    check_status(&state, &[VaultStatus::Unlocked]).await?;
    let files = files.inner().clone();
    blocking(move || {
        let mut files = files.lock();
        files
            .last
            .as_ref()
            .ok_or(SessionError::DeleteFailed)?
            .delete()?;
        files.last = None;
        Ok(())
    })
    .await
}

/// Forgets the chosen file, and stops waiting for one.
#[tauri::command]
pub async fn cancel_import(
    state: State<'_, SessionState>,
    files: State<'_, ImportFiles>,
) -> Result<(), SessionError> {
    let files = files.inner().clone();
    blocking(move || {
        files.lock().watch = None;
        Ok(())
    })
    .await?;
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
    files: State<'_, ImportFiles>,
) -> Result<(), SessionError> {
    let folder = files
        .lock()
        .last
        .as_ref()
        .and_then(|file| file.path.parent())
        .ok_or(SessionError::NotFound)?
        .to_path_buf();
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
