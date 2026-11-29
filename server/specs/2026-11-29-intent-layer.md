# Intent Layer

Status: implemented
Date: 2026-11-29

Owner spec: contracts, migration, routes, derivation flow, the trust model for PR/issue/doc text in the classifier prompt, and how the review run consumes intent. Linked specs: [client UI](../../client/specs/2026-11-29-intent-panel-ui.md) · [reviewer-core prompt section](../../reviewer-core/specs/2026-11-29-pr-intent-prompt-section.md) · [e2e flow](../../e2e/docs/specs/2026-11-29-pr-overview-intent-flow.md).

## Size & risk
Medium+ on both axes.
- Size: a new module `src/modules/intent/`, two routes, a new prompt template, more than 10 files across server, client, reviewer-core and e2e.
- Risk: DB migration (`pr_intent`); shared Zod contracts in both vendor copies; a default-model change for `review_intent`; a DI container getter; review-run orchestration; reviewer-core prompt text; untrusted PR/issue/doc text reaching an LLM; file reads from the clone driven by author-controlled text.

## Context & problem
A reviewer judges a diff better when it knows why the diff exists. Today the review prompt only gets the raw PR body, which is often empty or template-only. The real motivation lives in the linked issue, an in-repo plan/spec, or can only be inferred from title, branch, commits and changed paths.

### State today (verified against the repo)
- `pr_intent` exists (`src/db/schema/reviews.ts`: `pr_id`, `intent`, `in_scope`, `out_of_scope`) but nothing reads or writes it.
- `Intent` (`vendor/shared/contracts/brief.ts`) and `PrIntentRecord` (`review-api.ts`) exist and are unused by routes. `Intent` is embedded in `PrBrief`, and `test/contracts.test.ts` parses a 3-field `Intent`, so new fields need defaults.
- `ReviewRepository.upsertIntent` / `getIntent` have no callers.
- `FEATURE_MODELS.review_intent` defaults to `openai/gpt-4.1` (not cheap) and nothing resolves it.
- `resolveFeatureModel` (`modules/settings/feature-models.ts`) and the per-call `getLlmForFeature` pattern (`modules/conventions/routes.ts`) are the template.
- `readContainedFile` (`platform/contained-read.ts`) gives symlink-safe, size-capped reads from the clone.
- The clone is the default-branch working tree, so a doc added by the PR is not in it; its text is in `pr_files.patch`.
- `OctokitGitHubClient.resolveLinkedIssue` uses `/(?:closes|fixes|resolves)?\s*#(\d+)/i` (optional keyword, first match only, cross-repo refs resolved against this repo) and the result is not persisted.
- The PR list sync does not store `body`; only `GET /pulls/:id` refreshes body, files and commits.
- `automatic_reviews` is never read; reviews are manual only.
- `platform/model-router.ts` has no importers and is left untouched.

## Goals & non-goals
Goals
- Derive `{intent, in_scope, out_of_scope, risk_areas, confidence, sources}` with one structured call on the `review_intent` feature model (default `openrouter` / `deepseek/deepseek-v4-flash`), configurable in Settings -> Feature Models.
- Inputs: title, body, branch/base, commit subjects, changed paths, the linked GitHub issue, and in-repo docs referenced by the body. A doc that is found is always included in the classifier input.
- External links are never fetched; they are recorded as `unfetched` (host only) and lower the confidence.
- Indirect-only inputs yield `low` confidence.
- Persist model, tokens, cost (null = unknown), `head_sha`, `derived_at`.
- Trigger: the client derives automatically when the PR page opens and no intent exists; a Regenerate button forces a new derivation.
- The review run reads the stored intent only and passes it to reviewer-core.

Non-goals
- Webhook or list-sync triggers; inline derivation during a run; auto-regeneration when the head moves.
- Fetching external URLs; reading head-branch versions of docs the PR modifies.
- Changing `octokit.resolveLinkedIssue` / `PrDetail.linked_issue`.
- JobRunner-based background derivation; removing `model-router.ts`.

## Design

### Contracts (`@devdigest/shared`, both copies, kept identical)
- `brief.ts`: `IntentConfidence = enum(high|medium|low)`; `IntentSourceKind = enum(title|body|branch|commits|files|issue|doc|external)`; `IntentSourceStatus = enum(used|truncated|missing|unfetched)`; `IntentSource = {kind, ref (max 300), status}`; `Intent` gains `risk_areas: string[]` with `.default([])`.
- `review-api.ts`: `PrIntentRecord = Intent & {pr_id, confidence, sources, model|null, tokens_in|null, tokens_out|null, cost_usd|null, head_sha|null, derived_at}`; `PrIntentResponse = {intent: PrIntentRecord|null}`; `DeriveIntentBody = {force?: boolean}`.
- `trace.ts`: `PromptAssembly.intent: string.nullish()`.
- `platform.ts`: `review_intent` gets label `Intent` and default `openrouter` / `deepseek/deepseek-v4-flash`, mirrored in `client/src/lib/feature-models.ts`.

### Data (migration 0013 via `pnpm db:generate`, additive with defaults)
`pr_intent` gains `risk_areas jsonb not null default '[]'`, `confidence text not null default 'low'`, `sources jsonb not null default '[]'`, `model text`, `tokens_in int`, `tokens_out int`, `cost_usd double precision` (null = unknown, never 0), `head_sha text`, `derived_at timestamptz not null default now()`. Single owner: `modules/intent/repository.ts`. The unused intent methods in `modules/reviews/repository*.ts` are removed. `Container.intentRepo` lets the run executor read intent.

### Routes (`modules/intent/routes.ts`)
- `GET /pulls/:id/intent` -> `PrIntentResponse` (pure read; 404 outside the workspace).
- `POST /pulls/:id/intent`, body `DeriveIntentBody` (tolerant parse) -> `PrIntentRecord`. Rate limit 10/min. Without `force` and with a stored row it returns that row with no LLM call. Concurrent calls for one PR join one in-flight derivation. A missing provider key yields 500 `config_error`.

### Derivation flow (`IntentService.derive`)
1. Load the workspace-scoped pull, repo, files and commits.
2. `extractIssueRefs` (closing keywords, then same-repo issue URL, then bare `#N`; skip the PR's own number and cross-repo refs), then `GitHubClient.getIssue` (one issue, best effort; offline -> `unfetched`).
3. `extractDocRefs`: markdown links, bare tokens and same-repo blob URLs; extension allowlist `.md .mdx .txt .rst .adoc`; posix-normalized; reject `..`, absolute paths, backslashes and NUL; at most 3 refs. Read through `readContainedFile(clonePath, rel, {maxBytes: 512 KiB})`, else the added-file patch (`@@ -0,0` hunk), else `missing`. Truncate to 6000 chars.
4. Other URLs are recorded as `external` / `unfetched` with the host only and are never fetched.
5. Confidence ceiling: `high` = substantive body and (issue or doc used); `medium` = one of them; `low` = indirect only; one step lower when externals were unfetched and no doc or issue was used.
6. System prompt `src/prompts/intent.system.md`; every user-message section goes through `wrapUntrusted`. Caps: title 300, body 4000, 30 commits x 200, 100 paths, issue 3000.
7. `completeStructured({schemaName: 'IntentClassification'})` on the resolved model; clamp (intent 500 chars, 8 scope items x 200, 6 risk areas x 40); confidence = min(ceiling, model).
8. Upsert with metadata and return the record. An LLM failure throws and leaves the previous row untouched.

### Review run
`run-executor.ts` reads `container.intentRepo.get(pull.id)` after the diff load. Present: map it to the reviewer-core `PromptIntent` and pass it. Absent: the section is omitted and the prompt is identical to today. The run never derives inline. A read error is logged and the run continues.

### Logging
`intent: derived` {prId, provider, model, tokensIn, tokensOut, costUsd, confidence, ceiling, modelConfidence, sources (kind/status/ref), durationMs, force}; `intent: reused stored`; `intent: joined in-flight derivation`; warnings for issue fetch, skipped doc refs and clamped output; `intent: derivation failed`. Never log the body, issue body, doc content, raw model output, full URLs or keys.

## Affected packages & files
- server: `src/vendor/shared/contracts/{brief,review-api,platform,trace}.ts`, `src/db/schema/reviews.ts`, `src/db/migrations/0013_*` (generated), `src/modules/intent/*`, `src/prompts/intent.system.md`, `src/modules/index.ts`, `src/platform/container.ts`, `src/modules/reviews/{repository.ts,repository/pull.repo.ts,run-executor.ts}`, `src/db/seed.ts`, tests.
- reviewer-core: `src/prompt.ts`, `src/review/run.ts`, `src/index.ts`, tests (server type-checks against this source).
- client: vendor contracts, `src/lib/feature-models.ts`, `src/lib/hooks/intent.ts`, the PR page `IntentPanel` / `OverviewTab` / `page.tsx`, `messages/en/brief.json`.
- e2e: `specs/10-pr-overview.flow.json`; the seed adds a `pr_intent` row for PR #482.

## Risks & rollback
- Prompt injection: fenced everywhere, a data rule in the classifier prompt, clamped output, a server-side confidence ceiling, and the reviewer guard (intent never descopes).
- Path traversal or secret reads: extension allowlist, normalization and `readContainedFile`, with symlink tests.
- Cost: idempotent POST, in-flight dedupe, rate limit, a fire-once client guard, a cheap model.
- The new default needs an OpenRouter key: the feature was unwired before, the UI shows an error state, and reviews keep working without intent.
- Vendor copy drift: diff both copies after every wave and at wrap-up.
- Rollback: revert the code; the additive columns can stay; absent intent gives an identical reviewer prompt.

## Test plan
- Unit: sources helpers (issue refs, doc refs, patch parsing, ceiling, fencing); service (reuse, dedupe, force, min confidence, GitHub offline, clamp, failure keeps the row, log redaction, symlink and size cases); reviewer-core section tests.
- Integration (`*.it.test.ts`): repository round-trip; routes (seeded GET, force POST persists metadata, idempotent POST, 404); review trace with and without intent; settings default.
- Client: panel states and hooks (fire-once, gating, regenerate).
- e2e: flow 10 renders the seeded intent; flows 02, 04 and 05 are unchanged.
- Not covered: model quality, live GitHub, head-branch versions of modified docs, clicking Regenerate in e2e, multi-instance dedupe.

## Open questions
1. Read head-branch versions of PR-modified docs (needs a new `GitClient` method)?
2. Regenerate automatically when the head SHA changes?
3. Align `octokit.resolveLinkedIssue` with `extractIssueRefs`?
4. Remove the unused `platform/model-router.ts` in a separate chore?
5. Show intent as its own block in the run trace drawer?
6. Fetch more than one linked issue?
