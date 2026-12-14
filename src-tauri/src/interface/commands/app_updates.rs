use crate::application::app_updates::{self, ReleaseNotesPayload};
use crate::application::update_manager::{
    self, UpdateEventPayload, UpdateStatusSnapshot,
};
use crate::interface::dto::app_result::AppResult;

#[tauri::command]
pub async fn get_app_version(
    app: tauri::AppHandle,
) -> Result<AppResult<app_updates::AppVersionInfo>, String> {
    Ok(AppResult::ok(app_updates::current_version(&app)))
}

#[tauri::command]
pub async fn get_release_notes(
    app: tauri::AppHandle,
) -> Result<AppResult<ReleaseNotesPayload>, String> {
    Ok(AppResult::ok(app_updates::fallback_release_notes(&app)))
}

/// Reports whether an update is already downloaded (or in flight). Lets a
/// window that opened after the background check show the restart prompt too.
#[tauri::command]
pub async fn get_update_status(
    app: tauri::AppHandle,
) -> Result<AppResult<UpdateStatusSnapshot>, String> {
    Ok(AppResult::ok(update_manager::staged_snapshot(&app)))
}

/// Manual "check for updates": checks, downloads, and reports readiness in one
/// step. The UI keeps its existing three-state contract (available, up_to_date,
/// error) so the Help menu keeps working.
#[tauri::command]
pub async fn check_for_app_update(
    app: tauri::AppHandle,
) -> Result<AppResult<UpdateEventPayload>, String> {
    let current_version = app.package_info().version.to_string();

    match update_manager::check_and_stage(&app).await {
        Ok(Some(info)) => Ok(AppResult::ok(UpdateEventPayload {
            status: "available".to_string(),
            current_version: info.current_version,
            latest_version: Some(info.version),
            notes: info.notes,
            pub_date: info.pub_date,
            error: None,
        })),
        Ok(None) => Ok(AppResult::ok(UpdateEventPayload {
            status: "up_to_date".to_string(),
            current_version,
            latest_version: None,
            notes: None,
            pub_date: None,
            error: None,
        })),
        Err(error) => Ok(AppResult::ok(UpdateEventPayload {
            status: "error".to_string(),
            current_version,
            latest_version: None,
            notes: None,
            pub_date: None,
            error: Some(error),
        })),
    }
}

/// Installs the update that was already downloaded in the background.
#[tauri::command]
pub async fn install_app_update(app: tauri::AppHandle) -> Result<AppResult<bool>, String> {
    match update_manager::apply_staged(&app) {
        Ok(()) => Ok(AppResult::ok(true)),
        Err(error) => Ok(AppResult::err("UPDATE_INSTALL_FAILED", error)),
    }
}
