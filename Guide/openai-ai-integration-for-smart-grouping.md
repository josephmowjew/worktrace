# OpenAI And AI Integration For Smart Grouping

WorkTrace is local-first. Smart Activity Grouping must work well without online AI.

This note describes where OpenAI-compatible services may fit later, and where they should not be part of the critical path.

## Current Position

Deterministic local systems own the core feature:

- Git evidence collection
- graph clustering
- singleton filtering
- title and summary synthesis
- user correction memory
- report rendering

AI is optional support, not the source of truth.

## OpenAI Docs Context

OpenAI embedding models turn text into numeric vectors that can be used to measure relatedness. The OpenAI model docs describe embeddings as useful for search, clustering, recommendations, anomaly detection, and classification.

Relevant official docs:

- [text-embedding-3-small](https://developers.openai.com/api/docs/models/text-embedding-3-small)
- [text-embedding-3-large](https://developers.openai.com/api/docs/models/text-embedding-3-large)

For WorkTrace, this maps to:

- semantic search across activity
- semantic similarity as one grouping edge signal
- future title/domain label suggestions

It should not map to:

- sending full raw diffs online by default
- allowing semantic similarity to override strong contradictory Git evidence
- making report generation depend on network availability
- blocking Smart Organize on embedding refresh

## Provider Policy

Provider order should remain:

1. Native local embeddings through the Rust backend.
2. User-configured local endpoint.
3. Online OpenAI-compatible endpoint only when explicitly configured and privacy-gated.

Default behavior:

- online disabled
- grouping works without embeddings
- Smart Organize does not wait for embeddings
- background jobs refresh vectors when available

## Allowed Online Payloads

If online embeddings are enabled, payloads should stay bounded and report-oriented.

Allowed by default:

- commit subject
- branch phrase
- project name/family
- path/module terms
- task/log title
- short deterministic group summary

Avoid by default:

- full raw diffs
- large patch snippets
- secrets, tokens, `.env` values, local paths with sensitive names
- private imported record bodies unless a specific integration permission allows it

## Possible Future AI Features

### AI Title Polish

AI may polish an already selected deterministic title and summary.

Rules:

- deterministic candidate remains the baseline
- AI output must pass the same validators
- locked/user-edited groups are not overwritten
- user sees a review action before accepting

### AI Report Tone

AI may rewrite report summaries for tone or clarity after groups are selected.

Rules:

- group membership remains deterministic
- child commits remain evidence
- report inclusion remains user-controlled
- generated text should be editable

### AI Review Assistant

AI may explain why a low-confidence group needs review.

Examples:

- `This group mixes updater release work with settings UI changes.`
- `These commits are close in time but share no module or branch evidence.`

Rules:

- AI explanations should cite local evidence labels, not invent context
- the deterministic rationale remains visible

## What Not To Do

- Do not require OpenAI configuration for Smart Organize.
- Do not put online calls inside the foreground Smart Organize path.
- Do not send raw diffs online unless a future explicit permission exists.
- Do not let AI create groups that cannot be traced back to local evidence.
- Do not overwrite user-edited titles or locked groups.
- Do not store API keys outside the OS keyring.

## Implementation Touchpoints

Backend:

- `src-tauri/src/application/embeddings.rs`
- `src-tauri/src/application/activity_groups.rs`
- `src-tauri/src/application/activity_group_narrative.rs`
- `src-tauri/src/infrastructure/database/repositories.rs`

Frontend:

- `src/pages/ActivityTimelinePage.tsx`
- `src/lib/api/embeddings.ts`
- `src/types/embedding.ts`

Settings:

- embeddings enabled
- provider
- local endpoint
- online endpoint
- online allowed
- privacy acknowledged
- API key in OS keyring

## Evaluation Checklist

Before adding any AI behavior, check:

- Does deterministic grouping still work with AI disabled?
- Does Smart Organize return results before AI work finishes?
- Is the online payload bounded and privacy-gated?
- Can the user understand and edit the result?
- Can the user disconnect the provider?
- Are locked/user-edited groups protected?
- Does report rendering still use local group evidence?

