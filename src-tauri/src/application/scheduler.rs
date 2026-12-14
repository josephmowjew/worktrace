use std::time::Duration;

use chrono::Local;
use tauri::{AppHandle, Emitter, Manager};
use tokio::time::{interval, Instant, MissedTickBehavior};

use crate::application::embeddings::EmbeddingIndexService;
use crate::application::git_sync::{GitSyncService, GitSyncServiceError};
use crate::application::priority_reminders::{PriorityReminderService, PriorityReminderServiceError};
use crate::application::sparc_force::SparcForceService;
use crate::domain::commit::SyncCommitsInput;
use crate::domain::priority_reminder::{PriorityReminder, RunPriorityReminderCheckInput};
use crate::infrastructure::database::repositories::{
    ActivityEmbeddingRepository, ActivityRepository, BackgroundJobRepository, CommitRepository,
    GitMetadataRepository, PriorityReminderRepository, ProjectRepository, SettingsRepository,
    SparcForceConnectionRepository,
};
use crate::AppState;

const TICK: Duration = Duration::from_secs(30);
const REPOSITORY_SYNC_INTERVAL: Duration = Duration::from_secs(5 * 60);
const SPARC_FORCE_SYNC_INTERVAL: Duration = Duration::from_secs(15 * 60);
const REMINDER_INTERVAL: Duration = Duration::from_secs(60);
const EMBEDDING_INTERVAL: Duration = Duration::from_secs(60);

/// Runs maintenance work even when no WorkTrace window is visible.
///
/// Webview timers stop when a page unmounts or the window is hidden to the
/// tray. This loop lives in the Tauri runtime and reuses the same application
/// services as the command handlers.
pub struct BackgroundScheduler;

impl BackgroundScheduler {
    pub fn start(app: AppHandle) {
        tauri::async_runtime::spawn(async move {
            let mut ticker = interval(TICK);
            ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);

            let mut last_repository_sync = Instant::now();
            let mut last_sparc_force_sync = Instant::now();
            // Run reminders and queued embedding work on the first tick.
            let mut last_reminders = Instant::now() - REMINDER_INTERVAL;
            let mut last_embeddings = Instant::now() - EMBEDDING_INTERVAL;

            loop {
                ticker.tick().await;

                if last_reminders.elapsed() >= REMINDER_INTERVAL {
                    last_reminders = Instant::now();
                    if let Err(error) = run_reminders(&app).await {
                        eprintln!("[scheduler] reminder check failed: {error}");
                    }
                }

                // One queued embedding job per minute keeps background work
                // bounded and leaves the database responsive.
                if last_embeddings.elapsed() >= EMBEDDING_INTERVAL {
                    last_embeddings = Instant::now();
                    if let Err(error) = run_embedding_jobs(&app).await {
                        eprintln!("[scheduler] embedding job failed: {error}");
                    }
                }

                if last_repository_sync.elapsed() >= REPOSITORY_SYNC_INTERVAL {
                    last_repository_sync = Instant::now();
                    if let Err(error) = run_repository_sync(&app).await {
                        eprintln!("[scheduler] repository sync failed: {error}");
                    }
                }

                if last_sparc_force_sync.elapsed() >= SPARC_FORCE_SYNC_INTERVAL {
                    last_sparc_force_sync = Instant::now();
                    if let Err(error) = run_sparc_force_sync(&app).await {
                        eprintln!("[scheduler] Sparc Force sync failed: {error}");
                    }
                }
            }
        });
    }
}

async fn run_reminders(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let settings_repository = SettingsRepository::new(state.database.pool());
    let settings = settings_repository
        .get()
        .await
        .map_err(|error| error.to_string())?;
    if !settings.priority_reminders_enabled {
        return Ok(());
    }

    let repository = PriorityReminderRepository::new(state.database.pool());
    let date = Local::now().date_naive().to_string();
    let reminders = PriorityReminderService::run_check(
        &repository,
        &settings,
        RunPriorityReminderCheckInput {
            date,
            now_time: None,
        },
    )
    .await
    .map_err(reminder_error)?;

    if reminders.is_empty() {
        return Ok(());
    }

    let _ = app.emit("scheduler://priority-reminders", &reminders);

    if settings.priority_reminder_desktop_enabled {
        let body = reminder_message(&reminders);
        if let Err(error) = show_desktop_notification(app, "Today focus reminder", &body) {
            eprintln!("[scheduler] desktop notification failed: {error}");
        }
    }

    Ok(())
}

fn reminder_message(reminders: &[PriorityReminder]) -> String {
    match reminders {
        [reminder] => reminder.title.clone(),
        _ => format!("{} top priorities still need attention.", reminders.len()),
    }
}

#[cfg(desktop)]
fn show_desktop_notification(app: &AppHandle, title: &str, body: &str) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;

    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

#[cfg(not(desktop))]
fn show_desktop_notification(_app: &AppHandle, _title: &str, _body: &str) -> Result<(), String> {
    Ok(())
}

async fn run_embedding_jobs(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let settings_repository = SettingsRepository::new(state.database.pool());
    let activity_repository = ActivityRepository::new(state.database.pool());
    let embedding_repository = ActivityEmbeddingRepository::new(state.database.pool());
    let job_repository = BackgroundJobRepository::new(state.database.pool());
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;

    let result = EmbeddingIndexService::run_background_jobs_once(
        &settings_repository,
        &activity_repository,
        &embedding_repository,
        &job_repository,
        &app_data_dir,
    )
    .await
    .map_err(|error| error.to_string())?;

    if result.processed > 0 {
        let _ = app.emit("scheduler://embeddings-updated", &result);
    }

    Ok(())
}

async fn run_repository_sync(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let Ok(_guard) = state.git_sync_lock.try_lock() else {
        // A manual sync is already running; skip this round.
        return Ok(());
    };

    let settings_repository = SettingsRepository::new(state.database.pool());
    let settings = settings_repository
        .get()
        .await
        .map_err(|error| error.to_string())?;
    if !developer_features_enabled(&settings) {
        return Ok(());
    }
    let project_repository = ProjectRepository::new(state.database.pool());
    let projects = project_repository
        .list_active()
        .await
        .map_err(|error| error.to_string())?;
    if !projects.iter().any(|project| {
        project
            .repo_path
            .as_deref()
            .is_some_and(|path| !path.trim().is_empty())
    }) {
        return Ok(());
    }

    let commit_repository = CommitRepository::new(state.database.pool());
    let git_metadata_repository = GitMetadataRepository::new(state.database.pool());
    let author_email = Some(settings.git_author_email).filter(|value| !value.trim().is_empty());
    let result = GitSyncService::sync(
        &project_repository,
        &commit_repository,
        &git_metadata_repository,
        SyncCommitsInput {
            from: None,
            to: None,
            author_email,
            project_ids: None,
            mode: None,
        },
    )
    .await
    .map_err(git_sync_error)?;

    if result.new_commits > 0 || result.updated_commits > 0 || !result.errors.is_empty() {
        let _ = app.emit("scheduler://repositories-synced", &result);
    }

    Ok(())
}

async fn run_sparc_force_sync(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let Ok(_guard) = state.sparc_force_auth_lock.try_lock() else {
        return Ok(());
    };

    let settings_repository = SettingsRepository::new(state.database.pool());
    let settings = settings_repository
        .get()
        .await
        .map_err(|error| error.to_string())?;
    if !developer_features_enabled(&settings) || !settings.sparc_force_addon_enabled {
        return Ok(());
    }

    let repository = SparcForceConnectionRepository::new(state.database.pool());
    if repository
        .get()
        .await
        .map_err(|error| error.to_string())?
        .is_none()
    {
        return Ok(());
    }

    let result = SparcForceService::sync(&repository)
        .await
        .map_err(|error| error.to_string())?;
    if result.cases_imported > 0
        || result.projects_imported > 0
        || result.tasks_imported > 0
    {
        let _ = app.emit("scheduler://sparc-force-synced", &result);
    }

    Ok(())
}


fn reminder_error(error: PriorityReminderServiceError) -> String {
    match error {
        PriorityReminderServiceError::Validation(message) => message,
        PriorityReminderServiceError::Database(error) => error.to_string(),
    }
}

fn git_sync_error(error: GitSyncServiceError) -> String {
    match error {
        GitSyncServiceError::Validation(message) => message,
        GitSyncServiceError::Database(error) => error.to_string(),
    }
}


fn developer_features_enabled(settings: &crate::domain::settings::Settings) -> bool {
    settings.experience_mode == "developer"
        || settings
            .enabled_features
            .iter()
            .any(|feature| feature == "activity")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reminder(title: &str) -> PriorityReminder {
        PriorityReminder {
            id: "reminder-1".to_string(),
            reminder_key: "daily_plan_item:item-1".to_string(),
            date: "2026-08-13".to_string(),
            daily_plan_item_id: "item-1".to_string(),
            checkpoint_time: "09:00".to_string(),
            title: title.to_string(),
            planned_minutes: Some(30),
            weekly_task_id: None,
            project_name: None,
            status: "shown".to_string(),
            snoozed_until: None,
            shown_at: Some("2026-08-13T09:00:00Z".to_string()),
            dismissed_at: None,
            created_at: "2026-08-13T09:00:00Z".to_string(),
            updated_at: "2026-08-13T09:00:00Z".to_string(),
        }
    }

    #[test]
    fn reminder_message_uses_the_title_for_a_single_item() {
        assert_eq!(
            reminder_message(&[reminder("Ship the report")]),
            "Ship the report"
        );
    }

    #[test]
    fn developer_features_follow_the_saved_experience() {
        let mut settings = crate::domain::settings::Settings::default();
        settings.experience_mode = "essentials".to_string();
        settings.enabled_features = Vec::new();
        assert!(!developer_features_enabled(&settings));

        settings.experience_mode = "developer".to_string();
        assert!(developer_features_enabled(&settings));

        settings.experience_mode = "essentials".to_string();
        settings.enabled_features = vec!["activity".to_string()];
        assert!(developer_features_enabled(&settings));
    }

    #[test]
    fn reminder_message_counts_multiple_items() {
        assert_eq!(
            reminder_message(&[reminder("One"), reminder("Two")]),
            "2 top priorities still need attention."
        );
    }
}
