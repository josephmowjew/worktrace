use crate::domain::git_metadata::{GitRef, GitWorktree, ProjectGitFocus, SaveProjectGitFocusInput};
use crate::domain::project::{CreateProjectInput, Project, UpdateProjectInput};
use crate::infrastructure::database::repositories::{GitMetadataRepository, ProjectRepository};
use crate::infrastructure::git::branches::{list_branches, GitBranch};
use crate::infrastructure::git::runner;

pub struct ProjectService;

impl ProjectService {
    pub async fn list(repository: &ProjectRepository<'_>) -> Result<Vec<Project>, sqlx::Error> {
        repository.list().await
    }

    pub async fn list_git_branches(
        repository: &ProjectRepository<'_>,
        git_metadata_repository: &GitMetadataRepository<'_>,
        project_id: &str,
    ) -> Result<Vec<GitBranch>, ProjectServiceError> {
        let project = load_project(repository, project_id).await?;

        let stored_refs = git_metadata_repository
            .list_refs(project_id)
            .await
            .map_err(ProjectServiceError::Database)?;
        if !stored_refs.is_empty() {
            return Ok(stored_refs
                .into_iter()
                .map(|git_ref| GitBranch {
                    name: git_ref.name,
                    kind: match git_ref.kind {
                        crate::domain::git_metadata::GitRefKind::Local => {
                            crate::infrastructure::git::branches::GitBranchKind::Local
                        }
                        crate::domain::git_metadata::GitRefKind::Remote => {
                            crate::infrastructure::git::branches::GitBranchKind::Remote
                        }
                    },
                    is_current: git_ref.is_current,
                })
                .collect());
        }

        let Some(repo_path) = project.repo_path.filter(|path| !path.trim().is_empty()) else {
            return Err(ProjectServiceError::Validation(
                "This project has no local repository path configured.".to_string(),
            ));
        };

        list_branches(&repo_path).map_err(|error| {
            ProjectServiceError::Validation(format!("Unable to list Git branches: {error}"))
        })
    }

    pub async fn list_git_refs(
        repository: &ProjectRepository<'_>,
        git_metadata_repository: &GitMetadataRepository<'_>,
        project_id: &str,
    ) -> Result<Vec<GitRef>, ProjectServiceError> {
        load_project(repository, project_id).await?;
        git_metadata_repository
            .list_refs(project_id)
            .await
            .map_err(ProjectServiceError::Database)
    }

    pub async fn list_git_worktrees(
        repository: &ProjectRepository<'_>,
        git_metadata_repository: &GitMetadataRepository<'_>,
        project_id: &str,
    ) -> Result<Vec<GitWorktree>, ProjectServiceError> {
        load_project(repository, project_id).await?;
        git_metadata_repository
            .list_worktrees(project_id)
            .await
            .map_err(ProjectServiceError::Database)
    }

    pub async fn get_project_git_focus(
        repository: &ProjectRepository<'_>,
        git_metadata_repository: &GitMetadataRepository<'_>,
        project_id: &str,
    ) -> Result<ProjectGitFocus, ProjectServiceError> {
        load_project(repository, project_id).await?;
        git_metadata_repository
            .get_project_focus(project_id)
            .await
            .map_err(ProjectServiceError::Database)
    }

    pub async fn save_project_git_focus(
        repository: &ProjectRepository<'_>,
        git_metadata_repository: &GitMetadataRepository<'_>,
        input: SaveProjectGitFocusInput,
    ) -> Result<ProjectGitFocus, ProjectServiceError> {
        load_project(repository, &input.project_id).await?;
        git_metadata_repository
            .save_project_focus(input)
            .await
            .map_err(ProjectServiceError::Database)
    }

    pub async fn create(
        repository: &ProjectRepository<'_>,
        input: CreateProjectInput,
    ) -> Result<Project, ProjectServiceError> {
        if input.name.trim().is_empty() {
            return Err(ProjectServiceError::Validation(
                "Project name is required".to_string(),
            ));
        }

        repository
            .create(apply_github_remote_defaults(input))
            .await
            .map_err(ProjectServiceError::Database)
    }

    pub async fn update(
        repository: &ProjectRepository<'_>,
        id: &str,
        mut input: UpdateProjectInput,
    ) -> Result<Option<Project>, ProjectServiceError> {
        validate_status(input.status.as_deref())?;
        if input
            .github_url
            .as_deref()
            .unwrap_or_default()
            .trim()
            .is_empty()
        {
            if let Some(repo_path) = input.repo_path.as_deref() {
                input.github_url = detect_github_remote(repo_path);
            }
        }
        repository
            .update(id, input)
            .await
            .map_err(ProjectServiceError::Database)
    }

    pub async fn archive(
        repository: &ProjectRepository<'_>,
        id: &str,
    ) -> Result<Option<Project>, sqlx::Error> {
        repository.archive(id).await
    }

    pub fn validate_repo_path(path: &str) -> bool {
        crate::infrastructure::filesystem::repo_paths::looks_like_git_repository(path)
    }
}

fn apply_github_remote_defaults(mut input: CreateProjectInput) -> CreateProjectInput {
    if input
        .github_url
        .as_deref()
        .unwrap_or_default()
        .trim()
        .is_empty()
    {
        if let Some(repo_path) = input.repo_path.as_deref() {
            input.github_url = detect_github_remote(repo_path);
        }
    }
    input
}

fn detect_github_remote(repo_path: &str) -> Option<String> {
    git_stdout(repo_path, &["remote", "get-url", "--push", "origin"])
        .or_else(|| git_stdout(repo_path, &["remote", "get-url", "origin"]))
        .and_then(|url| normalize_github_url(&url))
}

fn git_stdout(repo_path: &str, args: &[&str]) -> Option<String> {
    let output = runner::run_git(repo_path, args).ok()?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!value.is_empty()).then_some(value)
}

fn normalize_github_url(value: &str) -> Option<String> {
    let trimmed = value.trim().trim_end_matches(".git");
    let path = trimmed
        .strip_prefix("https://github.com/")
        .or_else(|| trimmed.strip_prefix("http://github.com/"))
        .or_else(|| trimmed.strip_prefix("git@github.com:"))?;
    let parts = path.split('/').collect::<Vec<_>>();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
        return None;
    }
    Some(format!("https://github.com/{}/{}", parts[0], parts[1]))
}

pub enum ProjectServiceError {
    Validation(String),
    Database(sqlx::Error),
}

fn validate_status(status: Option<&str>) -> Result<(), ProjectServiceError> {
    match status {
        None | Some("active") | Some("archived") => Ok(()),
        Some(_) => Err(ProjectServiceError::Validation(
            "Project status must be active or archived".to_string(),
        )),
    }
}

async fn load_project(
    repository: &ProjectRepository<'_>,
    project_id: &str,
) -> Result<Project, ProjectServiceError> {
    repository
        .find(project_id)
        .await
        .map_err(ProjectServiceError::Database)?
        .ok_or_else(|| ProjectServiceError::Validation("Project was not found".to_string()))
}
