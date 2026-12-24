//! Tauri commands of "Settings > Browsers", and what starts the option with the app.

use super::links::{LinkedBrowser, Links};
use super::registration::Registration;
use super::service::{BrowserRequest, Notifier, Service};
use super::switch::Switch;
use super::{channel, relay};
use crate::commands::{Activity, SessionState, call};
use crate::dto::SessionError;
use crate::preferences;
use crate::session::Session;
use crate::tray;
use crate::vault::now_millis;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

/// A browser asked something, or was answered. No payload: the front asks for the question.
const BROWSER_REQUEST_EVENT: &str = "browser-request";

pub struct BrowserState(pub Arc<Switch>);

struct ShowWindow(AppHandle);

impl Notifier for ShowWindow {
    fn browser_request(&self) {
        tray::show_main_window(&self.0);
        let _ = self.0.emit(BROWSER_REQUEST_EVENT, ());
    }
}

/// Prepares the option, and turns it on when the user chose it before.
pub fn start(app: &AppHandle, session: Arc<Mutex<Session>>, enabled: bool) -> tauri::Result<()> {
    let dir = crate::data_dir(app)?;
    let notifier = Box::new(ShowWindow(app.clone()));
    let service = Service::new(session, Links::load(&dir), notifier);
    let switch = Arc::new(Switch::new(
        Arc::new(service),
        Registration::new(&dir),
        relay::program()?,
        // Without a name nothing can be opened: the option then stays off.
        channel::name().unwrap_or_default(),
    ));
    app.manage(BrowserState(Arc::clone(&switch)));
    if enabled {
        tauri::async_runtime::spawn_blocking(move || {
            let _ = switch.turn_on();
        });
    }
    Ok(())
}

#[derive(Serialize)]
pub struct BrowserStatus {
    /// Really working, not only chosen.
    pub enabled: bool,
    pub browsers: Vec<LinkedBrowser>,
}

fn status(switch: &Switch) -> BrowserStatus {
    BrowserStatus {
        enabled: switch.is_on(),
        browsers: switch.service.links().list(),
    }
}

/// Runs `work` off the main thread: it reads files, the registry, or waits for the channel.
async fn blocking<T: Send + 'static>(
    state: &BrowserState,
    work: impl FnOnce(&Switch) -> Result<T, SessionError> + Send + 'static,
) -> Result<T, SessionError> {
    let switch = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || work(&switch))
        .await
        .map_err(|_| SessionError::BrowserFillFailed)?
}

#[tauri::command]
pub async fn browser_status(state: State<'_, BrowserState>) -> Result<BrowserStatus, SessionError> {
    blocking(&state, |switch| Ok(status(switch))).await
}

/// On: saved only once it works. Off: the channel stops first, and the choice is saved even when the
/// registration cannot be removed, so that the option does not come back at the next start.
#[tauri::command]
pub async fn set_browser_fill(
    app: AppHandle,
    state: State<'_, BrowserState>,
    enabled: bool,
) -> Result<BrowserStatus, SessionError> {
    let path = preferences::preferences_path(&app);
    blocking(&state, move |switch| {
        let failed = |_| SessionError::BrowserFillFailed;
        if enabled {
            switch.turn_on().map_err(failed)?;
            if let Err(e) = preferences::set_browser_fill_file(&path, true) {
                let _ = switch.turn_off();
                return Err(failed(e));
            }
        } else {
            let removed = switch.turn_off();
            preferences::set_browser_fill_file(&path, false).map_err(failed)?;
            removed.map_err(failed)?;
        }
        Ok(status(switch))
    })
    .await
}

#[tauri::command]
pub async fn unlink_browser(
    state: State<'_, BrowserState>,
    id: Uuid,
) -> Result<BrowserStatus, SessionError> {
    blocking(&state, move |switch| {
        switch.service.links().unlink(id)?;
        Ok(status(switch))
    })
    .await
}

/// The question to show now, if any.
#[tauri::command]
pub async fn browser_request(
    session: State<'_, SessionState>,
    state: State<'_, BrowserState>,
) -> Result<Option<BrowserRequest>, SessionError> {
    let service = Arc::clone(&state.0.service);
    call(&session.0, Activity::Passive, move |s| {
        Ok(service.request(s, Instant::now()))
    })
    .await
}

#[tauri::command]
pub async fn answer_browser_request(
    app: AppHandle,
    session: State<'_, SessionState>,
    state: State<'_, BrowserState>,
    key: String,
    accept: bool,
) -> Result<(), SessionError> {
    let service = Arc::clone(&state.0.service);
    call(&session.0, Activity::Touch, move |s| {
        service.answer(s, &key, accept, Instant::now(), now_millis())
    })
    .await?;
    let _ = app.emit(BROWSER_REQUEST_EVENT, ());
    Ok(())
}

/// Where the extension is, for browsers that load it from a folder.
fn extension_dir(app: &AppHandle) -> Result<PathBuf, SessionError> {
    #[cfg(debug_assertions)]
    {
        let _ = app;
        let built = if cfg!(feature = "admin-test") {
            "../extension/dist/chromium-test"
        } else {
            "../extension/dist/chromium"
        };
        Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(built))
    }
    #[cfg(not(debug_assertions))]
    app.path()
        .resource_dir()
        .map(|dir| dir.join("extension"))
        .map_err(|_| SessionError::OpenFailed)
}

#[tauri::command]
pub async fn open_extension_folder(app: AppHandle) -> Result<(), SessionError> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = extension_dir(&app)?;
        if !dir.is_dir() {
            return Err(SessionError::OpenFailed);
        }
        app.opener()
            .open_path(dir.to_string_lossy(), None::<&str>)
            .map_err(|_| SessionError::OpenFailed)
    })
    .await
    .map_err(|_| SessionError::OpenFailed)?
}
