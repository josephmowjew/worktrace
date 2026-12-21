use std::fs;
use std::io::{BufReader, Read};
use std::path::{Component, Path, PathBuf};

use base64::Engine;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::domain::task_attachment::{
    CreateTaskAttachmentRecord, TaskAttachment, TaskAttachmentPreview, TaskAttachmentRecord,
    TaskAttachmentTextPreview,
};
use crate::infrastructure::database::repositories::{
    TaskAttachmentRepository, WeeklyTaskRepository,
};

const MAX_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_TASK: usize = 20;
const MAX_PREVIEW_BYTES: i64 = 2 * 1024 * 1024;
const MAX_TEXT_PREVIEW_BYTES: i64 = 512 * 1024;
const ALLOWED_ATTACHMENT_DESCRIPTION: &str =
    "PNG, JPG, WEBP, GIF, PDF, SQL, Markdown, text/code, CSV, JSON, YAML, Word, Excel, or PowerPoint";

pub struct TaskAttachmentService;

impl TaskAttachmentService {
    pub async fn list(
        repository: &TaskAttachmentRepository<'_>,
        task_id: &str,
    ) -> Result<Vec<TaskAttachment>, TaskAttachmentServiceError> {
        validate_id(task_id, "Task id")?;
        let attachments = repository
            .list_by_task(task_id)
            .await
            .map_err(TaskAttachmentServiceError::Database)?;
        Ok(attachments.into_iter().map(TaskAttachment::from).collect())
    }

    pub async fn add(
        app: &AppHandle,
        tasks: &WeeklyTaskRepository<'_>,
        repository: &TaskAttachmentRepository<'_>,
        task_id: &str,
        source_path: &str,
    ) -> Result<TaskAttachment, TaskAttachmentServiceError> {
        validate_id(task_id, "Task id")?;
        if tasks
            .find(task_id)
            .await
            .map_err(TaskAttachmentServiceError::Database)?
            .is_none()
        {
            return Err(TaskAttachmentServiceError::Validation(
                "Task was not found".to_string(),
            ));
        }

        let count = repository
            .count_by_task(task_id)
            .await
            .map_err(TaskAttachmentServiceError::Database)?;
        if count >= MAX_ATTACHMENTS_PER_TASK {
            return Err(TaskAttachmentServiceError::Validation(format!(
                "A task can have up to {MAX_ATTACHMENTS_PER_TASK} attachments"
            )));
        }

        let source = canonical_source(source_path)?;
        let metadata = fs::metadata(&source).map_err(TaskAttachmentServiceError::Io)?;
        if !metadata.is_file() {
            return Err(TaskAttachmentServiceError::Validation(
                "Attachment source must be a file".to_string(),
            ));
        }
        if metadata.len() > MAX_ATTACHMENT_BYTES {
            return Err(TaskAttachmentServiceError::Validation(
                "Attachment must be 25 MB or smaller".to_string(),
            ));
        }

        let original_name = source
            .file_name()
            .and_then(|name| name.to_str())
            .map(sanitize_display_name)
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "attachment".to_string());
        let extension = source
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.to_ascii_lowercase())
            .ok_or_else(|| {
                TaskAttachmentServiceError::Validation(format!(
                    "Attachment must be a {ALLOWED_ATTACHMENT_DESCRIPTION} file"
                ))
            })?;
        let mime_type = detect_mime_type(&source, &extension)?;
        let sha256 = hash_file(&source)?;
        let id = new_attachment_id();
        let stored_name = format!("{id}.{extension}");
        let storage_relative_path = safe_relative_path(task_id, &stored_name)?;
        let root = attachment_root(app)?;
        let destination = safe_storage_path(&root, &storage_relative_path)?;
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(TaskAttachmentServiceError::Io)?;
        }
        fs::copy(&source, &destination).map_err(TaskAttachmentServiceError::Io)?;

        let record = repository
            .create(CreateTaskAttachmentRecord {
                id,
                task_id: task_id.to_string(),
                original_name,
                stored_name,
                storage_relative_path,
                mime_type,
                extension,
                size_bytes: metadata.len() as i64,
                sha256,
                image_width: None,
                image_height: None,
            })
            .await
            .map_err(TaskAttachmentServiceError::Database)?;

        Ok(TaskAttachment::from(record))
    }

    pub async fn delete(
        app: &AppHandle,
        repository: &TaskAttachmentRepository<'_>,
        id: &str,
    ) -> Result<bool, TaskAttachmentServiceError> {
        validate_id(id, "Attachment id")?;
        let Some(record) = repository
            .find(id)
            .await
            .map_err(TaskAttachmentServiceError::Database)?
        else {
            return Ok(false);
        };
        let root = attachment_root(app)?;
        let path = safe_storage_path(&root, &record.storage_relative_path)?;
        let deleted = repository
            .delete(id)
            .await
            .map_err(TaskAttachmentServiceError::Database)?;
        if deleted && path.exists() {
            fs::remove_file(path).map_err(TaskAttachmentServiceError::Io)?;
        }
        Ok(deleted)
    }

    /// Removes the stored files for a task. Call this only after the task row
    /// has been deleted, so a failed delete never loses attachment files.
    pub fn delete_files_for_task(
        app: &AppHandle,
        task_id: &str,
    ) -> Result<(), TaskAttachmentServiceError> {
        validate_id(task_id, "Task id")?;
        let directory = attachment_root(app)?.join("tasks").join(task_id);
        if directory.exists() {
            fs::remove_dir_all(directory).map_err(TaskAttachmentServiceError::Io)?;
        }
        Ok(())
    }

    pub async fn open(
        app: &AppHandle,
        repository: &TaskAttachmentRepository<'_>,
        id: &str,
    ) -> Result<bool, TaskAttachmentServiceError> {
        let Some(record) = find_record(repository, id).await? else {
            return Ok(false);
        };
        let path = attachment_path(app, &record)?;
        app.opener()
            .open_path(path.to_string_lossy().to_string(), None::<&str>)
            .map_err(|error| TaskAttachmentServiceError::Validation(error.to_string()))?;
        Ok(true)
    }

    pub async fn text_preview(
        app: &AppHandle,
        repository: &TaskAttachmentRepository<'_>,
        id: &str,
    ) -> Result<Option<TaskAttachmentTextPreview>, TaskAttachmentServiceError> {
        let Some(record) = find_record(repository, id).await? else {
            return Ok(None);
        };
        if !is_text_preview_type(&record.extension) {
            return Ok(None);
        }
        let path = attachment_path(app, &record)?;
        let mut file = fs::File::open(path).map_err(TaskAttachmentServiceError::Io)?;
        let mut bytes = Vec::new();
        file.by_ref()
            .take((MAX_TEXT_PREVIEW_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(TaskAttachmentServiceError::Io)?;
        let truncated = bytes.len() as i64 > MAX_TEXT_PREVIEW_BYTES;
        if truncated {
            bytes.truncate(MAX_TEXT_PREVIEW_BYTES as usize);
        }
        let content = String::from_utf8(bytes).map_err(|_| {
            TaskAttachmentServiceError::Validation(
                "Attachment text preview is not valid UTF-8".to_string(),
            )
        })?;
        Ok(Some(TaskAttachmentTextPreview {
            id: record.id,
            content,
            mime_type: record.mime_type,
            truncated,
        }))
    }
    pub async fn preview(
        app: &AppHandle,
        repository: &TaskAttachmentRepository<'_>,
        id: &str,
    ) -> Result<Option<TaskAttachmentPreview>, TaskAttachmentServiceError> {
        let Some(record) = find_record(repository, id).await? else {
            return Ok(None);
        };
        if !record.mime_type.starts_with("image/") || record.size_bytes > MAX_PREVIEW_BYTES {
            return Ok(None);
        }
        let path = attachment_path(app, &record)?;
        let bytes = fs::read(path).map_err(TaskAttachmentServiceError::Io)?;
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(Some(TaskAttachmentPreview {
            id: record.id,
            data_url: format!("data:{};base64,{data}", record.mime_type),
            mime_type: record.mime_type,
        }))
    }
}

#[derive(Debug)]
pub enum TaskAttachmentServiceError {
    Validation(String),
    Database(sqlx::Error),
    Io(std::io::Error),
}

async fn find_record(
    repository: &TaskAttachmentRepository<'_>,
    id: &str,
) -> Result<Option<TaskAttachmentRecord>, TaskAttachmentServiceError> {
    validate_id(id, "Attachment id")?;
    repository
        .find(id)
        .await
        .map_err(TaskAttachmentServiceError::Database)
}

fn attachment_path(
    app: &AppHandle,
    record: &TaskAttachmentRecord,
) -> Result<PathBuf, TaskAttachmentServiceError> {
    let root = attachment_root(app)?;
    let path = safe_storage_path(&root, &record.storage_relative_path)?;
    if !path.exists() {
        return Err(TaskAttachmentServiceError::Validation(
            "Attachment file was not found".to_string(),
        ));
    }
    Ok(path)
}

fn attachment_root(app: &AppHandle) -> Result<PathBuf, TaskAttachmentServiceError> {
    app.path()
        .app_data_dir()
        .map(|path| path.join("attachments"))
        .map_err(|error| TaskAttachmentServiceError::Validation(error.to_string()))
}

fn canonical_source(path: &str) -> Result<PathBuf, TaskAttachmentServiceError> {
    if path.trim().is_empty() {
        return Err(TaskAttachmentServiceError::Validation(
            "Attachment path is required".to_string(),
        ));
    }
    fs::canonicalize(path).map_err(TaskAttachmentServiceError::Io)
}

fn safe_relative_path(
    task_id: &str,
    stored_name: &str,
) -> Result<String, TaskAttachmentServiceError> {
    validate_id(task_id, "Task id")?;
    if stored_name.contains('/') || stored_name.contains('\\') || stored_name.contains("..") {
        return Err(TaskAttachmentServiceError::Validation(
            "Invalid attachment filename".to_string(),
        ));
    }
    Ok(format!("tasks/{task_id}/{stored_name}"))
}

fn safe_storage_path(
    root: &Path,
    relative_path: &str,
) -> Result<PathBuf, TaskAttachmentServiceError> {
    let relative = Path::new(relative_path);
    if relative.is_absolute()
        || relative
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(TaskAttachmentServiceError::Validation(
            "Invalid attachment storage path".to_string(),
        ));
    }
    let root = root.to_path_buf();
    let path = root.join(relative);
    if !path.starts_with(&root) {
        return Err(TaskAttachmentServiceError::Validation(
            "Invalid attachment storage path".to_string(),
        ));
    }
    Ok(path)
}

fn detect_mime_type(path: &Path, extension: &str) -> Result<String, TaskAttachmentServiceError> {
    let mut buffer = [0_u8; 16];
    let mut file = fs::File::open(path).map_err(TaskAttachmentServiceError::Io)?;
    let read = file
        .read(&mut buffer)
        .map_err(TaskAttachmentServiceError::Io)?;
    let bytes = &buffer[..read];
    let mime_type = match extension {
        "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "image/png",
        "jpg" | "jpeg" if bytes.starts_with(b"\xff\xd8\xff") => "image/jpeg",
        "webp" if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" => {
            "image/webp"
        }
        "gif" if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => "image/gif",
        "pdf" if bytes.starts_with(b"%PDF-") => "application/pdf",
        "sql" => "application/sql",
        "md" | "markdown" => "text/markdown",
        "txt" | "log" => "text/plain",
        "csv" => "text/csv",
        "json" => "application/json",
        "yaml" | "yml" => "application/yaml",
        "xml" => "application/xml",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" | "cjs" => "text/javascript",
        "ts" | "tsx" => "text/typescript",
        "jsx" => "text/jsx",
        "rs" => "text/rust",
        "cs" => "text/x-csharp",
        "java" => "text/x-java-source",
        "py" => "text/x-python",
        "php" => "application/x-httpd-php",
        "rb" => "text/x-ruby",
        "go" => "text/x-go",
        "sh" | "bash" | "zsh" => "application/x-sh",
        "ps1" => "text/x-powershell",
        "bat" | "cmd" => "application/x-msdos-program",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => {
            return Err(TaskAttachmentServiceError::Validation(format!(
                "Attachment must be a {ALLOWED_ATTACHMENT_DESCRIPTION} file"
            )));
        }
    };
    Ok(mime_type.to_string())
}

fn is_text_preview_type(extension: &str) -> bool {
    matches!(
        extension,
        "sql"
            | "md"
            | "markdown"
            | "txt"
            | "log"
            | "csv"
            | "json"
            | "yaml"
            | "yml"
            | "xml"
            | "html"
            | "htm"
            | "css"
            | "js"
            | "mjs"
            | "cjs"
            | "ts"
            | "tsx"
            | "jsx"
            | "rs"
            | "cs"
            | "java"
            | "py"
            | "php"
            | "rb"
            | "go"
            | "sh"
            | "bash"
            | "zsh"
            | "ps1"
            | "bat"
            | "cmd"
    )
}
fn hash_file(path: &Path) -> Result<String, TaskAttachmentServiceError> {
    let file = fs::File::open(path).map_err(TaskAttachmentServiceError::Io)?;
    let mut reader = BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 8192];
    loop {
        let count = reader
            .read(&mut buffer)
            .map_err(TaskAttachmentServiceError::Io)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn sanitize_display_name(value: &str) -> String {
    value
        .chars()
        .filter(|ch| !ch.is_control() && *ch != '/' && *ch != '\\')
        .collect::<String>()
        .trim()
        .chars()
        .take(160)
        .collect()
}

fn validate_id(value: &str, label: &str) -> Result<(), TaskAttachmentServiceError> {
    if value.trim().is_empty()
        || value.contains('/')
        || value.contains('\\')
        || value.contains("..")
    {
        return Err(TaskAttachmentServiceError::Validation(format!(
            "{label} is invalid"
        )));
    }
    Ok(())
}

fn new_attachment_id() -> String {
    let random: u64 = rand::random();
    format!("task_attachment_{random:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_temp_file(extension: &str, bytes: &[u8]) -> tempfile::NamedTempFile {
        let mut file = tempfile::Builder::new()
            .suffix(&format!(".{extension}"))
            .tempfile()
            .expect("create temp file");
        file.write_all(bytes).expect("write temp file");
        file
    }

    #[test]
    fn detects_existing_binary_attachment_types_by_signature() {
        let png = write_temp_file("png", b"\x89PNG\r\n\x1a\nrest");
        let pdf = write_temp_file("pdf", b"%PDF-1.7 rest");

        assert_eq!(
            detect_mime_type(png.path(), "png").expect("png mime"),
            "image/png"
        );
        assert_eq!(
            detect_mime_type(pdf.path(), "pdf").expect("pdf mime"),
            "application/pdf"
        );
    }

    #[test]
    fn detects_work_asset_types_by_trusted_extension() {
        let cases = [
            ("sql", "SELECT * FROM tasks;", "application/sql"),
            ("md", "# Notes", "text/markdown"),
            ("txt", "plain notes", "text/plain"),
            ("csv", "a,b\n1,2", "text/csv"),
            ("json", "{\"ok\":true}", "application/json"),
            ("yaml", "ok: true", "application/yaml"),
            (
                "docx",
                "placeholder",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ),
            (
                "xlsx",
                "placeholder",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ),
            (
                "pptx",
                "placeholder",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            ),
        ];

        for (extension, contents, expected) in cases {
            let file = write_temp_file(extension, contents.as_bytes());
            assert_eq!(
                detect_mime_type(file.path(), extension).expect("mime"),
                expected,
                "extension {extension}"
            );
        }
    }

    #[test]
    fn sql_files_are_text_previewable_but_office_docs_are_not() {
        assert!(is_text_preview_type("sql"));
        assert!(is_text_preview_type("md"));
        assert!(is_text_preview_type("json"));
        assert!(!is_text_preview_type("docx"));
        assert!(!is_text_preview_type("pdf"));
    }
    #[test]
    fn rejects_unsupported_attachment_extensions() {
        let file = write_temp_file("exe", b"MZ");

        let error = detect_mime_type(file.path(), "exe").expect_err("unsupported type");

        assert!(
            matches!(error, TaskAttachmentServiceError::Validation(message) if message.contains("Attachment must be"))
        );
    }

    #[test]
    fn still_rejects_mismatched_binary_signatures() {
        let file = write_temp_file("pdf", b"not a pdf");

        let error = detect_mime_type(file.path(), "pdf").expect_err("bad signature");

        assert!(
            matches!(error, TaskAttachmentServiceError::Validation(message) if message.contains("Attachment must be"))
        );
    }
}
