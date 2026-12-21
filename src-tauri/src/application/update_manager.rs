use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// How long to wait after launch before the first background check. Keeps the
/// startup window responsive and lets the user settle in first.
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(20);
/// Cadence for long-running sessions; a desktop app can stay open for days.
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
/// Network budget for the metadata check. The plugin ships no default timeout.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Budget for the installer download. `Update::download` does not inherit the
/// builder timeout (the plugin builds it with `timeout: None`), so without a
/// bound a stalled download would hang the background task forever.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

pub const UPDATE_STATUS_EVENT: &str = "app-update://status";

/// A downloaded, signature-verified update waiting for the user to restart.
///
/// The plugin hands back installer bytes from `Update::download` and
/// `Update::install` consumes those same bytes, so both the handle and the
/// payload must survive until the restart is accepted. On Windows `install`
/// launches the installer and exits the process itself; on macOS and Linux it
/// replaces the app in place and the caller restarts.
pub struct StagedUpdate {
    pub update: Update,
    pub bytes: Vec<u8>,
}

#[derive(Default)]
pub struct UpdateManager {
    staged: Mutex<Option<StagedUpdate>>,
    /// Serializes checks. A manual click during a background check waits for it
    /// and then reports the result, instead of racing it and claiming there is
    /// no update while one is mid-download.
    check_lock: tokio::sync::Mutex<()>,
}

/// What the UI needs to describe a ready update.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedUpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEventPayload {
    pub status: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatusSnapshot {
    pub status: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
}

impl StagedUpdateInfo {
    fn from_update(update: &Update) -> Self {
        Self {
            version: update.version.clone(),
            current_version: update.current_version.clone(),
            notes: update.body.clone(),
            pub_date: update.date.map(|date| date.to_string()),
        }
    }
}

impl UpdateManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Metadata for the staged update, without copying the installer bytes.
    pub fn staged_info(&self) -> Option<StagedUpdateInfo> {
        let guard = self.staged.lock().ok()?;
        guard.as_ref().map(|staged| StagedUpdateInfo::from_update(&staged.update))
    }

    /// Removes and returns the staged update so installing owns the bytes once.
    fn take_staged(&self) -> Option<StagedUpdate> {
        self.staged.lock().ok().and_then(|mut guard| guard.take())
    }
}

fn emit_status(app: &AppHandle, payload: UpdateEventPayload) {
    let _ = app.emit(UPDATE_STATUS_EVENT, payload);
}

/// Checks for an update, downloads it, and keeps it until the app restarts.
///
/// `Ok(None)` means the app is already current. Failures are returned so a
/// manual check can report them; the background loop ignores them on purpose,
/// because a silent check should never interrupt someone's work.
pub async fn check_and_stage(app: &AppHandle) -> Result<Option<StagedUpdateInfo>, String> {
    let state = app.state::<crate::AppState>();
    let _guard = state.update_manager.check_lock.lock().await;

    stage_inner(app).await
}

async fn stage_inner(app: &AppHandle) -> Result<Option<StagedUpdateInfo>, String> {
    let state = app.state::<crate::AppState>();

    // An already downloaded update does not need re-fetching.
    if let Some(info) = state.update_manager.staged_info() {
        return Ok(Some(info));
    }

    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|error| error.to_string())?;

    let Some(update) = updater.check().await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };

    emit_status(
        app,
        UpdateEventPayload {
            status: "downloading".to_string(),
            current_version: update.current_version.clone(),
            latest_version: Some(update.version.clone()),
            notes: None,
            pub_date: update.date.map(|date| date.to_string()),
            error: None,
        },
    );

    let downloaded = tokio::time::timeout(DOWNLOAD_TIMEOUT, update.download(|_, _| {}, || {})).await;

    let bytes = match downloaded {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(error)) => {
            let message = error.to_string();
            emit_status(
                app,
                UpdateEventPayload {
                    status: "error".to_string(),
                    current_version: update.current_version.clone(),
                    latest_version: Some(update.version.clone()),
                    notes: None,
                    pub_date: None,
                    error: Some(message.clone()),
                },
            );
            return Err(message);
        }
        Err(_) => {
            let message = "The update download timed out".to_string();
            emit_status(
                app,
                UpdateEventPayload {
                    status: "error".to_string(),
                    current_version: update.current_version.clone(),
                    latest_version: Some(update.version.clone()),
                    notes: None,
                    pub_date: None,
                    error: Some(message.clone()),
                },
            );
            return Err(message);
        }
    };

    let info = StagedUpdateInfo::from_update(&update);
    {
        let mut staged = state
            .update_manager
            .staged
            .lock()
            .map_err(|_| "Update state lock is poisoned".to_string())?;
        *staged = Some(StagedUpdate { update, bytes });
    }

    emit_status(
        app,
        UpdateEventPayload {
            status: "ready".to_string(),
            current_version: info.current_version.clone(),
            latest_version: Some(info.version.clone()),
            notes: info.notes.clone(),
            pub_date: info.pub_date.clone(),
            error: None,
        },
    );

    Ok(Some(info))
}

/// Installs the staged update. On Unix the app is replaced on disk and
/// restarted; on Windows the installer takes over and exits this process.
pub fn apply_staged(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let staged = state
        .update_manager
        .take_staged()
        .ok_or_else(|| "No downloaded update is waiting".to_string())?;

    let result = staged
        .update
        .install(&staged.bytes)
        .map_err(|error| error.to_string());

    // A failed install must not eat the download: put it back so the user can retry.
    if result.is_err() {
        let mut guard = state
            .update_manager
            .staged
            .lock()
            .map_err(|_| "Update state lock is poisoned".to_string())?;
        *guard = Some(staged);
        return result;
    }

    // Windows: `install` launches the installer and exits this process itself,
    // so control never reaches here. Elsewhere the app was replaced on disk and
    // needs a restart to launch the new build.
    restart_after_install(app);

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn restart_after_install(app: &AppHandle) {
    app.restart();
}

#[cfg(target_os = "windows")]
fn restart_after_install(_app: &AppHandle) {}

/// Background loop: check shortly after launch, then periodically.
pub fn spawn_background_check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_DELAY).await;
        loop {
            // Errors are deliberately ignored: a silent background check must
            // never surface a failure to someone who did not ask for it.
            let _ = check_and_stage(&app).await;
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

/// State for a window that rendered after the event fired (a reload, or the
/// widget and quick-capture windows), so it can show the update prompt too.
pub fn staged_snapshot(app: &AppHandle) -> UpdateStatusSnapshot {
    let current_version = app.package_info().version.to_string();
    match app.state::<crate::AppState>().update_manager.staged_info() {
        Some(info) => UpdateStatusSnapshot {
            status: "ready".to_string(),
            current_version: info.current_version,
            latest_version: Some(info.version),
            notes: info.notes,
            pub_date: info.pub_date,
        },
        None => UpdateStatusSnapshot {
            status: "idle".to_string(),
            current_version,
            latest_version: None,
            notes: None,
            pub_date: None,
        },
    }
}
