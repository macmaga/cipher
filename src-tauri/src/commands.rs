//! Tauri commands exposed to the front-end: window style (phase 2) and vault session (phase 4).
//!
//! Every command must also be listed in `build.rs` and allowed in `capabilities/default.json`.

use crate::dto::{EntryDetail, EntryInput, EntrySummary, SessionError, VaultStatus};
use crate::preferences::{self, Preferences, WindowStyle};
use crate::session::{self, Session};
use crate::vault::{SecretText, now_millis};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};
use uuid::Uuid;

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

/// Locks the session mutex and records activity (resets the auto-lock timer).
fn active(state: &SessionState) -> Result<MutexGuard<'_, Session>, SessionError> {
    let mut guard = acquire(&state.0)?;
    guard.touch(Instant::now());
    Ok(guard)
}

/// Runs slow work (Argon2) off the async runtime. A failed task maps to a generic error.
async fn blocking<T: Send + 'static>(
    session: Arc<Mutex<Session>>,
    work: impl FnOnce(&mut Session) -> Result<T, SessionError> + Send + 'static,
) -> Result<T, SessionError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = acquire(&session)?;
        work(&mut guard)
    })
    .await
    .map_err(|_| SessionError::Locked)?
}

/// Locks the vault and tells the front.
fn lock_and_notify(app: &AppHandle, session: &Mutex<Session>) {
    if let Ok(mut guard) = acquire(session) {
        guard.lock();
    }
    let _ = app.emit(VAULT_LOCKED_EVENT, ());
}

/// Background thread: every tick, locks an unlocked vault after inactivity or a system sleep.
pub fn spawn_auto_lock_watcher(app: AppHandle, session: Arc<Mutex<Session>>) {
    std::thread::spawn(move || {
        let mut previous_wall = SystemTime::now();
        loop {
            std::thread::sleep(WATCH_TICK);
            let now_wall = SystemTime::now();
            let did_sleep = session::slept(previous_wall, now_wall);
            previous_wall = now_wall;
            let locked = match acquire(&session) {
                Ok(mut guard) => {
                    let due = guard.is_unlocked()
                        && (did_sleep || guard.should_auto_lock(Instant::now()));
                    if due {
                        guard.lock();
                    }
                    due
                }
                // `acquire` already locked the vault after recovering the poison.
                Err(_) => true,
            };
            if locked {
                let _ = app.emit(VAULT_LOCKED_EVENT, ());
            }
        }
    });
}

#[tauri::command]
pub fn vault_status(state: State<'_, SessionState>) -> Result<VaultStatus, SessionError> {
    Ok(active(&state)?.status())
}

#[tauri::command]
pub async fn create_vault(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<(), SessionError> {
    blocking(Arc::clone(&state.0), move |s| {
        s.create(&password, Instant::now())
    })
    .await
}

#[tauri::command]
pub async fn unlock_vault(
    state: State<'_, SessionState>,
    password: SecretText,
) -> Result<(), SessionError> {
    blocking(Arc::clone(&state.0), move |s| {
        s.unlock(&password, Instant::now())
    })
    .await
}

#[tauri::command]
pub fn lock_vault(app: AppHandle, state: State<'_, SessionState>) {
    lock_and_notify(&app, &state.0);
}

/// `next` rather than `new`, a Rust keyword. The front sends `{ current, next }`.
#[tauri::command]
pub async fn change_master_password(
    state: State<'_, SessionState>,
    current: SecretText,
    next: SecretText,
) -> Result<(), SessionError> {
    blocking(Arc::clone(&state.0), move |s| {
        s.change_master_password(&current, &next, Instant::now())
    })
    .await
}

#[tauri::command]
pub fn restore_backup(state: State<'_, SessionState>) -> Result<(), SessionError> {
    active(&state)?.restore_backup()
}

/// Called by the front on user input so the auto-lock timer restarts.
#[tauri::command]
pub fn report_activity(state: State<'_, SessionState>) -> Result<(), SessionError> {
    active(&state).map(|_| ())
}

#[tauri::command]
pub fn list_entries(state: State<'_, SessionState>) -> Result<Vec<EntrySummary>, SessionError> {
    active(&state)?.list_entries()
}

#[tauri::command]
pub fn get_entry(state: State<'_, SessionState>, id: Uuid) -> Result<EntryDetail, SessionError> {
    active(&state)?.get_entry(id)
}

/// Returns a plain `String`: the IPC serialization copy cannot be zeroized (limit documented in
/// `docs/SECURITY.md`). Only called on "show" or "copy".
#[tauri::command]
pub fn reveal_password(state: State<'_, SessionState>, id: Uuid) -> Result<String, SessionError> {
    let secret = active(&state)?.reveal_password(id)?;
    Ok(secret.expose().to_owned())
}

#[tauri::command]
pub fn create_entry(
    state: State<'_, SessionState>,
    input: EntryInput,
) -> Result<EntryDetail, SessionError> {
    active(&state)?.create_entry(input, now_millis())
}

#[tauri::command]
pub fn update_entry(
    state: State<'_, SessionState>,
    id: Uuid,
    input: EntryInput,
) -> Result<EntryDetail, SessionError> {
    active(&state)?.update_entry(id, input, now_millis())
}

#[tauri::command]
pub fn duplicate_entry(
    state: State<'_, SessionState>,
    id: Uuid,
) -> Result<EntryDetail, SessionError> {
    active(&state)?.duplicate_entry(id, now_millis())
}

#[tauri::command]
pub fn trash_entry(state: State<'_, SessionState>, id: Uuid) -> Result<(), SessionError> {
    active(&state)?.trash_entry(id, now_millis())
}

#[tauri::command]
pub fn restore_entry(state: State<'_, SessionState>, id: Uuid) -> Result<(), SessionError> {
    active(&state)?.restore_entry(id)
}

#[tauri::command]
pub fn delete_entry(state: State<'_, SessionState>, id: Uuid) -> Result<(), SessionError> {
    active(&state)?.delete_entry(id)
}

/// Returns the number of entries removed.
#[tauri::command]
pub fn empty_trash(state: State<'_, SessionState>) -> Result<usize, SessionError> {
    active(&state)?.empty_trash()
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
}
