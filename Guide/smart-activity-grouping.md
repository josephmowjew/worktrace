# Smart Activity Grouping

This document describes how WorkTrace turns raw activity, especially Git commits, into editable work items for the Activity Timeline and reports.

The goal is not to hide Git history. The goal is to compress noisy evidence into report-ready work items while keeping every raw commit available for inspection.

## Product Goal

Weekly reports should read like this:

```text
Sparc Force - Improve Contract Attachments and Campaign Invite Tracking

Improved contract attachment handling, renewal note parsing, and campaign invite delivery metrics.
```

not like this:

```text
feat: Implement document deletion functionality in contract management
feat: Enhance RenewalTimelineView with document handling and renewal notes parsing
feat: Refactor attachment handling across multiple components
feat: Update CampaignInvitesTable and campaignInvite service...
```

Smart grouping exists to produce a small set of useful work items from a larger set of commits, tasks, and logs.

## Core Principles

- Local-first: grouping, title synthesis, correction memory, native embeddings, and evidence storage are local by default.
- Evidence-backed: groups reference source activity; they do not rewrite commits or manual logs.
- Deterministic first: clustering and title synthesis must work without AI.
- Progressive: Smart Organize should return useful groups quickly, then refine expensive semantic signals in the background.
- User-editable: users can rename groups, edit summaries, include/exclude groups, and lock reviewed work.
- Privacy-gated AI: online AI can polish or enrich later, but only after explicit configuration and privacy acknowledgement.
- Report-oriented: the output optimizes for human-readable weekly work items, not exhaustive generated buckets.

## High-Level Pipeline

```text
Git sync
  -> commit and file evidence
  -> evidence nodes
  -> candidate blocking
  -> edge scoring
  -> graph clustering
  -> quality filtering
  -> durable activity groups
  -> deterministic title and summary synthesis
  -> Activity Timeline and reports

Background jobs
  -> embedding refresh
  -> evidence repair
  -> semantic/group refinement
```

## Foreground User Flow

The normal Activity Timeline path is intentionally fast.

1. User clicks `Smart Organize`.
2. WorkTrace runs an incremental Git cursor check for the selected project/range.
3. Unchanged projects are skipped immediately.
4. Existing local evidence is used to build deterministic groups.
5. The UI shows grouped work items as soon as deterministic grouping finishes.
6. Embedding refresh and semantic refinement are queued as background work.
7. The timeline shows a small status such as `Refining semantic matches in background`.

Smart Organize should not block on model downloads, embedding generation, or broad evidence rebuilds.

## Sync Model

Normal sync is incremental. Full sync is explicit repair/rebuild behavior.

Important rules:

- Store cursors per project source: ref, worktree, or head.
- Compare the current source head with the previous synced head.
- Scan only `old_head..new_head` when the old head is an ancestor.
- If a cursor is missing, do a bounded first scan using the requested filters.
- If a ref was rebased or force-pushed, run a bounded fallback rescan for that source.
- Deleted refs/worktrees become stale; historical activity is not hard-deleted.
- Date-limited Smart Organize scans must not advance global unbounded cursors.
- Full Sync can rebuild complete commit and evidence data and update cursors.

Current sync state tables:

- `project_git_sync_state`
- `project_git_sync_cursors`

## Evidence Storage

### `activity_groups`

Durable work items.

Key fields:

- `title`: editable timeline title.
- `summary`: concise timeline summary.
- `report_summary`: preferred report text.
- `project_id`: optional project owner; cross-project groups can be `NULL`.
- `start_date` / `end_date`: covered range.
- `source`: usually `local_rule` for deterministic groups.
- `confidence`: numeric grouping confidence.
- `confidence_label`: `strong`, `likely`, or `needs_review`.
- `included_in_report`: report inclusion control.
- `fingerprint`: stable identity based on evidence item ids.
- `algorithm_version`: grouping algorithm version.
- `rationale_json`: user-readable grouping reasons.
- `locked`: protects verified groups.
- `user_edited_at`: protects user-edited groups from refresh overwrite.
- `review_status`: `draft`, `reviewed`, or `needs_review`.

### `activity_group_items`

Links a group to evidence.

Current production evidence is mostly commits:

- `source_type`: usually `commit`.
- `source_id`: activity item id.
- `occurred_at`: ordering timestamp.
- `summary_snapshot`: stable display text.

### Git Evidence Tables

`commit_file_changes` stores:

- real 40-character commit hash
- path and old path
- change kind
- additions and deletions
- language
- top-level directory
- flags: test, docs, config, migration, generated

`commit_diff_snippets` stores bounded local patch snippets. Generated/vendor/lockfile content should be skipped where detectable.

Malformed hashes must never be inserted into evidence tables. Invalid evidence can make grouping collapse into weak branch/time/message matching.

### Background Jobs

`background_jobs` stores expensive post-sync work:

- `embedding_refresh`
- `evidence_repair`
- `group_refine`

Jobs are idempotent and low-concurrency. They should not block normal sync or Smart Organize.

## Evidence Nodes

Each commit becomes an internal evidence node.

Node features include:

- original `ActivityItem`
- file changes
- diff snippets
- optional embedding vector
- normalized text tokens
- path tokens
- module tokens
- branch/ref/issue tokens
- change type tokens

Future versions should promote manual logs, weekly tasks, daily plan items, focus sessions, report notes, and imported Sparc Force records into first-class evidence nodes instead of using them mostly as supporting context.

## Candidate Blocking

Large ranges should not use all-pairs scoring across unrelated evidence.

Before scoring an edge, WorkTrace checks whether two nodes are plausible candidates:

- same project family and close temporal window
- shared feature branch, issue, or source link
- shared module/path token
- strong temporal neighborhood
- meaningful lexical overlap

Full pairwise scoring is still acceptable for small ranges and tests. Candidate blocking is a speed optimization that should preserve cluster quality for realistic weekly data.

## Edge Scoring

The grouping graph uses weighted evidence edges.

When embeddings are available:

| Signal | Weight |
| --- | ---: |
| File/module similarity | 0.22 |
| Temporal proximity | 0.18 |
| Branch/issue anchor | 0.14 |
| Lexical similarity | 0.10 |
| Semantic embedding similarity | 0.16 |
| Project family compatibility | 0.08 |
| Source-link/task similarity | 0.07 |
| Change-type similarity | 0.05 |

When embeddings are unavailable:

| Signal | Weight |
| --- | ---: |
| File/module similarity | 0.25 |
| Temporal proximity | 0.20 |
| Branch/issue anchor | 0.15 |
| Lexical similarity | 0.15 |
| Project family compatibility | 0.10 |
| Source-link/task similarity | 0.10 |
| Change-type similarity | 0.05 |

Guardrails:

- Project family is compatibility, not grouping evidence by itself.
- Temporal proximity alone should not group unrelated commits.
- Default refs such as `main`, `master`, `origin/main`, `origin/master`, and `HEAD` should not act as feature anchors.
- Generated-only churn is penalized.
- Release/config mixing is penalized when unrelated.
- Broad commits can support a group, but should not dominate titles.

Accepted edges form connected components.

## Clustering And Merge Pass

The clustering pass:

1. Sorts nodes by time.
2. Scores plausible candidate pairs.
3. Unions nodes connected by accepted edges.
4. Runs a theme merge pass to merge small related components.
5. Converts components into group drafts.
6. Filters weak singletons.
7. Applies compression targets for larger ranges.

The theme merge pass can merge components that share:

- normalized branch phrase
- issue token
- source-link/task anchor
- project family plus nearby module overlap
- repeated product terms across nearby commits

## Singleton Handling

Not every commit deserves a generated group.

The quality pass distinguishes:

- `work_item`: 2+ commits with enough shared evidence.
- `singleton_candidate`: one commit with strong branch/module/task/release evidence.
- `ungrouped_commit`: one weak commit that remains a raw commit.

Weak singletons are not persisted as activity groups by default. This prevents fake output such as `36 work items from 36 commits`.

## Compression Target

For ranges with at least 8 commits, generated work items should usually be meaningfully fewer than the commit count.

Default target:

```text
generated work items <= 40-60% of commit count
```

This is intentionally conservative. It is better to leave weak commits raw than to create polished-looking but untrustworthy work items.

## Title And Summary Synthesis

After clustering, WorkTrace generates a deterministic narrative.

Title format:

```text
{Project} - {Action} {Feature/Module}
```

Good examples:

```text
WorkTrace - Prepare Signed Windows Updater Release
Sparc Force - Improve Contract Attachments and Campaign Invite Tracking
SPARC-FORCE-API - Add Global Dashboard Scope Filters
```

Title source priority:

1. User correction memory.
2. Explicit task/Sparc Force/imported source title.
3. High-confidence branch phrase, only when most commits share it.
4. Strong commit subject noun phrase.
5. Product/module phrase from paths, filenames, branches, and snippets.
6. Conservative fallback.

Action inference rules:

- `Tested` only when test evidence is dominant.
- `Documented` only when docs/readme evidence is dominant.
- `Configured` only when settings/config are the actual outcome.
- Release/updater/signing/version/changelog clusters can become `Prepared ... Release`.
- `Updated` is a fallback, not a preferred action.

Generic terms should not dominate titles:

```text
feature, feat, chore, bugfix, hotfix, release, public, assets, static,
dist, tauri, src-tauri, vite, config, manifest, package, lock, api,
core, interfaces, project, page, work
```

Summaries should be concise deterministic sentences, not raw commit bullet dumps.

Report rendering should prefer:

1. `group.report_summary`
2. `group.summary`
3. group title fallback

## Title Narrative Metadata

Title synthesis has a companion narrative model.

`activity_group_narratives` stores:

- selected title
- summary and report summary
- title confidence
- title quality label
- naming strategy
- classification JSON
- candidates JSON
- rationale JSON
- rejected terms
- algorithm version

`activity_group_title_events` and `activity_group_title_vocabulary` track local feedback and project vocabulary.

This metadata lets the UI show `Why named this?`, candidate alternatives, and title quality warnings without overloading the main timeline.

## User Correction Memory

When a user renames a group or edits its report summary, WorkTrace stores a local correction.

Future groups can reuse that wording only when evidence similarity is strong.

Similarity considers:

- project family
- branch phrase
- issue tokens
- module/path terms
- diff terms
- source titles
- commit subject terms

Safety rules:

- Do not apply memory across unrelated work.
- Do not overwrite locked groups.
- Do not overwrite user-edited groups during refresh.
- Keep correction memory local.

## Embeddings

Embeddings are optional semantic support, not the source of truth.

Supported providers:

- `native_local`: Rust backend local model through `fastembed`.
- `local_endpoint`: user-configured local HTTP endpoint.
- `openai_compatible`: online compatible endpoint, explicitly enabled and privacy-gated.

Uses:

- semantic edge score during grouping when vectors already exist
- semantic activity search
- future semantic title label suggestions

Non-uses:

- embeddings should not be required for grouping
- embeddings should not overrule strong Git/file/task contradictions
- embeddings should not directly write final titles

Online payload rules:

- no full raw diffs unless a future permission explicitly allows it
- use bounded summaries, commit subjects, path/module terms, and task/log titles
- require user configuration and privacy acknowledgement

## Semantic Search

Timeline search works in layers:

1. Exact text matching remains first.
2. Existing vectors are used when available.
3. Missing indexing can be queued in the background.

Semantic-only matches can appear above a similarity threshold and should be labeled simply as `Semantic match`.

## Timeline Behavior

The timeline displays:

- work item group cards for grouped commits
- raw commit cards for commits not included in any visible group
- manual logs/tasks as independent entries

Group cards should show:

- title
- summary
- project
- evidence count
- confidence label
- title quality label when useful
- report inclusion badge
- expandable evidence
- `Why grouped?`
- optional `Why named this?`

Grouped commits should not duplicate as raw commit cards in the same view.

## Report Behavior

Reports use grouped work items before raw commits.

Rules:

- Included groups render as work items.
- Child commits are supporting evidence, not separate report bullets.
- Raw ungrouped commits can appear only when individually report-ready.
- Weak title confidence should warn/review first, but should not automatically change report inclusion yet.

## Public Commands

Grouping:

- `list_activity_groups`
- `suggest_activity_groups`
- `preview_activity_group_suggestions`
- `refresh_activity_group_suggestions`
- `create_activity_group`
- `update_activity_group`
- `delete_activity_group`
- `replace_activity_group_items`
- `list_grouping_evidence`
- `merge_activity_groups`
- `split_activity_group`
- `move_activity_group_item`
- `lock_activity_group`
- `reset_activity_group`

Title narrative:

- `preview_activity_group_title`
- `regenerate_activity_group_title`
- `select_activity_group_title_candidate`
- `record_activity_group_title_feedback`

Embeddings/background:

- `get_embedding_status`
- `test_embedding_provider`
- `connect_embedding_provider`
- `disconnect_embedding_provider`
- `refresh_activity_embeddings`
- `queue_activity_embedding_refresh`
- `get_background_job_status`
- `run_background_jobs_once`
- `semantic_activity_search`

Sync:

- `sync_commits` with modes `auto`, `full`, and `evidence_repair`

## Quality Checklist

Use this checklist after a Smart Organize run:

- Work item count is meaningfully smaller than commit count.
- Weak commits remain raw instead of fake group cards.
- Titles describe outcomes, not folders.
- Titles avoid generic terms such as `tauri`, `public`, `api`, and `feature`.
- Summaries read like report bullets.
- Expandable evidence explains why commits belong together.
- Cross-project groups use product family naming when appropriate.
- Locked/user-edited groups are preserved after refresh.
- Grouped commits are suppressed from reports as raw duplicates.
- UI explains cached evidence, sync, background refinement, and review needs.

## Current Gaps

### Non-Commit Evidence

The evidence graph is still commit-centered. Weekly tasks, focus sessions, daily plans, manual logs, report notes, and imported Sparc Force records should become stronger first-class evidence nodes.

### Virtual Evidence Atoms

Broad commits are still mostly whole evidence items. A future path-cluster atom model would let one tangled commit support multiple work items without rewriting Git history.

### Review Workbench

Backend merge/split/move/lock/reset commands exist, but the main UX is still timeline-first. A dedicated review workbench could make low-confidence groups easier to fix before reporting.

### Evidence Health Diagnostics

WorkTrace should eventually show evidence coverage, such as `31/36 commits have file evidence`, and offer targeted repair when coverage is low.

### Background Job Runner

The queue exists, but the app should grow a more complete runner for low-concurrency, retry-safe work across embedding refresh, evidence repair, and group refinement.

## Implementation Map

Backend:

- `src-tauri/src/application/activity_groups.rs`: grouping, evidence nodes, edge scoring, clustering, group persistence.
- `src-tauri/src/application/activity_group_narrative.rs`: deterministic title and summary synthesis.
- `src-tauri/src/application/embeddings.rs`: embedding providers, background embedding jobs, semantic search.
- `src-tauri/src/application/git_sync.rs`: incremental/full sync orchestration.
- `src-tauri/src/infrastructure/git/scanner.rs`: Git parsing and evidence collection.
- `src-tauri/src/infrastructure/database/repositories.rs`: SQLite repositories.
- `src-tauri/src/infrastructure/database/migrations.rs`: additive schema.

Frontend:

- `src/pages/ActivityTimelinePage.tsx`: Smart Organize, progressive status, timeline rendering, search, edit modal.
- `src/components/timeline/TimelineGroupItem.tsx`: group card and expandable evidence.
- `src/lib/api/activityGroups.ts`: typed group command helpers.
- `src/lib/api/embeddings.ts`: typed embedding/background helpers.
- `src/lib/api/gitSync.ts`: typed sync helper.
- `src/types/activityGroup.ts`: group/evidence DTOs.
- `src/types/embedding.ts`: embedding/background DTOs.
- `src/types/gitSync.ts`: sync DTOs.

## Useful Test Scenarios

- A 30-40 commit week should produce a concise set of work items, not one group per commit.
- Weak commits on `main` should remain raw unless file/module/time evidence is strong.
- Feature branches like `feature/case-gmail-reply-capture` should help only when dominant.
- Release/updater commits touching manifests, changelog, signed artifacts, and versions should become a release work item.
- Tests/docs/config files should modify summaries, not title actions, unless dominant.
- User renames should influence future similar groups but not unrelated groups.
- Bad Git evidence should be detected before grouping quality collapses.
- Running Smart Organize twice should be fast, with the second run using cached/incremental evidence.

## Short Version

Smart grouping is a local evidence graph plus a deterministic narrative engine:

```text
activity evidence -> graph clusters -> durable groups -> report-ready narratives
```

The highest-leverage quality controls are:

1. valid Git file/path evidence,
2. incremental sync and cached evidence,
3. candidate blocking before edge scoring,
4. conservative singleton filtering,
5. title synthesis from outcome evidence,
6. user correction memory,
7. background semantic refinement,
8. clear review UI.

