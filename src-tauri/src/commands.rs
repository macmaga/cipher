//! Tauri commands exposed to the front-end: window style (phase 2) and vault session (phase 4).
//!
//! Every command must also be listed in `build.rs` and allowed in `capabilities/default.json`.
//!
//! Rule: a command that touches `SessionState` must never run on the main thread. Sync commands
//! run there, and the session mutex can be held for seconds by Argon2 (create, unlock, change of
//! master password): waiting on it would freeze the window. Session commands are therefore
//! `async` and run their work through [`call`] (`spawn_blocking`). Only the `RunEvent::Exit` hook
//! locks the mutex from the main thread, once, as the process ends.

use crate::dto::{EntryDetail, EntryInput, EntrySummary, GeneratedDto, SessionError, VaultStatus};
use crate::generator::{self, GeneratorOptions};
use crate::preferences::{self, Preferences, WindowStyle};
use crate::session::{self, Session};
use crate::vault::{SecretText, now_millis};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager, State};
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

/// Async (off the main thread) because it waits on the session mutex.
#[tauri::command]
pub async fn restart_app(app: AppHandle) {
    // `restart()` never emits `RunEvent::Exit`, where the key is normally wiped: lock first.
    if let Some(state) = app.try_state::<SessionState>() {
        let _ = call(&state.0, Activity::Passive, |s| {
            s.lock();
            Ok(())
        })
        .await;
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
enum Activity {
    /// A real user action (or `report_activity`).
    Touch,
    /// A read the front does on its own (e.g. status polling): must not postpone the auto-lock.
    Passive,
}

/// Runs `work` on the session in the blocking pool (`spawn_blocking`), never on the main thread
/// nor on an async worker, since the mutex may be held for seconds by Argon2. A failed task maps
/// to a generic error.
async fn call<T: Send + 'static>(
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

/// Locks the vault and tells the front.
#[tauri::command]
pub async fn lock_vault(
    app: AppHandle,
    state: State<'_, SessionState>,
) -> Result<(), SessionError> {
    let _ = call(&state.0, Activity::Passive, |s| {
        s.lock();
        Ok(())
    })
    .await;
    let _ = app.emit(VAULT_LOCKED_EVENT, ());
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

#[tauri::command]
pub async fn restore_backup(state: State<'_, SessionState>) -> Result<(), SessionError> {
    call(&state.0, Activity::Touch, |s| s.restore_backup()).await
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

/// Generates a password or passphrase. Does not touch the session: usable while locked.
#[tauri::command]
pub fn generate_password(options: GeneratorOptions) -> Result<GeneratedDto, SessionError> {
    let generated = generator::generate(&options)?;
    Ok(GeneratedDto {
        password: generated.password.to_string(),
        entropy_bits: generated.entropy_bits,
    })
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
}
