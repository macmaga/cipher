//! Tauri commands exposed to the front-end: window style (phase 2) and vault session (phase 4).
//!
//! Every command must also be listed in `build.rs` and allowed in `capabilities/default.json`.
//!
//! Rule: a command that touches `SessionState` must never run on the main thread. Sync commands
//! run there, and the session mutex can be held for seconds by Argon2 (create, unlock, change of
//! master password): waiting on it would freeze the window. Session commands are therefore
//! `async` and run their work through [`call`] (`spawn_blocking`). Only the `RunEvent::Exit` hook
//! locks the mutex from the main thread, once, as the process ends.
//!
//! Clipboard (phase 6): its mutex is separate. Lock order is session first, then clipboard. Only
//! `copy_entry_field` and `copy_recovery_key` hold both: they keep the session mutex during the clipboard write on
//! purpose, so the copy is atomic with respect to a lock (a lock cannot slip between reading the
//! secret and writing it); the hold is bounded by arboard's own open retries. Lock points release
//! the session mutex, emit `vault-locked`, then take the clipboard one; nothing ever takes the
//! session mutex while holding the clipboard one.

use crate::clipboard::{self, ClipboardBackend, ClipboardGuard, ClipboardState};
use crate::dto::{
    AppInfoDto, CopyField, CopyResult, EntryDetail, EntryInput, EntrySummary, GeneratedDto,
    PreferencesDto, SessionError, VaultStatus,
};
use crate::email::EmailStatus;
use crate::generator::{self, GeneratorOptions};
use crate::preferences::{self, CloseBehavior, Preferences, PreferencesPatch, WindowStyle};
use crate::session::{self, Session};
use crate::vault::{SecretText, now_millis};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};
use uuid::Uuid;
use zeroize::Zeroize;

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
pub async fn set_window_style(
    app: AppHandle,
    current: State<'_, CurrentWindowStyle>,
    style: WindowStyle,
) -> Result<bool, String> {
    let path = preferences::preferences_path(&app);
    // File I/O off the main thread, under the preferences lock.
    tauri::async_runtime::spawn_blocking(move || preferences::set_window_style_file(&path, style))
        .await
        .map_err(|_| "Impossible d'enregistrer la préférence".to_string())?
        .map_err(|_| "Impossible d'enregistrer la préférence".to_string())?;
    Ok(style.effective() != current.0)
}

/// Repository page opened by `open_source_page` (fixed in Rust, never given by the front).
pub const SOURCE_PAGE_URL: &str = "https://github.com/macmaga/cipher";

#[tauri::command]
pub async fn get_preferences(app: AppHandle) -> PreferencesDto {
    let path = preferences::preferences_path(&app);
    tauri::async_runtime::spawn_blocking(move || preferences::load(&path).to_dto())
        .await
        .unwrap_or_else(|_| Preferences::default().to_dto())
}

/// Validates and persists a partial update, then applies the auto-lock delay to the live
/// session. Window style is changed through `set_window_style` (restart to apply).
#[tauri::command]
pub async fn update_preferences(
    app: AppHandle,
    state: State<'_, SessionState>,
    patch: PreferencesPatch,
) -> Result<PreferencesDto, SessionError> {
    let path = preferences::preferences_path(&app);
    let saved =
        tauri::async_runtime::spawn_blocking(move || preferences::update_file(&path, &patch))
            .await
            .map_err(|_| SessionError::SaveFailed)??;
    // The value is already persisted: a failure to reach the live session must not make the
    // front revert it, so it is ignored (the delay applies at the next launch anyway).
    let auto_lock = saved.auto_lock_after();
    let _ = call(&state.0, Activity::Touch, move |s| {
        s.set_auto_lock_after(auto_lock);
        Ok(())
    })
    .await;
    // The tray icon exists only while the red button hides the window.
    let behavior = saved.close_behavior.unwrap_or_default();
    let handle = app.clone();
    let dto = saved.to_dto();
    let _ = app.run_on_main_thread(move || {
        crate::tray::sync(&handle, behavior);
        with_window_appearance(&handle, &saved, crate::window::apply_appearance);
    });
    Ok(dto)
}

/// Applies `apply` (see `window.rs`) to the native window (main thread).
fn with_window_appearance(
    app: &AppHandle,
    prefs: &Preferences,
    apply: fn(&tauri::WebviewWindow, &Preferences, WindowStyle),
) {
    if let (Some(window), Some(style)) = (
        app.get_webview_window("main"),
        app.try_state::<CurrentWindowStyle>(),
    ) {
        apply(&window, prefs, style.0);
    }
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfoDto {
    let info = app.package_info();
    AppInfoDto {
        name: info.name.clone(),
        version: info.version.to_string(),
    }
}

/// Where the vault lives (the app data directory), shown in the settings.
#[tauri::command]
pub fn vault_location(app: AppHandle) -> Result<String, SessionError> {
    let dir = crate::data_dir(&app).map_err(|_| SessionError::ReadFailed)?;
    Ok(dir.display().to_string())
}

/// Opens the data folder in the file manager (path fixed in Rust, no `opener:*` for the front).
#[tauri::command]
pub async fn open_vault_folder(app: AppHandle) -> Result<(), SessionError> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = crate::data_dir(&app).map_err(|_| SessionError::ReadFailed)?;
        std::fs::create_dir_all(&dir).map_err(|_| SessionError::ReadFailed)?;
        app.opener()
            .open_path(dir.to_string_lossy(), None::<&str>)
            .map_err(|_| SessionError::OpenFailed)
    })
    .await
    .map_err(|_| SessionError::ReadFailed)?
}

/// Opens the project page in the default browser (URL fixed in Rust).
#[tauri::command]
pub async fn open_source_page(app: AppHandle) -> Result<(), SessionError> {
    tauri::async_runtime::spawn_blocking(move || {
        open_source_page_with(|url| app.opener().open_url(url, None::<&str>))
    })
    .await
    .map_err(|_| SessionError::ReadFailed)?
}

/// Hands the fixed project URL to `open`; a failure is generic (`OpenFailed`).
fn open_source_page_with<E>(open: impl FnOnce(&str) -> Result<(), E>) -> Result<(), SessionError> {
    open(SOURCE_PAGE_URL).map_err(|_| SessionError::OpenFailed)
}

/// Async (off the main thread) because it waits on the session mutex.
#[tauri::command]
pub async fn restart_app(app: AppHandle) {
    // `restart()` never emits `RunEvent::Exit`, where the key is normally wiped and our clipboard
    // copy cleared: do both first.
    if let Some(state) = app.try_state::<SessionState>() {
        let _ = call(&state.0, Activity::Passive, |s| {
            s.lock();
            Ok(())
        })
        .await;
    }
    if let Some(clip) = app.try_state::<ClipboardState>() {
        clear_clipboard(&clip.0).await;
    }
    let handle = app.clone();
    // Window operations and process restart belong to the main thread.
    let _ = app.run_on_main_thread(move || {
        // `restart()` never emits `RunEvent::Exit`, when the plugin normally saves the state.
        let _ = handle.save_window_state(WINDOW_STATE_FLAGS);
        handle.restart();
    });
}

// ---------------------------------------------------------------------------
// Vault session
// ---------------------------------------------------------------------------

/// Event emitted when the vault locks (manual lock or auto-lock). Payload: `()`.
pub const VAULT_LOCKED_EVENT: &str = "vault-locked";
/// How often the auto-lock watcher checks inactivity and system sleep.
const WATCH_TICK: Duration = Duration::from_secs(5);

/// The single vault session, shared by the commands, the auto-lock watcher and the exit hook.
pub struct SessionState(pub Arc<Mutex<Session>>);

/// Locks the mutex. A poisoned mutex (a panic while it was held) is recovered: the vault is
/// locked (key wiped), the poison cleared, and `Locked` returned. Never panics.
pub fn acquire(session: &Mutex<Session>) -> Result<MutexGuard<'_, Session>, SessionError> {
    match session.lock() {
        Ok(guard) => Ok(guard),
        Err(poisoned) => {
            poisoned.into_inner().lock();
            session.clear_poison();
            Err(SessionError::Locked)
        }
    }
}

/// Whether a call counts as user activity (resets the auto-lock timer).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Activity {
    /// A real user action (or `report_activity`).
    Touch,
    /// A read the front does on its own (e.g. status polling): must not postpone the auto-lock.
    Passive,
}

/// Runs `work` on the session in the blocking pool (`spawn_blocking`), never on the main thread
/// nor on an async worker, since the mutex may be held for seconds by Argon2. A failed task maps
/// to a generic error.
pub(crate) async fn call<T: Send + 'static>(
    session: &Arc<Mutex<Session>>,
    activity: Activity,
    work: impl FnOnce(&mut Session) -> Result<T, SessionError> + Send + 'static,
) -> Result<T, SessionError> {
    let session = Arc::clone(session);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = acquire(&session)?;
        if activity == Activity::Touch {
            guard.touch(Instant::now());
        }
        work(&mut guard)
    })
    .await
    .map_err(|_| SessionError::Locked)?
}

/// Current status, without touching the auto-lock timer.
async fn status_of(session: &Arc<Mutex<Session>>) -> Result<VaultStatus, SessionError> {
    call(session, Activity::Passive, |s| Ok(s.status())).await
}

/// Locks an open vault after inactivity or a system sleep. True when it was locked.
pub(crate) fn lock_if_due(session: &mut Session, did_sleep: bool, now: Instant) -> bool {
    let due = session.is_unlocked() && (did_sleep || session.should_auto_lock(now));
    if due {
        session.lock();
    }
    due
}

/// After a lock (session mutex released): tells the front first, since the clipboard may be slow
/// (held by another program), then clears our copy.
pub(crate) fn announce_lock<B: ClipboardBackend>(
    app: &AppHandle,
    clipboard: &Mutex<ClipboardGuard<B>>,
) {
    let _ = app.emit(VAULT_LOCKED_EVENT, ());
    clipboard::clear_on_lock(clipboard);
}

/// Background thread: every tick, locks an unlocked vault after inactivity or a system sleep,
/// then clears our clipboard copy (session mutex released first, see the module doc).
pub fn spawn_auto_lock_watcher<B: ClipboardBackend + 'static>(
    app: AppHandle,
    session: Arc<Mutex<Session>>,
    clipboard: Arc<Mutex<ClipboardGuard<B>>>,
) {
    std::thread::spawn(move || {
        let mut previous_wall = SystemTime::now();
        loop {
            std::thread::sleep(WATCH_TICK);
            let now_wall = SystemTime::now();
            let did_sleep = session::slept(previous_wall, now_wall);
            previous_wall = now_wall;
            let locked = match acquire(&session) {
                Ok(mut guard) => lock_if_due(&mut guard, did_sleep, Instant::now()),
                // `acquire` already locked the vault after recovering the poison.
                Err(_) => true,
            };
            if locked {
                announce_lock(&app, &clipboard);
            }
        }
    });
}

// Every session command below is `async` and goes through `call` (see the module doc).

#[tauri::command]
pub async fn vault_status(state: State<'_, SessionState>) -> Result<VaultStatus, SessionError> {
    status_of(&state.0).await
}

#[tauri::command]
pub async fn create_vault(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.create(&password, Instant::now())
    })
    .await
}

#[tauri::command]
pub async fn unlock_vault(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.unlock(&password, Instant::now())
    })
    .await
}

/// Clears our clipboard copy off the calling thread. Ignores every failure.
async fn clear_clipboard<B: ClipboardBackend + 'static>(clip: &Arc<Mutex<ClipboardGuard<B>>>) {
    let clip = Arc::clone(clip);
    let _ = tauri::async_runtime::spawn_blocking(move || clipboard::clear_on_lock(&clip)).await;
}

/// Locks the session, runs `notify` (tells the front), then, session mutex released, clears our
/// clipboard copy: the front hides secrets at once even if the clipboard is slow.
async fn lock_session_and_clipboard<B: ClipboardBackend + 'static>(
    session: &Arc<Mutex<Session>>,
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
    notify: impl FnOnce(),
) {
    let _ = call(session, Activity::Passive, |s| {
        s.lock();
        Ok(())
    })
    .await;
    notify();
    clear_clipboard(clip).await;
}

/// Locks the vault, tells the front, then clears our clipboard copy.
#[tauri::command]
pub async fn lock_vault(
    app: AppHandle,
    state: State<'_, SessionState>,
    clip: State<'_, ClipboardState>,
) -> Result<(), SessionError> {
    lock_session_and_clipboard(&state.0, &clip.0, || {
        let _ = app.emit(VAULT_LOCKED_EVENT, ());
    })
    .await;
    Ok(())
}

/// `next` rather than `new`, a Rust keyword. The front sends `{ current, next }`.
#[tauri::command]
pub async fn change_master_password(
    state: State<'_, SessionState>,
    current: SecretText,
    next: SecretText,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.change_master_password(&current, &next, Instant::now())
    })
    .await
}

/// Unlocked: whether the vault has a recovery key. Locked: whether its file says so.
#[tauri::command]
pub async fn has_recovery_key(state: State<'_, SessionState>) -> Result<bool, SessionError> {
    call(&state.0, Activity::Passive, |s| {
        s.has_recovery_key().or_else(|_| s.recovery_available())
    })
    .await
}

/// Whether a backup may still open with a retired password or key. See `Session::finish_backups`.
#[tauri::command]
pub async fn old_backups_remain(state: State<'_, SessionState>) -> Result<bool, SessionError> {
    call(&state.0, Activity::Passive, |s| Ok(s.old_backups_remain())).await
}

/// Returns the new key, to display once. See `Session::begin_recovery_key`.
#[tauri::command]
pub async fn begin_recovery_key(
    state: State<'_, SessionState>,
    current: Option<SecretText>,
) -> Result<SecretText, SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.begin_recovery_key(current.as_ref(), Instant::now())
    })
    .await
}

#[tauri::command]
pub async fn confirm_recovery_key(
    state: State<'_, SessionState>,
    typed: SecretText,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.confirm_recovery_key(&typed, Instant::now())
    })
    .await
}

#[tauri::command]
pub async fn recover_vault(
    state: State<'_, SessionState>,
    key: SecretText,
    next: SecretText,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.recover(&key, &next, Instant::now())
    })
    .await
}

/// The front asks for a double confirmation first. Files are moved aside, not deleted.
#[tauri::command]
pub async fn archive_vault(state: State<'_, SessionState>) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, |s| {
        s.archive_vault(now_millis())
    })
    .await
}

/// Polled while the user looks for the email: passive, so that it never postpones the auto-lock.
#[tauri::command]
pub async fn email_status(state: State<'_, SessionState>) -> Result<EmailStatus, SessionError> {
    call(&state.0, Activity::Passive, |s| {
        s.email_status(Instant::now())
    })
    .await
}

#[tauri::command]
pub async fn send_verification_email(
    state: State<'_, SessionState>,
    address: String,
    current: Option<SecretText>,
) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, move |s| {
        s.send_verification_email(&address, current.as_ref(), Instant::now())
    })
    .await
}

#[tauri::command]
pub async fn send_reset_email(state: State<'_, SessionState>) -> Result<(), SessionError> {
    call(&state.0, Activity::Passive, |s| {
        s.send_reset_email(Instant::now(), now_millis())
    })
    .await
}

#[tauri::command]
pub async fn restore_backup(state: State<'_, SessionState>) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, |s| s.restore_backup()).await
}

/// For a vault that may be damaged: opens the latest backup that this password opens. Returns when
/// it was saved, `null` when the vault itself opened.
#[tauri::command]
pub async fn open_automatic_backup(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<Option<i64>, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.open_automatic_backup(&password, now_millis(), Instant::now())
    })
    .await
}

/// Called by the front on user input so the auto-lock timer restarts.
#[tauri::command]
pub async fn report_activity(state: State<'_, SessionState>) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, |_| Ok(())).await
}

#[tauri::command]
pub async fn list_entries(
    state: State<'_, SessionState>,
) -> Result<Vec<EntrySummary>, SessionError> {
    call(&state.0, Activity::Touch, |s| s.list_entries()).await
}

#[tauri::command]
pub async fn get_entry(
    state: State<'_, SessionState>,
    id: Uuid,
) -> Result<EntryDetail, SessionError> {
    call(&state.0, Activity::Touch, move |s| s.get_entry(id)).await
}

/// Returns a plain `String`: the IPC serialization copy cannot be zeroized (limit to be documented
/// in `docs/SECURITY.md` in phase 10). Only called on "show" or "copy".
#[tauri::command]
pub async fn reveal_password(
    state: State<'_, SessionState>,
    id: Uuid,
) -> Result<String, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        let secret = s.reveal_password(id)?;
        Ok(secret.expose().to_owned())
    })
    .await
}

#[tauri::command]
pub async fn create_entry(
    state: State<'_, SessionState>,
    input: EntryInput,
) -> Result<EntryDetail, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.create_entry(input, now_millis())
    })
    .await
}

#[tauri::command]
pub async fn update_entry(
    state: State<'_, SessionState>,
    id: Uuid,
    input: EntryInput,
) -> Result<EntryDetail, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.update_entry(id, input, now_millis())
    })
    .await
}

#[tauri::command]
pub async fn duplicate_entry(
    state: State<'_, SessionState>,
    id: Uuid,
) -> Result<EntryDetail, SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.duplicate_entry(id, now_millis())
    })
    .await
}

#[tauri::command]
pub async fn trash_entry(state: State<'_, SessionState>, id: Uuid) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, move |s| {
        s.trash_entry(id, now_millis())
    })
    .await
}

#[tauri::command]
pub async fn restore_entry(state: State<'_, SessionState>, id: Uuid) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, move |s| s.restore_entry(id)).await
}

#[tauri::command]
pub async fn delete_entry(state: State<'_, SessionState>, id: Uuid) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, move |s| s.delete_entry(id)).await
}

/// Returns the number of entries removed.
#[tauri::command]
pub async fn empty_trash(state: State<'_, SessionState>) -> Result<usize, SessionError> {
    call(&state.0, Activity::Touch, |s| s.empty_trash()).await
}

/// Generates a password and counts it as user activity (postpones the auto-lock). Works while
/// locked too: the touch is harmless then.
async fn generate_with_activity(
    session: &Arc<Mutex<Session>>,
    options: GeneratorOptions,
) -> Result<GeneratedDto, SessionError> {
    call(session, Activity::Touch, move |_| {
        let generated = generator::generate(&options)?;
        Ok(GeneratedDto {
            password: generated.password.to_string(),
            entropy_bits: generated.entropy_bits,
        })
    })
    .await
}

/// Generates a password or passphrase. Usable while locked; using it postpones the auto-lock.
#[tauri::command]
pub async fn generate_password(
    state: State<'_, SessionState>,
    options: GeneratorOptions,
) -> Result<GeneratedDto, SessionError> {
    generate_with_activity(&state.0, options).await
}

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------

/// The clearing delay, read from the preferences at each copy (a change applies at once).
/// The file read runs in the blocking pool, never on the async thread.
async fn clipboard_delay(app: &AppHandle) -> Duration {
    let path = preferences::preferences_path(app);
    tauri::async_runtime::spawn_blocking(move || preferences::load(&path).clipboard_clear_after())
        .await
        .unwrap_or_else(|_| preferences::Preferences::default().clipboard_clear_after())
}

fn copy_result(delay: Duration) -> CopyResult {
    CopyResult {
        clear_after_seconds: u32::try_from(delay.as_secs()).unwrap_or(u32::MAX),
    }
}

/// The text of an entry field, read in Rust. A secure note has neither field: `InvalidInput`.
fn entry_field(s: &Session, id: Uuid, field: CopyField) -> Result<SecretText, SessionError> {
    match field {
        CopyField::Password => s.reveal_password(id),
        CopyField::Username => {
            let mut detail = s.get_entry(id)?;
            // `EntryDetail` also carries the notes or note text: wipe them, only the username is used.
            if let Some(notes) = detail.notes.as_mut() {
                notes.zeroize();
            }
            if let Some(text) = detail.text.as_mut() {
                text.zeroize();
            }
            detail
                .summary
                .username
                .map(SecretText::new)
                .ok_or(SessionError::InvalidInput)
        }
    }
}

/// Reads the field and writes it to the clipboard while the session mutex is held (lock order:
/// session, then clipboard), so a lock cannot happen between the two.
async fn copy_entry_field_with<B: ClipboardBackend + 'static>(
    session: &Arc<Mutex<Session>>,
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
    id: Uuid,
    field: CopyField,
    delay: Duration,
) -> Result<CopyResult, SessionError> {
    let clip = Arc::clone(clip);
    call(session, Activity::Touch, move |s| {
        let text = entry_field(s, id, field)?;
        clipboard::acquire(&clip).copy(text.expose(), delay, Instant::now())?;
        Ok(copy_result(delay))
    })
    .await
}

/// Writes `text` to the clipboard off the calling thread (clipboard mutex only).
async fn copy_text_with<B: ClipboardBackend + 'static>(
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
    text: SecretText,
    delay: Duration,
) -> Result<CopyResult, SessionError> {
    let clip = Arc::clone(clip);
    tauri::async_runtime::spawn_blocking(move || {
        clipboard::acquire(&clip).copy(text.expose(), delay, Instant::now())?;
        Ok(copy_result(delay))
    })
    .await
    .map_err(|_| SessionError::ClipboardUnavailable)?
}

/// Copies an entry's username or password. The secret never goes through the front.
#[tauri::command]
pub async fn copy_entry_field(
    app: AppHandle,
    state: State<'_, SessionState>,
    clip: State<'_, ClipboardState>,
    id: Uuid,
    field: CopyField,
) -> Result<CopyResult, SessionError> {
    let delay = clipboard_delay(&app).await;
    copy_entry_field_with(&state.0, &clip.0, id, field, delay).await
}

/// How long a copied recovery key stays in the clipboard, whatever the preference says.
const RECOVERY_KEY_CLEAR: Duration = Duration::from_secs(60);

/// Same lock order and atomicity as `copy_entry_field_with`.
async fn copy_recovery_key_with<B: ClipboardBackend + 'static>(
    session: &Arc<Mutex<Session>>,
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
) -> Result<CopyResult, SessionError> {
    let clip = Arc::clone(clip);
    call(session, Activity::Touch, move |s| {
        let text = s.pending_recovery_text()?;
        clipboard::acquire(&clip).copy(text.expose(), RECOVERY_KEY_CLEAR, Instant::now())?;
        Ok(copy_result(RECOVERY_KEY_CLEAR))
    })
    .await
}

/// Copies the recovery key on screen. Rust uses its own copy: nothing comes from the front.
#[tauri::command]
pub async fn copy_recovery_key(
    state: State<'_, SessionState>,
    clip: State<'_, ClipboardState>,
) -> Result<CopyResult, SessionError> {
    copy_recovery_key_with(&state.0, &clip.0).await
}

/// Counts the copy as activity first (session mutex released), then writes to the clipboard
/// (clipboard mutex only): the lock order session, then clipboard, is never inverted.
async fn copy_generated_with<B: ClipboardBackend + 'static>(
    session: &Arc<Mutex<Session>>,
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
    text: SecretText,
    delay: Duration,
) -> Result<CopyResult, SessionError> {
    call(session, Activity::Touch, |_| Ok(())).await?;
    copy_text_with(clip, text, delay).await
}

/// Copies a generated password (already shown by the front). Postpones the auto-lock.
#[tauri::command]
pub async fn copy_generated(
    app: AppHandle,
    state: State<'_, SessionState>,
    clip: State<'_, ClipboardState>,
    text: SecretText,
) -> Result<CopyResult, SessionError> {
    let delay = clipboard_delay(&app).await;
    copy_generated_with(&state.0, &clip.0, text, delay).await
}

/// What the red window button does once the vault is locked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseAction {
    /// Quit the app.
    Quit,
    /// Hide the window; the app stays in the notification area.
    Hide,
}

/// Pure decision, separate from Tauri: the action for the saved preference.
pub fn close_action(prefs: &Preferences) -> CloseAction {
    match prefs.close_behavior.unwrap_or_default() {
        CloseBehavior::Quit => CloseAction::Quit,
        CloseBehavior::Hide => CloseAction::Hide,
    }
}

/// Whatever the action, the vault is locked (front told) and our clipboard copy cleared first.
async fn close_main_window_with<B: ClipboardBackend + 'static>(
    session: &Arc<Mutex<Session>>,
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
    prefs: &Preferences,
    notify: impl FnOnce(),
) -> CloseAction {
    lock_session_and_clipboard(session, clip, notify).await;
    close_action(prefs)
}

/// Locks the vault, emits `vault-locked`, then clears our clipboard copy. Used outside the
/// commands (tray menu). Missing states (never at runtime) are skipped.
pub async fn lock_app(app: &AppHandle) {
    let (Some(state), Some(clip)) = (
        app.try_state::<SessionState>(),
        app.try_state::<ClipboardState>(),
    ) else {
        return;
    };
    lock_session_and_clipboard(&state.0, &clip.0, || {
        let _ = app.emit(VAULT_LOCKED_EVENT, ());
    })
    .await;
}

/// Whether the window has just become minimized (edge, not level).
pub fn minimize_started(was_minimized: bool, minimized: bool) -> bool {
    !was_minimized && minimized
}

/// Locks (front told, clipboard cleared) when the `lock_on_minimize` option is on. Returns
/// whether it locked.
async fn lock_on_minimize_with<B: ClipboardBackend + 'static>(
    session: &Arc<Mutex<Session>>,
    clip: &Arc<Mutex<ClipboardGuard<B>>>,
    prefs: &Preferences,
    notify: impl FnOnce(),
) -> bool {
    if !prefs.lock_on_minimize.unwrap_or(false) {
        return false;
    }
    lock_session_and_clipboard(session, clip, notify).await;
    true
}

/// Last minimized state seen for the main window (to lock once per minimize).
static MAIN_WINDOW_MINIMIZED: AtomicBool = AtomicBool::new(false);

/// Main-window event hook (main thread). Any minimize (title-bar button, Win+Down, taskbar,
/// Win+D...) locks when the option is on. Tauri has no minimize event: the state is read on
/// `Resized` and `Focused(false)`, which every minimize emits. The preference read and the lock
/// run off the main thread (the session mutex may be held by Argon2).
pub fn on_main_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() == "main" && matches!(event, tauri::WindowEvent::ThemeChanged(_)) {
        // The system switched between light and dark.
        let app = window.app_handle();
        let prefs = preferences::load(&preferences::preferences_path(app));
        with_window_appearance(app, &prefs, crate::window::apply_background);
        return;
    }
    if window.label() != "main"
        || !matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
        )
    {
        return;
    }
    if matches!(event, tauri::WindowEvent::Focused(false)) {
        with_window_appearance(
            window.app_handle(),
            &Preferences::default(),
            crate::window::keep_effect_when_inactive,
        );
    }
    let minimized = window.is_minimized().unwrap_or(false);
    let was = MAIN_WINDOW_MINIMIZED.swap(minimized, Ordering::SeqCst);
    if !minimize_started(was, minimized) {
        return;
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        let (Some(state), Some(clip)) = (
            app.try_state::<SessionState>(),
            app.try_state::<ClipboardState>(),
        ) else {
            return;
        };
        let path = preferences::preferences_path(&app);
        let prefs = tauri::async_runtime::spawn_blocking(move || preferences::load(&path))
            .await
            .unwrap_or_default();
        lock_on_minimize_with(&state.0, &clip.0, &prefs, || {
            let _ = app.emit(VAULT_LOCKED_EVENT, ());
        })
        .await;
    });
}

/// What happened to the window after the red button, so the front knows what to show.
#[derive(serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CloseOutcome {
    /// The app is exiting.
    Quit,
    /// The window is hidden in the notification area.
    Hidden,
    /// Hiding failed (no tray icon): the window stays shown.
    Shown,
}

/// The red button. Locks the vault and clears our clipboard copy, then quits or hides the window
/// in the notification area, as the `close_behavior` preference says.
#[tauri::command]
pub async fn close_main_window(
    app: AppHandle,
    state: State<'_, SessionState>,
    clip: State<'_, ClipboardState>,
) -> Result<CloseOutcome, SessionError> {
    let path = preferences::preferences_path(&app);
    let prefs = tauri::async_runtime::spawn_blocking(move || preferences::load(&path))
        .await
        .unwrap_or_default();
    let action = close_main_window_with(&state.0, &clip.0, &prefs, || {
        let _ = app.emit(VAULT_LOCKED_EVENT, ());
    })
    .await;
    match action {
        CloseAction::Quit => {
            // `RunEvent::Exit` locks and clears again: harmless.
            app.exit(0);
            Ok(CloseOutcome::Quit)
        }
        CloseAction::Hide => {
            let handle = app.clone();
            let (tx, rx) = std::sync::mpsc::channel();
            // Window and tray operations belong to the main thread. Without a tray icon the
            // window is never hidden (no way back): it stays shown.
            let _ = app.run_on_main_thread(move || {
                let hidden = crate::tray::ensure(&handle).is_ok()
                    && handle
                        .get_webview_window("main")
                        .is_some_and(|window| window.hide().is_ok());
                let _ = tx.send(hidden);
            });
            // A dropped task (event loop gone) drops `tx`: `recv` fails, reported as shown.
            let hidden = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(false))
                .await
                .unwrap_or(false);
            Ok(if hidden {
                CloseOutcome::Hidden
            } else {
                CloseOutcome::Shown
            })
        }
    }
}

/// Parses a website address: trimmed, `http`/`https` only, with a non-empty host. Anything else
/// (`javascript:`, `file:`, `data:`, no host...) is refused and never reaches the opener.
pub fn validate_web_url(raw: &str) -> Option<url::Url> {
    let parsed = url::Url::parse(raw.trim()).ok()?;
    let web = matches!(parsed.scheme(), "http" | "https");
    let has_host = parsed.host_str().is_some_and(|h| !h.is_empty());
    (web && has_host).then_some(parsed)
}

/// Whether the address embeds a user name or a password (`https://user:pw@host`), a classic
/// look-alike trick. The front warns and asks confirmation; Rust still opens such addresses.
pub fn url_has_credentials(url: &url::Url) -> bool {
    !url.username().is_empty() || url.password().is_some()
}

/// Reads an entry's website from the vault and validates it. No url or a refused one:
/// `InvalidInput`. The notes carried by the detail are wiped at once.
async fn read_entry_url(session: &Arc<Mutex<Session>>, id: Uuid) -> Result<url::Url, SessionError> {
    call(session, Activity::Touch, move |s| {
        let mut detail = s.get_entry(id)?;
        if let Some(notes) = detail.notes.as_mut() {
            notes.zeroize();
        }
        if let Some(text) = detail.text.as_mut() {
            text.zeroize();
        }
        detail
            .summary
            .url
            .as_deref()
            .and_then(validate_web_url)
            .ok_or(SessionError::InvalidInput)
    })
    .await
}

/// Opens an entry's website in the default browser. The URL is read and validated in Rust and
/// opened by the opener plugin from Rust (no `opener:*` permission is granted to the front), and
/// outside the session mutex. A failure is generic: the URL is never put in an error.
#[tauri::command]
pub async fn open_entry_url(
    app: AppHandle,
    state: State<'_, SessionState>,
    id: Uuid,
) -> Result<(), SessionError> {
    let url = read_entry_url(&state.0, id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|_| SessionError::OpenFailed)
    })
    .await
    .map_err(|_| SessionError::OpenFailed)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clipboard::fake::FakeBackend;

    #[test]
    fn open_source_page_url_is_fixed() {
        let mut opened = Vec::new();
        open_source_page_with(|url| {
            opened.push(url.to_string());
            Ok::<(), ()>(())
        })
        .unwrap();
        assert_eq!(opened, ["https://github.com/macmaga/cipher"]);
        let err = open_source_page_with(|_| Err::<(), _>("boom")).unwrap_err();
        assert_eq!(err.code(), "open_failed");
        assert_eq!(SOURCE_PAGE_URL, "https://github.com/macmaga/cipher");
        let url = url::Url::parse(SOURCE_PAGE_URL).unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("github.com"));
    }

    #[test]
    fn window_state_flags_leave_visibility_and_decorations_to_the_app() {
        assert!(!WINDOW_STATE_FLAGS.contains(StateFlags::VISIBLE));
        assert!(!WINDOW_STATE_FLAGS.contains(StateFlags::DECORATIONS));
        assert!(WINDOW_STATE_FLAGS.contains(StateFlags::SIZE));
    }

    #[test]
    fn poisoned_session_is_locked_and_recovered() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Session::new(
            dir.path().to_path_buf(),
            Duration::from_secs(300),
            crate::crypto::KdfParams::insecure_for_tests,
            Instant::now(),
        );
        s.create(&SecretText::new("correct horse battery"), Instant::now())
            .unwrap();
        assert!(s.is_unlocked());
        let shared = Arc::new(Mutex::new(s));
        let clone = Arc::clone(&shared);
        let _ = std::thread::spawn(move || {
            let _guard = clone.lock().unwrap();
            panic!("poison the mutex");
        })
        .join();
        assert!(shared.is_poisoned());

        assert!(matches!(acquire(&shared), Err(SessionError::Locked)));
        let guard = acquire(&shared).unwrap();
        assert!(!guard.is_unlocked());
    }

    /// An unlocked session whose last activity is 10 min old (auto-lock after 5 min is due).
    fn idle_unlocked() -> (tempfile::TempDir, Arc<Mutex<Session>>) {
        let dir = tempfile::tempdir().unwrap();
        let past = Instant::now()
            .checked_sub(Duration::from_secs(600))
            .unwrap();
        let mut s = Session::new(
            dir.path().to_path_buf(),
            Duration::from_secs(300),
            crate::crypto::KdfParams::insecure_for_tests,
            past,
        );
        s.create(&SecretText::new("correct horse battery"), past)
            .unwrap();
        assert!(s.should_auto_lock(Instant::now()));
        (dir, Arc::new(Mutex::new(s)))
    }

    #[test]
    fn session_work_runs_off_the_calling_thread() {
        let (_dir, shared) = idle_unlocked();
        let caller = std::thread::current().id();
        let worker = tauri::async_runtime::block_on(call(&shared, Activity::Passive, |_| {
            Ok(std::thread::current().id())
        }))
        .unwrap();
        assert_ne!(worker, caller);
    }

    #[test]
    fn touching_call_resets_auto_lock() {
        let (_dir, shared) = idle_unlocked();
        tauri::async_runtime::block_on(call(&shared, Activity::Touch, |_| Ok(()))).unwrap();
        assert!(!acquire(&shared).unwrap().should_auto_lock(Instant::now()));
    }

    #[test]
    fn vault_status_does_not_reset_auto_lock() {
        let (_dir, shared) = idle_unlocked();
        let status = tauri::async_runtime::block_on(status_of(&shared)).unwrap();
        assert_eq!(status, VaultStatus::Unlocked);
        assert!(acquire(&shared).unwrap().should_auto_lock(Instant::now()));
    }

    type FakeGuard = Arc<Mutex<ClipboardGuard<FakeBackend>>>;

    fn fake_clipboard() -> FakeGuard {
        Arc::new(Mutex::new(ClipboardGuard::new(FakeBackend::default())))
    }

    /// Unlocked session holding one login and one secure note: `(dir, session, login, note)`.
    fn session_with_entries() -> (tempfile::TempDir, Arc<Mutex<Session>>, Uuid, Uuid) {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let mut s = Session::new(
            dir.path().to_path_buf(),
            Duration::from_secs(300),
            crate::crypto::KdfParams::insecure_for_tests,
            now,
        );
        s.create(&SecretText::new("correct horse battery"), now)
            .unwrap();
        let login: EntryInput = serde_json::from_value(serde_json::json!({
            "title": "Site", "favorite": false, "tags": [], "folder": null,
            "fields": { "type": "login", "url": "https://example.com", "username": "alice",
                        "password": "hunter2-secret", "notes": "" }
        }))
        .unwrap();
        let note: EntryInput = serde_json::from_value(serde_json::json!({
            "title": "Note", "favorite": false, "tags": [], "folder": null,
            "fields": { "type": "secure_note", "text": "note body" }
        }))
        .unwrap();
        let login = s.create_entry(login, 1).unwrap().summary.id;
        let note = s.create_entry(note, 1).unwrap().summary.id;
        (dir, Arc::new(Mutex::new(s)), login, note)
    }

    const DELAY: Duration = Duration::from_secs(30);

    #[test]
    fn open_url_accepts_http_and_https() {
        let u = validate_web_url("https://example.com/a?b=1").unwrap();
        assert_eq!(u.scheme(), "https");
        assert_eq!(u.host_str(), Some("example.com"));
        assert_eq!(
            validate_web_url("http://localhost:8080").unwrap().scheme(),
            "http"
        );
    }

    #[test]
    fn open_url_rejects_non_http() {
        for raw in [
            "javascript:alert(1)",
            "file:///C:/x",
            "http://",
            "ftp://a.b",
            "",
            "  ",
            "data:text/html,x",
            "https://exa mple.com",
            "example.com",
        ] {
            assert!(validate_web_url(raw).is_none(), "should reject {raw:?}");
        }
    }

    #[test]
    fn open_url_trims_spaces() {
        let u = validate_web_url("  https://example.com/  ").unwrap();
        assert_eq!(u.as_str(), "https://example.com/");
    }

    #[test]
    fn entry_url_reads_login_url_and_rejects_notes() {
        let (_dir, session, login, note) = session_with_entries();
        let url = tauri::async_runtime::block_on(read_entry_url(&session, login)).unwrap();
        assert_eq!(url.as_str(), "https://example.com/");
        assert!(matches!(
            tauri::async_runtime::block_on(read_entry_url(&session, note)),
            Err(SessionError::InvalidInput)
        ));
    }

    #[test]
    fn copy_recovery_key_writes_the_key_on_screen_for_60_seconds() {
        let (_dir, shared, _, _) = session_with_entries();
        let clip = fake_clipboard();
        let copy = || tauri::async_runtime::block_on(copy_recovery_key_with(&shared, &clip));
        // No key on screen: nothing to copy.
        assert!(matches!(copy(), Err(SessionError::InvalidInput)));
        let key = {
            let mut s = acquire(&shared).unwrap();
            s.lock();
            assert!(matches!(
                s.pending_recovery_text(),
                Err(SessionError::Locked)
            ));
            s.unlock(&SecretText::new("correct horse battery"), Instant::now())
                .unwrap();
            s.begin_recovery_key(
                Some(&SecretText::new("correct horse battery")),
                Instant::now(),
            )
            .unwrap()
        };
        let before = Instant::now();
        assert_eq!(copy().unwrap().clear_after_seconds, 60);
        let mut guard = clipboard::acquire(&clip);
        assert_eq!(guard.backend_mut().content.as_deref(), Some(key.expose()));
        assert!(!guard.clear_due(before + Duration::from_secs(59)));
        assert!(guard.clear_due(Instant::now() + Duration::from_secs(60)));
        assert_eq!(guard.backend_mut().content, None);
    }

    #[test]
    fn something_copied_after_the_key_is_left_alone() {
        let (_dir, shared, _, _) = session_with_entries();
        let clip = fake_clipboard();
        acquire(&shared)
            .unwrap()
            .begin_recovery_key(None, Instant::now())
            .unwrap();
        tauri::async_runtime::block_on(copy_recovery_key_with(&shared, &clip)).unwrap();
        let mut guard = clipboard::acquire(&clip);
        guard.backend_mut().content = Some("something else".into());
        assert!(!guard.clear_due(Instant::now() + Duration::from_secs(61)));
        assert_eq!(
            guard.backend_mut().content.as_deref(),
            Some("something else")
        );
    }

    #[test]
    fn copy_entry_field_copies_login_fields() {
        let (_dir, session, login, _note) = session_with_entries();
        let clip = fake_clipboard();
        let run = |field| {
            tauri::async_runtime::block_on(copy_entry_field_with(
                &session, &clip, login, field, DELAY,
            ))
        };
        let result = run(CopyField::Password).unwrap();
        assert_eq!(result.clear_after_seconds, 30);
        let content = clipboard::acquire(&clip).backend_mut().content.clone();
        assert_eq!(content.as_deref(), Some("hunter2-secret"));
        run(CopyField::Username).unwrap();
        let content = clipboard::acquire(&clip).backend_mut().content.clone();
        assert_eq!(content.as_deref(), Some("alice"));
    }

    #[test]
    fn copy_entry_field_rejects_note_password_and_missing_entry() {
        let (_dir, session, _login, note) = session_with_entries();
        let clip = fake_clipboard();
        let run = |id, field| {
            tauri::async_runtime::block_on(copy_entry_field_with(&session, &clip, id, field, DELAY))
        };
        assert!(matches!(
            run(note, CopyField::Password),
            Err(SessionError::InvalidInput)
        ));
        assert!(matches!(
            run(note, CopyField::Username),
            Err(SessionError::InvalidInput)
        ));
        assert!(matches!(
            run(Uuid::new_v4(), CopyField::Password),
            Err(SessionError::NotFound)
        ));
        acquire(&session).unwrap().lock();
        assert!(matches!(
            run(note, CopyField::Password),
            Err(SessionError::Locked)
        ));
        assert_eq!(clipboard::acquire(&clip).backend_mut().sets, 0);
    }

    #[test]
    fn copy_entry_field_maps_backend_failure() {
        let (_dir, session, login, _note) = session_with_entries();
        let clip = fake_clipboard();
        clipboard::acquire(&clip).backend_mut().fail = true;
        let err = tauri::async_runtime::block_on(copy_entry_field_with(
            &session,
            &clip,
            login,
            CopyField::Password,
            DELAY,
        ))
        .unwrap_err();
        assert!(matches!(err, SessionError::ClipboardUnavailable));
    }

    #[test]
    fn copy_generated_text_copies_and_reports_delay() {
        let clip = fake_clipboard();
        let result = tauri::async_runtime::block_on(copy_text_with(
            &clip,
            SecretText::new("generated-pw"),
            Duration::from_secs(45),
        ))
        .unwrap();
        assert_eq!(result.clear_after_seconds, 45);
        let content = clipboard::acquire(&clip).backend_mut().content.clone();
        assert_eq!(content.as_deref(), Some("generated-pw"));
    }

    fn random_options() -> GeneratorOptions {
        GeneratorOptions::Random {
            length: 16,
            lowercase: true,
            uppercase: true,
            digits: true,
            symbols: false,
            exclude_ambiguous: false,
        }
    }

    #[test]
    fn generate_password_touches_activity() {
        let (_dir, shared) = idle_unlocked();
        let generated =
            tauri::async_runtime::block_on(generate_with_activity(&shared, random_options()))
                .unwrap();
        assert!(!generated.password.is_empty());
        assert!(!acquire(&shared).unwrap().should_auto_lock(Instant::now()));
    }

    #[test]
    fn copy_generated_touches_activity() {
        let (_dir, shared) = idle_unlocked();
        let clip = fake_clipboard();
        tauri::async_runtime::block_on(copy_generated_with(
            &shared,
            &clip,
            SecretText::new("generated-pw"),
            DELAY,
        ))
        .unwrap();
        assert!(!acquire(&shared).unwrap().should_auto_lock(Instant::now()));
        let content = clipboard::acquire(&clip).backend_mut().content.clone();
        assert_eq!(content.as_deref(), Some("generated-pw"));
    }

    #[test]
    fn url_has_credentials_detects_user_and_password() {
        let parse = |s: &str| url::Url::parse(s).unwrap();
        assert!(url_has_credentials(&parse("https://user:pw@example.com")));
        assert!(url_has_credentials(&parse("https://user@example.com")));
        assert!(url_has_credentials(&parse("https://:pw@example.com")));
        assert!(!url_has_credentials(&parse("https://example.com/a@b")));
    }

    #[test]
    fn lock_clears_our_clipboard_copy() {
        let (_dir, session, login, _note) = session_with_entries();
        let clip = fake_clipboard();
        tauri::async_runtime::block_on(copy_entry_field_with(
            &session,
            &clip,
            login,
            CopyField::Password,
            DELAY,
        ))
        .unwrap();
        let notified_before_clear = std::cell::Cell::new(false);
        tauri::async_runtime::block_on(lock_session_and_clipboard(&session, &clip, || {
            let still_there = clipboard::acquire(&clip).backend_mut().content.is_some();
            notified_before_clear.set(still_there);
        }));
        assert!(notified_before_clear.get());
        assert!(!acquire(&session).unwrap().is_unlocked());
        assert_eq!(clipboard::acquire(&clip).backend_mut().content, None);
    }

    #[test]
    fn close_outcome_wire_format() {
        for (outcome, text) in [
            (CloseOutcome::Quit, "\"quit\""),
            (CloseOutcome::Hidden, "\"hidden\""),
            (CloseOutcome::Shown, "\"shown\""),
        ] {
            assert_eq!(serde_json::to_string(&outcome).unwrap(), text);
        }
    }

    #[test]
    fn minimize_started_only_on_transition() {
        assert!(minimize_started(false, true));
        assert!(!minimize_started(true, true));
        assert!(!minimize_started(false, false));
        assert!(!minimize_started(true, false));
    }

    #[test]
    fn minimize_locks_when_option_on() {
        let (_dir, session, login, _note) = session_with_entries();
        let clip = fake_clipboard();
        tauri::async_runtime::block_on(copy_entry_field_with(
            &session,
            &clip,
            login,
            CopyField::Password,
            DELAY,
        ))
        .unwrap();
        let prefs = Preferences {
            lock_on_minimize: Some(true),
            ..Preferences::default()
        };
        let notified = std::cell::Cell::new(false);
        let locked =
            tauri::async_runtime::block_on(lock_on_minimize_with(&session, &clip, &prefs, || {
                notified.set(true)
            }));
        assert!(locked);
        assert!(notified.get());
        assert!(!acquire(&session).unwrap().is_unlocked());
        assert_eq!(clipboard::acquire(&clip).backend_mut().content, None);
    }

    #[test]
    fn minimize_does_not_lock_by_default() {
        let (_dir, session, _login, _note) = session_with_entries();
        let clip = fake_clipboard();
        for prefs in [
            Preferences::default(),
            Preferences {
                lock_on_minimize: Some(false),
                ..Preferences::default()
            },
        ] {
            let notified = std::cell::Cell::new(false);
            let locked = tauri::async_runtime::block_on(lock_on_minimize_with(
                &session,
                &clip,
                &prefs,
                || notified.set(true),
            ));
            assert!(!locked);
            assert!(!notified.get());
            assert!(acquire(&session).unwrap().is_unlocked());
        }
    }

    #[test]
    fn close_action_for_preferences() {
        let mut prefs = Preferences::default();
        assert_eq!(close_action(&prefs), CloseAction::Quit);
        prefs.close_behavior = Some(preferences::CloseBehavior::Quit);
        assert_eq!(close_action(&prefs), CloseAction::Quit);
        prefs.close_behavior = Some(preferences::CloseBehavior::Hide);
        assert_eq!(close_action(&prefs), CloseAction::Hide);
    }

    #[test]
    fn close_always_locks_and_clears_clipboard() {
        for (behavior, expected) in [
            (preferences::CloseBehavior::Quit, CloseAction::Quit),
            (preferences::CloseBehavior::Hide, CloseAction::Hide),
        ] {
            let (_dir, session, login, _note) = session_with_entries();
            let clip = fake_clipboard();
            tauri::async_runtime::block_on(copy_entry_field_with(
                &session,
                &clip,
                login,
                CopyField::Password,
                DELAY,
            ))
            .unwrap();
            let prefs = Preferences {
                close_behavior: Some(behavior),
                ..Preferences::default()
            };
            let notified = std::cell::Cell::new(false);
            let action = tauri::async_runtime::block_on(close_main_window_with(
                &session,
                &clip,
                &prefs,
                || notified.set(true),
            ));
            assert_eq!(action, expected);
            assert!(notified.get(), "{behavior:?}: front not told");
            assert!(!acquire(&session).unwrap().is_unlocked(), "{behavior:?}");
            assert_eq!(clipboard::acquire(&clip).backend_mut().content, None);
        }
    }
}
