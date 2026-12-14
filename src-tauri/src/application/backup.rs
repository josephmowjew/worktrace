use std::fmt::{Display, Formatter};
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sqlx::SqlitePool;
use tauri::{AppHandle, Manager};

use crate::infrastructure::database::repositories::SettingsRepository;

const BACKUP_FOLDER_PREFIX: &str = "worktrace-backup-";
const DATABASE_SNAPSHOT_NAME: &str = "worktrace.sqlite";
const ATTACHMENTS_FOLDER_NAME: &str = "attachments";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub path: String,
    pub created_at: String,
    pub database_bytes: u64,
    pub attachment_files: u64,
    pub attachment_bytes: u64,
}

pub struct BackupService;

impl BackupService {
    pub async fn create(
        app: &AppHandle,
        pool: &SqlitePool,
    ) -> Result<BackupResult, BackupError> {
        let settings = SettingsRepository::new(pool)
            .get()
            .await
            .map_err(BackupError::Database)?;
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|error| BackupError::Validation(error.to_string()))?;

        Self::create_with_location(pool, &settings, &app_data_dir).await
    }

    pub async fn create_with_location(
        pool: &SqlitePool,
        settings: &crate::domain::settings::Settings,
        app_data_dir: &Path,
    ) -> Result<BackupResult, BackupError> {
        if settings.backup_storage_mode == "online" {
            return Err(BackupError::Validation(
                "Online backup is not available yet. Choose a local backup folder.".to_string(),
            ));
        }

        let location = settings.backup_storage_location.trim();
        if location.is_empty() {
            return Err(BackupError::Validation(
                "Choose a backup folder before creating a backup.".to_string(),
            ));
        }

        let location = Path::new(location);
        if !location.is_dir() {
            return Err(BackupError::Validation(
                "The selected backup folder is unavailable.".to_string(),
            ));
        }

        let created_at = chrono::Local::now();
        let folder_name = format!(
            "{BACKUP_FOLDER_PREFIX}{}",
            created_at.format("%Y-%m-%d_%H%M%S")
        );
        let backup_dir = unique_backup_dir(location, &folder_name);
        fs::create_dir_all(&backup_dir).map_err(BackupError::Io)?;

        let snapshot_path = backup_dir.join(DATABASE_SNAPSHOT_NAME);
        let snapshot = snapshot_path.to_string_lossy().to_string();
        if let Err(error) = sqlx::query(&vacuum_into_statement(&snapshot))
            .execute(pool)
            .await
        {
            let _ = fs::remove_dir_all(&backup_dir);
            return Err(BackupError::Database(error));
        }

        let database_bytes = fs::metadata(&snapshot_path)
            .map(|metadata| metadata.len())
            .map_err(BackupError::Io)?;

        let attachment_source = app_data_dir.join(ATTACHMENTS_FOLDER_NAME);
        // Copying into a folder that lives inside the source would recurse forever.
        if attachment_source.exists() {
            let source = fs::canonicalize(&attachment_source).map_err(BackupError::Io)?;
            let target = fs::canonicalize(&backup_dir).map_err(BackupError::Io)?;
            if target.starts_with(&source) {
                let _ = fs::remove_dir_all(&backup_dir);
                return Err(BackupError::Validation(
                    "Choose a backup folder outside WorkTrace's attachment storage.".to_string(),
                ));
            }
        }
        let attachment_target = backup_dir.join(ATTACHMENTS_FOLDER_NAME);
        let copy_result = copy_directory(&attachment_source, &attachment_target);
        let (attachment_files, attachment_bytes) = match copy_result {
            Ok(counts) => counts,
            Err(error) => {
                let _ = fs::remove_dir_all(&backup_dir);
                return Err(error);
            }
        };

        Ok(BackupResult {
            path: backup_dir.to_string_lossy().to_string(),
            created_at: created_at.to_rfc3339(),
            database_bytes,
            attachment_files,
            attachment_bytes,
        })
    }
}

fn vacuum_into_statement(snapshot: &str) -> String {
    // SQLite expects a filename expression here; some bundled builds do not
    // accept a bound parameter for VACUUM INTO.
    format!("VACUUM INTO '{}'", snapshot.replace('\'', "''"))
}

fn unique_backup_dir(location: &Path, folder_name: &str) -> PathBuf {
    let mut candidate = location.join(folder_name);
    let mut suffix = 1;
    while candidate.exists() {
        candidate = location.join(format!("{folder_name}-{suffix}"));
        suffix += 1;
    }
    candidate
}

fn copy_directory(source: &Path, target: &Path) -> Result<(u64, u64), BackupError> {
    if !source.is_dir() {
        return Ok((0, 0));
    }

    fs::create_dir_all(target).map_err(BackupError::Io)?;
    let mut files = 0;
    let mut bytes = 0;
    copy_directory_contents(source, target, &mut files, &mut bytes)?;
    Ok((files, bytes))
}

fn copy_directory_contents(
    source: &Path,
    target: &Path,
    files: &mut u64,
    bytes: &mut u64,
) -> Result<(), BackupError> {
    for entry in fs::read_dir(source).map_err(BackupError::Io)? {
        let entry = entry.map_err(BackupError::Io)?;
        let file_type = entry.file_type().map_err(BackupError::Io)?;
        let destination = target.join(entry.file_name());
        if file_type.is_dir() {
            fs::create_dir_all(&destination).map_err(BackupError::Io)?;
            copy_directory_contents(&entry.path(), &destination, files, bytes)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &destination).map_err(BackupError::Io)?;
            *files += 1;
            *bytes += entry
                .metadata()
                .map_err(BackupError::Io)?
                .len();
        }
    }
    Ok(())
}

#[derive(Debug)]
pub enum BackupError {
    Validation(String),
    Database(sqlx::Error),
    Io(std::io::Error),
}

impl Display for BackupError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Validation(message) => write!(formatter, "{message}"),
            Self::Database(error) => write!(formatter, "backup database snapshot failed: {error}"),
            Self::Io(error) => write!(formatter, "backup files could not be written: {error}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    use super::*;
    use crate::domain::settings::Settings;
    use crate::infrastructure::database::migrations::run_migrations;

    #[tokio::test]
    async fn backup_copies_database_and_attachment_files() {
        let root = std::env::temp_dir().join(format!(
            "worktrace-backup-test-{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let app_data = root.join("app-data");
        let locations = root.join("backups");
        fs::create_dir_all(app_data.join("attachments").join("tasks").join("task-1"))
            .expect("create attachment folder");
        fs::create_dir_all(&locations).expect("create backup folder");
        fs::write(
            app_data
                .join("attachments")
                .join("tasks")
                .join("task-1")
                .join("note.txt"),
            b"attachment evidence",
        )
        .expect("write attachment");

        // VACUUM INTO needs a file-backed database; the app always uses one.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(root.join("source.sqlite"))
                    .create_if_missing(true),
            )
            .await
            .expect("create sqlite test pool");
        run_migrations(&pool).await.expect("run migrations");
        sqlx::query(
            r#"
            INSERT INTO manual_logs (
                id, project_id, date, activity_type, summary, outcome, duration_minutes,
                follow_up, included_in_report, is_draft, created_at, updated_at
            ) VALUES ('log-1', NULL, '2026-08-13', 'development', 'Backup me',
                      NULL, 30, NULL, 1, 0, '2026-08-13T10:00:00Z', '2026-08-13T10:00:00Z')
            "#,
        )
        .execute(&pool)
        .await
        .expect("insert manual log");

        let mut settings = Settings::default();
        settings.backup_storage_mode = "local".to_string();
        settings.backup_storage_location = locations.to_string_lossy().to_string();

        let result = BackupService::create_with_location(&pool, &settings, &app_data)
            .await
            .expect("create backup");
        let backup_dir = Path::new(&result.path);
        assert!(backup_dir.join("worktrace.sqlite").is_file());
        assert_eq!(result.attachment_files, 1);
        assert!(result.database_bytes > 0);
        assert!(backup_dir
            .join("attachments")
            .join("tasks")
            .join("task-1")
            .join("note.txt")
            .is_file());

        let snapshot = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new().filename(backup_dir.join("worktrace.sqlite")),
            )
            .await
            .expect("open backup snapshot");
        let logs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM manual_logs")
            .fetch_one(&snapshot)
            .await
            .expect("count backed up logs");
        assert_eq!(logs, 1);

        let _ = fs::remove_dir_all(&root);
    }
}

#[cfg(test)]
mod guard_tests {
    use std::fs;

    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    use super::*;
    use crate::domain::settings::Settings;
    use crate::infrastructure::database::migrations::run_migrations;

    #[tokio::test]
    async fn refuses_a_backup_folder_inside_attachment_storage() {
        let root = std::env::temp_dir().join(format!(
            "worktrace-backup-guard-test-{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let app_data = root.join("app-data");
        let attachments = app_data.join("attachments");
        fs::create_dir_all(&attachments).expect("create attachment folder");
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(root.join("source.sqlite"))
                    .create_if_missing(true),
            )
            .await
            .expect("create sqlite test pool");
        run_migrations(&pool).await.expect("run migrations");

        let mut settings = Settings::default();
        settings.backup_storage_mode = "local".to_string();
        settings.backup_storage_location = attachments.to_string_lossy().to_string();

        let error = BackupService::create_with_location(&pool, &settings, &app_data)
            .await
            .expect_err("backup inside attachments should be rejected");
        assert!(matches!(error, BackupError::Validation(_)));
        let _ = fs::remove_dir_all(&root);
    }
}
