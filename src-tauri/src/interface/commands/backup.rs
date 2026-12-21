use tauri::State;

use crate::application::backup::{BackupError, BackupResult, BackupService};
use crate::interface::dto::app_result::AppResult;
use crate::AppState;

#[tauri::command]
pub async fn create_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<AppResult<BackupResult>, String> {
    Ok(
        match BackupService::create(&app, state.database.pool()).await {
            Ok(result) => AppResult::ok(result),
            Err(BackupError::Validation(message)) => {
                AppResult::err("VALIDATION_ERROR", message)
            }
            Err(BackupError::Database(error)) => AppResult::err("DATABASE_ERROR", error.to_string()),
            Err(BackupError::Io(error)) => AppResult::err("IO_ERROR", error.to_string()),
        },
    )
}
