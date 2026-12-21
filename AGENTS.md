# AGENTS.md

Guidance for coding agents working in this repository.

## Product Context

WorkTrace is a local-first Tauri desktop app for developer productivity and weekly reporting. It tracks projects, workspaces, commits, manual logs, weekly tasks, daily plans, focus sessions, calendar context, and imported Sparc Force data, then helps produce weekly reports.

Treat privacy as a core product constraint. Local data should stay local unless the user explicitly configures an integration.

## Architecture

- `src/` contains the React frontend.
- `src/app/App.tsx` defines the main routes and the `/widget` route.
- `src/app/providers.tsx` wires React Query, React Router, speech, toasts, and report workspace state.
- `src/lib/api/client.ts` is the shared Tauri command wrapper. Frontend code should call backend commands through typed helpers in `src/lib/api/*`.
- `src/types/*` contains TypeScript domain and API types.
- `src-tauri/src/interface/commands/*` contains Tauri command handlers and maps app errors into command results.
- `src-tauri/src/application/*` contains use-case logic and external integration behavior.
- `src-tauri/src/domain/*` contains Rust domain models.
- `src-tauri/src/infrastructure/*` contains SQLite repositories, filesystem scanning, and Git parsing/scanning.
- `src-tauri/src/infrastructure/database/migrations.rs` owns schema creation and additive migrations.

## Development Rules

- Prefer existing patterns over new abstractions.
- Keep command names, TypeScript API helpers, Rust DTOs, and frontend types in sync.
- Do not bypass `callCommand` for Tauri invokes.
- Do not put substantial business logic in React components when it belongs in Rust application services.
- Do not put UI-specific formatting in Rust unless the backend is intentionally returning report text.
- Preserve the browser-only guard in `callCommand`; native data features are expected to require Tauri.
- Store secrets through the OS keyring, following existing GitHub, Sparc Force, AI provider, and voice patterns.
- Keep network integrations user-configured and disconnectable.
- Avoid destructive Git or filesystem behavior unless the user explicitly requested it.

## Commit Hygiene

WorkTrace uses Git history as product data for activity grouping and weekly reports. Commits should be written for future grouping, not only for source control.

- Prefer one coherent work item per commit. Avoid mixing unrelated product areas, release chores, and refactors in one commit.
- Use Conventional Commit style with a meaningful scope when possible: `feat(reports): add grouped activity rendering`.
- Choose scopes that describe the product or technical area, such as `activity`, `reports`, `weekly-plan`, `settings`, `sync`, `sparc-force`, `updater`, `calendar`, or `backup`.
- Use the subject to state the user-visible or architectural outcome, not just the files changed.
- Add a short body for multi-file commits with 2-5 bullets describing the main behaviors changed. WorkTrace can use those bullets as evidence for polished report items.
- Split follow-up chores into their own commits when they are a distinct workstream, for example tests, docs, release packaging, or icon/manifest updates.
- For cross-repository work, keep the same scope or branch theme across related API and frontend commits so WorkTrace can group them together.
- Avoid vague subjects like `updates`, `fix stuff`, `changes`, or `WIP`. If a temporary commit is unavoidable, squash or rename it before it becomes report input.

Good examples:

```text
feat(activity): group related commits into editable work items
fix(updater): publish signed Windows artifact in latest manifest
docs(readme): clarify local-first AI provider behavior
```

## Release And Updater Process

Read `Guide/release-process.md` before preparing or publishing a WorkTrace release, changing updater assets, editing `latest.json`, or troubleshooting the in-app What's New surface.

- Keep release packaging as a distinct work item when possible.
- Use the repo wrapper scripts on this Windows host: `npm run build`, `npm run tauri:test`, and `npm run tauri:build`.
- Keep `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `CHANGELOG.md`, and `latest.json` in sync for releases.
- Verify the installed/bundled What's New resource path, not only the GitHub release page or source-tree changelog.

## Smart Grouping And Git Sync

Smart Activity Grouping depends on local Git evidence. Treat sync performance and evidence correctness as product quality, not implementation detail.

- Read `Guide/smart-activity-grouping.md` before changing grouping, title synthesis, evidence collection, reports, or Smart Organize behavior.
- Read `Guide/openai-ai-integration-for-smart-grouping.md` before adding AI, embeddings, provider settings, or online model behavior to grouping/reporting.
- Normal sync should be incremental by default. Use stored Git cursors/high-water marks to scan only commits added since the last known ref/worktree/head.
- Keep Full Sync as an explicit repair/rebuild path. Do not make everyday buttons rebuild all commit evidence unless the user clearly asked for a full refresh.
- Do not advance global sync cursors from a date-limited operation, such as Smart Organize for one week. Range scans can use cached evidence, but cursor updates should represent unbounded repository sync.
- Preserve raw commits and report-inclusion flags. Sync and grouping should reference evidence, not rewrite source activity semantics.
- File evidence must be keyed by real commit hashes. Reject malformed hashes before writing `commit_file_changes` or `commit_diff_snippets`.
- Prefer incremental evidence replacement for specific commit hashes. Only delete/rebuild all project evidence in Full Sync or a deliberate repair migration.
- Keep expensive Git work bounded. Avoid per-file `git show` loops for already-synced commits, skip generated/vendor/lockfile content where possible, and surface slow projects in sync results.
- Smart Organize should be progressive: use cached/incremental evidence, show deterministic groups quickly, and move embeddings/evidence repair/group refinement into background jobs when possible.
- Background jobs should be idempotent and retry-safe. They should not block normal sync, timeline loading, or the first Smart Organize result.
- Embeddings are optional support for semantic grouping/search. They should not be required for deterministic grouping, and full diffs should stay local unless an explicit privacy-gated integration allows otherwise.
- Online AI may polish or explain after deterministic grouping, but it must not decide core group membership in the foreground path.
- Generated group titles should be evidence-backed and conservative. Prefer user title memory, task/source titles, strong branch phrases, product-domain commit phrases, and dominant modules over generic folders or vague commit wording.

## Frontend Conventions

- Use React Query for async command data and cache invalidation.
- Keep route-level screens in `src/pages`.
- Keep reusable UI in `src/components/ui`, layout in `src/components/layout`, and feature-specific components in their feature folder.
- Use lucide-react icons where an icon is needed.
- Keep UI dense and practical. WorkTrace is an operational desktop tool, not a marketing site.
- Make sure browser-only UI work does not assume Tauri data commands will succeed.
- Forms, modals, command palettes, dropdowns, date pickers, and other dismissible pop-up surfaces should close on `Escape`. Use the shared `useEscapeKey` hook instead of adding one-off keydown listeners.

## Backend Conventions

- Command handlers should stay thin: validate/shape input, call application or repository logic, and return `AppResult`.
- Use repositories for database access. Keep SQL in the database infrastructure layer unless a query is tightly command-specific and already follows local patterns.
- Prefer additive SQLite migrations. Existing migrations often use idempotent `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and tolerant `ALTER TABLE ... ADD COLUMN`.
- Keep Rust domain models serializable when they cross the Tauri boundary.
- When adding a new command, register it in `src-tauri/src/interface/commands/mod.rs` and add a typed frontend helper.

## Verification

Use these checks when relevant:

```powershell
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

For native workflow changes, smoke test through:

```powershell
npm run tauri:dev
```

`npm run dev` starts only the Vite frontend. It is useful for UI work but does not provide SQLite, Git sync, native dialogs, or keyring-backed commands.

## File Hygiene

- Do not revert user changes.
- Ignore unrelated dirty files unless they affect the requested work.
- Keep generated logs, local settings exports, `dist/`, and dependency folders out of intentional edits.
- Use focused edits and avoid broad formatting churn.
