use sqlx::sqlite::SqlitePoolOptions;
use sqlx::SqlitePool;

use tauri_app_lib::infrastructure::database::migrations::run_migrations;
use tauri_app_lib::infrastructure::database::repositories::{
    ManualLogRepository, WeeklyTaskRepository,
};

async fn pool() -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .expect("create sqlite test pool");
    run_migrations(&pool).await.expect("run migrations");
    pool
}

#[tokio::test]
async fn deleting_a_manual_log_detaches_focus_sessions() {
    let pool = pool().await;

    sqlx::query(
        r#"
        INSERT INTO manual_logs (
            id, project_id, date, activity_type, summary, outcome, duration_minutes,
            follow_up, included_in_report, is_draft, created_at, updated_at
        ) VALUES ('log-1', NULL, '2026-08-13', 'development', 'Worked on sync',
                  NULL, 30, NULL, 1, 0, '2026-08-13T10:00:00Z', '2026-08-13T10:00:00Z')
        "#,
    )
    .execute(&pool)
    .await
    .expect("insert manual log");

    sqlx::query(
        r#"
        INSERT INTO focus_sessions (
            id, project_id, task_id, title, notes, status, started_at, ended_at,
            duration_minutes, manual_log_id, created_at, updated_at
        ) VALUES ('focus-1', NULL, NULL, 'Focus', NULL, 'completed',
                  '2026-08-13T10:00:00Z', '2026-08-13T10:30:00Z', 30, 'log-1',
                  '2026-08-13T10:00:00Z', '2026-08-13T10:30:00Z')
        "#,
    )
    .execute(&pool)
    .await
    .expect("insert focus session");

    let repository = ManualLogRepository::new(&pool);
    assert!(repository.delete("log-1").await.expect("delete log"));

    let linked: Option<String> =
        sqlx::query_scalar("SELECT manual_log_id FROM focus_sessions WHERE id = 'focus-1'")
            .fetch_one(&pool)
            .await
            .expect("read focus session");
    assert_eq!(linked, None);
}

#[tokio::test]
async fn deleting_a_task_detaches_plans_and_focus_sessions() {
    let pool = pool().await;

    sqlx::query(
        r#"
        INSERT INTO weekly_tasks (
            id, project_id, task_type, status, title, details, week_start_date,
            target_date, completed_at, priority, included_in_report, progress_percent,
            estimated_minutes, created_at, updated_at
        ) VALUES ('task-1', NULL, 'planned_work', 'todo', 'Ship grouping', NULL,
                  '2026-08-10', NULL, NULL, 'normal', 1, 0, 60,
                  '2026-08-10T08:00:00Z', '2026-08-10T08:00:00Z')
        "#,
    )
    .execute(&pool)
    .await
    .expect("insert task");

    sqlx::query(
        r#"
        INSERT INTO daily_plans (
            id, date, focus_goal_minutes, current_task_id, suggested_task_id,
            created_at, updated_at
        ) VALUES ('plan-1', '2026-08-13', 240, 'task-1', 'task-1',
                  '2026-08-13T08:00:00Z', '2026-08-13T08:00:00Z')
        "#,
    )
    .execute(&pool)
    .await
    .expect("insert daily plan");

    sqlx::query(
        r#"
        INSERT INTO daily_plan_items (
            id, daily_plan_id, rank, title, weekly_task_id, planned_minutes, status,
            created_at, updated_at
        ) VALUES ('item-1', 'plan-1', 0, 'Ship grouping', 'task-1', 60, 'todo',
                  '2026-08-13T08:00:00Z', '2026-08-13T08:00:00Z')
        "#,
    )
    .execute(&pool)
    .await
    .expect("insert daily plan item");

    sqlx::query(
        r#"
        INSERT INTO focus_sessions (
            id, project_id, task_id, title, notes, status, started_at, ended_at,
            duration_minutes, manual_log_id, created_at, updated_at
        ) VALUES ('focus-2', NULL, 'task-1', 'Focus', NULL, 'completed',
                  '2026-08-13T09:00:00Z', '2026-08-13T09:30:00Z', 30, NULL,
                  '2026-08-13T09:00:00Z', '2026-08-13T09:30:00Z')
        "#,
    )
    .execute(&pool)
    .await
    .expect("insert focus session");

    let repository = WeeklyTaskRepository::new(&pool);
    assert!(repository.delete("task-1").await.expect("delete task"));

    let (current, suggested): (Option<String>, Option<String>) =
        sqlx::query_as("SELECT current_task_id, suggested_task_id FROM daily_plans WHERE id = 'plan-1'")
            .fetch_one(&pool)
            .await
            .expect("read daily plan");
    assert_eq!(current, None);
    assert_eq!(suggested, None);

    let focus_task: Option<String> =
        sqlx::query_scalar("SELECT task_id FROM focus_sessions WHERE id = 'focus-2'")
            .fetch_one(&pool)
            .await
            .expect("read focus session");
    assert_eq!(focus_task, None);

    let plan_items: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM daily_plan_items WHERE weekly_task_id = 'task-1'")
            .fetch_one(&pool)
            .await
            .expect("count plan items");
    assert_eq!(plan_items, 0);
}

