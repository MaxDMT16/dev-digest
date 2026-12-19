# Implementation Plan: Multi-Agent Review (SPEC-04)

Status: approved
Spec: [server/specs/2026-12-19-multi-agent-review.md](../../server/specs/2026-12-19-multi-agent-review.md) (SPEC-04, approved). The client and reviewer-core link to it. AC-29 and AC-38 are struck through and skipped.
Branch: `MaxDMT16/multi-agent-review`. Author: `implementation-planner`.

## Implementation Plan: Multi-Agent Review
**Size:** medium+. **Risk triggers:**
- DB migration (`agent_runs.multi_agent_run_id`).
- Shared Zod contracts in both vendor copies: new `multi-agent.ts`, `trace.ts` additions, the old Multi-Agent section of `observability.ts` replaced.
- Review-run orchestration (parallel fan-out, start race guard) and a reviewer-core change (per-call usage).
- New routes and response shapes, new client routes and screens, data hooks and query keys.
- Approved `vendor/ui/nav.ts` exception #5.
- Seed changes that move e2e assertions.
- CI `paths:` filters.
- The new `agent-runner/` package (fast-forwarded in at `65611aa`) compiles `reviewer-core/src` and `server/src/vendor/shared` as raw source (`agent-runner/tsconfig.json:24-25`). It must compile and pass its tests unchanged.

**Spec status:** exists at `server/specs/2026-12-19-multi-agent-review.md` (approved). The 2026-12-19 amendment (re-approved) added AC-92 (CI runner results unchanged), AC-24 becomes AC-93 and AC-25 becomes AC-94 (the estimate uses `source='local'` done runs only). This plan uses the amended IDs. The index entries in `server/specs/README.md:21`, `client/specs/README.md` and `reviewer-core/specs/README.md` are already in the working tree.

### Requirements review
**Verdict:** READY WITH ASSUMPTIONS

Findings:
1. **Seed vs e2e.** A second done run on PR #482 changes the following:
   - `usage_total`: flow 02 waits for `$0.014` at `e2e/specs/02-repo-pulls-detail.flow.json:8`.
   - The latest-review-per-agent rule. It lives in `server/src/modules/pulls/findings-summary.ts`, `smart-diff/repository.ts` (`openFindingAnchors`) and the client `latestReviewFindings` (`server/INSIGHTS.md:60`).
   - Flow 04 waits for `request changes` / `2 findings` / Stripe title / `8.2K→1.3K` (`e2e/specs/04-pr-findings.flow.json:13-16`), and the newest run is open by default.
   - Flow 11 waits for `1 file with findings` / `1 finding outside the diff` (`e2e/specs/11-pr-smart-diff.flow.json:18-21`).

   Resolution:
   - The seed puts the new Performance run 1 s **older** than the seeded Security run, so flow 04's "newest run open" stays the Security run.
   - The seed task (T10) updates flows 02, 04 and 11, and any server test that is affected.
   - `server/test/seed-evals.it.test.ts:46,54` (`seedReview()`/`seedRun()`) may pick the wrong row once PR #482 has two `provider='seed'` runs, so T10 must check it.
2. **Seeded run data.** The seeded run has no `durationMs` and no `run_traces` row (`server/src/db/seed.ts:198-214`). That makes AC-19 total time unknown and makes "View trace" return 404 for that column. T10 backfills `duration_ms = 8200` (only when null) and inserts trace rows for both seeded runs with `onConflictDoNothing`.
3. **Nav.**
   - `client/src/vendor/ui/nav.ts:21-38` has only the WORKSPACE and SKILLS LAB groups.
   - `vendor/ui/shell/Sidebar.tsx:57` renders `section` raw, so the new group's `section` string is `"GLOBAL"` (it matches `shell.json:7` `globalGroup`).
   - The `nav.multi-agent` label already exists (`client/messages/en/shell.json:26`).
   - `components/app-shell/helpers.ts:28` already maps `/multi-agent`.
   - `repoSwitchTarget` (`helpers.ts:43-45`) needs a `/multi-agent` case.
   - The existing tests `nav-context.test.ts:10` and `nav-skills.test.ts:10` assert exact item arrays per group (not group count), so a new group leaves them green.
   - gKeys in use: `p x s a c e ,`. The new item gets `m`.
4. **Component moves.** `RunTraceDrawer`, `FindingCard` (+ `TurnIntoEvalCase`) and `RunStatus` are route-private under `client/src/app/repos/[repoId]/pulls/[number]/_components/`.
   - Their importers: `page.tsx:17`, `DiffTab.tsx:18`, `FindingsPanel.tsx:9`, `FindingsTab.tsx:5`, `RunHistory/RunFindingsModal.tsx:18` (`FindingCard/helpers`), and `pulls/_components/PrFindingsCell/PrFindingsCell.tsx:9` (`FindingCard/helpers`).
   - Their tests use 8–10 `../` levels to `messages/` (`client/INSIGHTS.md:81`).
   - They must move to `client/src/components/` before `/multi-agent` can use them.
   - `FindingCard` has no Learn/Reply (`FindingCard.tsx:100-122`). It gets a composition slot for the disabled Learn button instead of a boolean.
5. **vendor/ui limits.**
   - `Dropdown` closes on every click.
   - There is no Popover or Segmented control.
   - `Checkbox` has no name prop, and `Tabs` lacks `role="tab"` (`client/INSIGHTS.md:80`).
   - `Toggle` has no `disabled` (`client/INSIGHTS.md:23`).
   - `ErrorState` has a hard-coded English "Retry" (`client/INSIGHTS.md:60`), which conflicts with AC-81. Multi-agent screens therefore use their own retry button with an i18n label.
   - The picker panel, mode switch and agent tablist are local components. `vendor/ui` is untouched except `nav.ts`.
6. **Old contract.** The unused `MultiAgentRun/AgentColumn/Conflict/ConflictTake` (`server/src/vendor/shared/contracts/observability.ts:23-86`, same in the client copy) does not fit the spec:
   - There is no `cancelled` status.
   - Its `ignored`/`persona`/`note` takes do not match.
   - Its header names routes that do not exist.

   It is replaced by a new `contracts/multi-agent.ts` (byte-identical in both copies). The old Multi-Agent section and its header lines are removed from both `observability.ts` copies.
7. **AC-91 (per-call usage on failure).**
   - `reviewer-core/src/review/run.ts:163-195` sums usage and returns nothing on throw.
   - `run-executor.ts:418-433` and `traceFromBuffer` (`:567-600`) write `tool_calls: []`, tokens 0 and cost null.
   - Fix: reviewer-core records one `ModelCallUsage` per completed `completeStructured` call. It returns them as `ReviewOutcome.calls` and also emits each one in the existing per-chunk `result` event's `data`, so the server can collect them before a later throw.
   - Messages, findings, score, grounding and `assemblePrompt` output stay byte-identical (`reviewer-core/INSIGHTS.md:4,6`).
   - `ReviewOutcome.dropped` (`run.ts:106`) already exists.
   - The eval executor (`server/src/modules/eval/run-executor.ts:77`) only gains an optional, additive field.
8. **AC-7 race.** No guard exists today (`reviews/service.ts:107-141`). The chosen mechanism is a **transaction-scoped advisory lock keyed by PR** (`pg_advisory_xact_lock(hashtextextended('multi_agent_run:'||pr_id, 0))`) plus an in-transaction "active" check over `agent_runs.status='running'`.
   - "Active" stays derived (AC-11).
   - The boot reaper (`run.repo.ts:105-112`) ends the activity by itself (AC-16).
   - No status column has to be kept in sync on done/fail/cancel/reap.
   - The partial unique index precedent (`db/schema/eval.ts:96`) was rejected for that reason.
9. **AC-16 / AC-51 failure reason.** The reaper sets `status='failed'` without `error` (`run.repo.ts:105-112`), so AC-51 would show no reason. The reaper now sets `error = 'Interrupted by a server restart'` where `error IS NULL` (behaviour-compatible for single runs).
10. **Orphan cancel.** `cancelRunIfRunning` sets only `status` (`run.repo.ts:94-101`). Duration is written later by the executor's catch path (`run-executor.ts:418-429`) only while the runner is alive. Total time (AC-19) therefore ignores runs with an unknown duration. This is documented in the helper.
11. **AC-8 rate limit is not testable in the test env.** The global `@fastify/rate-limit` is registered only when `nodeEnv !== 'test'` (`server/src/app.ts:120-122`). The new route reuses the exact config of `POST /pulls/:id/review` (`reviews/routes.ts:27-29`) through one shared constant.
    - Verification is by code review plus an optional IT that builds the app with a non-test `nodeEnv`.
    - test-writer tries it and documents the outcome if it can't.
12. **Prompt block estimates (AC-72).** `assembly.user` is the whole user message and already contains the PR description, intent, skills, memory, repo map, project context and callers sections (`reviewer-core/src/prompt.ts:180-201`).
    - The trace stores per-block estimates plus `user_total` and `diff_and_task = max(0, user_total − Σ user-side blocks)`.
    - All values are labelled as estimates.
    - The estimator is `ceil(utf8 bytes / 4)`, the same rule `project-context` uses (`server/INSIGHTS.md:72`), implemented locally in `reviews/trace-additions.ts`. There is no cross-module import and no adapter import (onion).
13. **Response validation.**
    - `GET /runs/:id/trace` returns the stored jsonb without a response schema (`reviews/routes.ts:121-125`), so old traces pass through and the client must show "—" for missing new fields (AC-75).
    - The new multi-agent routes **do** get `response:` schemas.
    - `FindingRecord.category` is an enum (`contracts/findings.ts:14`). The seeded `'perf'` is valid.
    - Responses are serializer-validated (`server/INSIGHTS.md:11`), so new fields with model text get no `.max()`.
14. **CI filters.**
    - `server-integration.yml:16-22` lacks `reviewer-core/**`. It is added, because run-executor ITs depend on reviewer-core source.
    - `client.yml` (`client/**`) already covers the client copy.
    - `reviewer-core.yml` already includes `server/src/vendor/shared/**`.
    - `e2e-web.yml` covers client, server and e2e.
15. **e2e spec index.** A new flow needs an index line in `e2e/docs/specs/` (`e2e/AGENTS.md:33-34`). It links to SPEC-04.
16. **Existing unused `runs.json` multi-agent keys.** These are `column`, `conflicts`, `tabs` and `page.*` (`client/messages/en/runs.json:6-16,117-140`). They are left as they are, not deleted and not reused. The new screens use new namespaces, so that tasks in one wave never share a JSON file (see §2.6).
17. **AC-30.** The picker must let the user tick more than 5 (to show the hint), not cap the checkboxes.
18. **`agent-runner/` is a source consumer of the changed code.** It is a CI runner package (pnpm; scripts `typecheck`, `build` (ncc), `test`), and the spec's non-goal forbids any change to it.
    - It resolves `@devdigest/reviewer-core` → `../reviewer-core/src/index.ts` and `@devdigest/shared` → `../server/src/vendor/shared/index.ts` (`agent-runner/tsconfig.json:24-25`).
    - It calls `reviewPullRequest`, `toReviewPayload`, `gateTriggered`, `countBlockers` and `OpenRouterProvider`, and reads `outcome.review` and `outcome.costUsd` (`agent-runner/src/run.ts:3,118-144`; `index.ts:22`).
    - `agent-runner/CLAUDE.md:61-72` requires every reviewer-core invariant to stay as it is: the mandatory `groundFindings` gate, the `assemblePrompt` guard and deterministic blockers.
    - A grep of `agent-runner/` finds no hand-built `ReviewOutcome` (only `reviewPullRequest(` calls at `src/run.ts:118` and `src/run.test.ts:346`) and no use of `observability.ts` names, `RunTrace`, `ReviewInput` or `.calls`.

    Consequences:
    - Every reviewer-core and `server/src/vendor/shared` change is additive or optional. `ReviewInput.now` and `ReviewOutcome.calls` are **optional**, and the server reads `outcome.calls ?? []`. Event messages are unchanged.
    - The only removal is the unused Multi-Agent section of `observability.ts`, which is allowed only after a grep of `agent-runner/src` finds no use. That grep is empty today.
    - T1 and T3 must show the **agent-runner check** green with **no edit under `agent-runner/`**. The check is defined once here and used by T1, T3 and the checks after waves 1, 3 and 5:
      ```sh
      # agent-runner check (verification only; never edit agent-runner/**)
      [ -d reviewer-core/node_modules ] || (cd reviewer-core && npm ci)        # agent-runner typecheck fails without it (agent-runner/insights/INSIGHTS.md, "What Doesn't Work")
      [ -d agent-runner/node_modules ] || (cd agent-runner && pnpm install --frozen-lockfile)
      (cd agent-runner && pnpm typecheck && pnpm test)
      git diff --stat -- agent-runner                                          # must be empty (incl. its lockfile)
      ``` If `node_modules` is missing, run `pnpm install --frozen-lockfile` first, and check that the lockfile stays unchanged.
    - No task owns any `agent-runner/**` glob.
    - No CI workflow exists for `agent-runner` (`.github/workflows/` has client, e2e-web, evals, mcp, reviewer-core, server-integration and server-unit). No `paths:` filter makes a reviewer-core or shared change trigger agent-runner checks, so the agent-runner check is a local acceptance and wave check here. Adding such a workflow would itself be a change named `agent-runner`, so it is out of scope (§7, follow-ups).

**Recommendations**
- Reuse existing code:
  - `RunTraceDrawer` (live log via `useRunEvents`, `RunTraceDrawer.tsx:46`).
  - `FindingCard` + `TurnIntoEvalCase`, `useFindingAction`, `useRunReview`.
  - `RunCostBadge`/`formatUsd`/`formatTokenCount` (`client/INSIGHTS.md:27-35`), `CircularScore`, `ConfidenceNum`, `FocusTrapModal` (`client/INSIGHTS.md:87`).
  - `findingRowToDto` (`reviews/helpers.ts:34`), the `ConflictError` code override (`server/INSIGHTS.md:25`), and `GatedLLM`/`ScriptedLLMProvider` for ITs (`server/test/helpers/eval.ts:49`, `scripted-llm.ts:17`).
- Keep multi-run code **inside the reviews module**. It is review-run orchestration, it needs the executor, and there is no Container getter for `ReviewService` (`platform/container.ts`). This avoids a DI change. The new service gets narrow deps (onion §DI). `ReviewService` gets one new method, `launchRuns`, that reuses its existing fields and adds no new `container.x` reads.
- Parallel fan-out is an **option** on `executeRuns` (`{ parallel: true }`). `{agentId}`/`{all:true}` keep the sequential loop (AC-10).

Answers received from the user (Interview result): see "Decisions" in the hand-over. They are applied throughout and not repeated here.

Assumptions:
- (A1) The PR picker on Configure run lists PRs of the active repo (`useActiveRepo`, `lib/repo-context.tsx:58`). The recent-runs list is workspace-wide (AC-21).
- (A2) The agent display order in a multi-run is agent name ASC, then run id. It is deterministic, and creation order inside one transaction has equal `ran_at`.
- (A3) Conflict by severity means distinct severities across all findings of the group (dismissed included, AC-89).
- (A4) Agent identity is derived from `agent_id` (stable when renamed). A deleted agent (`agent_runs.agent_id` set null) gets a neutral identity and the "Deleted agent" label.

### Execution mode
**Multi-agent** (user's choice): waves with disjoint owned globs. It fits because the work splits cleanly into reviewer-core, server domain/DB, server executor, server routes, seed, and five independent client areas. Files touched by more than one task (`run-executor.ts`, `reviews/routes.ts`, PR `page.tsx`, `PrDetailHeader.tsx`, message JSONs) are serialized across waves.

Unit and component tests belong to the implementer of each task. Integration (`*.it.test.ts`) and e2e flows are `test-writer` tasks (run with `/sdd-implement --with-tests`).

### 1. Context & goals / non-goals
**Goals:**
- Start 2–5 enabled agents on one PR as one multi-agent run with parallel fan-out.
- Show live per-agent status, time and cost.
- Show results in Columns and Tabs modes, plus a deterministic "Where agents disagree" view.
- Add a pre-run estimate from stored runs.
- Add a PR-page picker, a Configure run page and a recent runs list.
- Add trace additions: prompt-block token estimates, per-model-call usage and duration (also on failure), and grounding rejections.
- Seed a multi-run on PR #482.

**Non-goals** (from the spec):
- LLM "why not flagged" or LLM clustering.
- Reply, Learn (shown disabled) and Memory.
- Compose Review, group cancel, MCP tool.
- Anything named `ci/` or `agent-runner/`.
- Storing an icon or colour on agents.
- Per-Agent Stats screens.
- A per-agent time limit.
- Non-English locales.

Also out of scope:
- Changing `agent_runs` cost/tokens for failed runs. They stay `costUsd: null` and tokens 0 (`server/INSIGHTS.md:10`); only the trace lists the completed calls.
- `{agentId}`/`{all:true}` behaviour.

### 2. Design

#### 2.1 reviewer-core (T3)
In `reviewer-core/src/review/run.ts`:

```ts
export interface ModelCallUsage {
  label: string;          // chunk label ('all files' | file path)
  model: string;          // res.model ?? input.model
  tokensIn: number;
  tokensOut: number;
  costUsd: number | null;
  ms: number;             // measured around completeStructured with input.now ?? Date.now
  attempts?: number;      // res.attempts when present
}
ReviewInput.now?: () => number;              // injectable clock (tests); optional
ReviewOutcome.calls?: ModelCallUsage[];      // one per completed call, in order; OPTIONAL so agent-runner and any
                                             // hand-built outcome compile unchanged (always set by reviewPullRequest)
// after each completed call: the EXISTING emit('result', `${chunk.label}: N candidate finding(s)`) gets data { modelCall }
export function modelCallFromEvent(e: ReviewEvent): ModelCallUsage | undefined;  // pure type guard
```

- Messages, findings, score, verdict, grounding and the prompt are unchanged.
- Export the type and the guard from `src/index.ts` (next to `:42-51`). All existing exports stay as they are, because `agent-runner` imports them.
- The change is additive only. The `groundFindings` gate, the `assemblePrompt` guard and `countBlockers` stay untouched (`agent-runner/CLAUDE.md:61-72`).

#### 2.2 Shared contracts (T1 server copy, T2 client copy)
**New file `contracts/multi-agent.ts`** (byte-identical in `server/src/vendor/shared/contracts/` and `client/src/vendor/shared/contracts/`). Add `export * from './contracts/multi-agent.js';` to both `index.ts` barrels. The barrels differ on purpose (`server/INSIGHTS.md:135`): add the line, never diff them.

```ts
import { z } from 'zod';
import { Verdict } from './findings.js';
import { FindingRecord } from './review-api.js';

export const MULTI_AGENT_MIN_AGENTS = 2;
export const MULTI_AGENT_MAX_AGENTS = 5;

export const AgentRunStatus = z.enum(['running', 'done', 'failed', 'cancelled']);
export const MultiAgentRunStatus = z.enum(['running', 'finished']);

export const StartMultiAgentRunBody = z.object({
  agent_ids: z.array(z.string().trim().min(1).max(64)).max(50), // range 2..5 checked in the service (named message)
});
export const StartMultiAgentRunResponse = z.object({
  multi_agent_run_id: z.string(),
  runs: z.array(z.object({ run_id: z.string(), agent_id: z.string(), agent_name: z.string() })),
});
export const MultiAgentActiveDetails = z.object({ active_multi_agent_run_id: z.string() }); // 409 details

export const MultiAgentTotals = z.object({
  duration_ms: z.number().int().nullable(),   // finished: wall clock; running: elapsed
  duration_in_progress: z.boolean(),
  cost_usd: z.number().nullable(),            // null = unknown, never 0
  cost_partial: z.boolean(),
});
export const MultiAgentPr = z.object({
  id: z.string(), number: z.number().int(), title: z.string(), repo_id: z.string(),
  repo_full_name: z.string().nullable(), head_sha: z.string().nullable(),
});
export const MultiAgentAgentSummary = z.object({
  run_id: z.string(), agent_id: z.string().nullable(), agent_name: z.string().nullable(), status: AgentRunStatus,
});
export const MultiAgentRunSummary = z.object({
  id: z.string(), pr: MultiAgentPr, ran_at: z.string(), status: MultiAgentRunStatus,
  agents: z.array(MultiAgentAgentSummary), totals: MultiAgentTotals,
});
export const MultiAgentRunList = z.object({ items: z.array(MultiAgentRunSummary) });
export const LatestMultiAgentRun = z.object({ run: MultiAgentRunSummary.nullable() });

export const MultiAgentAgentResult = MultiAgentAgentSummary.extend({
  agent_description: z.string().nullable(),
  error: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  score: z.number().int().nullable(),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  findings_count: z.number().int().nullable(),
  review_id: z.string().nullable(),
  findings: z.array(FindingRecord),           // ALL findings incl. dismissed (AC-89), unchanged (AC-14)
});
export const GroupCellState = z.enum(['flagged', 'did_not_flag', 'failed', 'cancelled', 'running']);
export const LocationGroupCell = z.object({
  run_id: z.string(), agent_id: z.string().nullable(), state: GroupCellState, finding_ids: z.array(z.string()),
});
export const LocationGroup = z.object({
  key: z.string(), file: z.string(), start_line: z.number().int(), end_line: z.number().int(),
  title: z.string(), conflict: z.boolean(), cells: z.array(LocationGroupCell),
});
export const MultiAgentRunDetail = MultiAgentRunSummary.extend({
  agents: z.array(MultiAgentAgentResult),
  groups: z.array(LocationGroup),
});
export const AgentEstimate = z.object({
  agent_id: z.string(), agent_name: z.string(), agent_description: z.string(),
  last_run: z.object({
    run_id: z.string(), duration_ms: z.number().int().nullable(), cost_usd: z.number().nullable(), summary: z.string().nullable(),
  }).nullable(),
});
export const AgentEstimates = z.object({ agents: z.array(AgentEstimate) });
// + `export type X = z.infer<typeof X>` for each
```

**`contracts/trace.ts` additions** (identical field text in both copies; comments may differ as today):

```ts
export const PromptBlockTokens = z.object({
  system: z.number().int().nullable(), skills: …, memory: …, specs: …, callers: …, repo_map: …,
  pr_description: …, intent: …,
  diff_and_task: z.number().int().nullable(),  // user_total − Σ user-side blocks (≥0)
  user_total: z.number().int().nullable(),
  method: z.string(),                          // 'utf8_bytes_div_4' — estimate, label as such
});
export const ModelCallTrace = z.object({
  label: z.string(), model: z.string().nullish(),
  tokens_in: z.number().int().nullable(), tokens_out: z.number().int().nullable(),
  cost_usd: z.number().nullable(), ms: z.number().int().nullable(),
});
export const GroundingRejection = z.object({
  title: z.string(), file: z.string(),
  start_line: z.number().int().nullable(), end_line: z.number().int().nullable(), reason: z.string(),
});
// RunTrace gains (all nullish — old documents lack them):
//   prompt_block_tokens: PromptBlockTokens.nullish(),
//   model_calls: z.array(ModelCallTrace).nullish(),
//   grounding_rejected: z.array(GroundingRejection).nullish(),
```

There is no `.default()` anywhere (`server/INSIGHTS.md:12`) and no `.max()` on model text (`server/INSIGHTS.md:11`).

**`observability.ts`** (both copies): delete lines 18-86 (the Multi-Agent section) and the header lines that name `MultiAgentRun`/`AgentColumn`/`Conflict` and `/multi-agent-run` routes. `AgentStats` and `CuratorResult` stay.
- Before deleting, grep `server/`, `client/`, `reviewer-core/`, `mcp/` and `agent-runner/` for the old names. `agent-runner` compiles the server copy as source (finding 18).
- If any hit exists outside the two vendor copies, keep the old exports and only add the new file.

Every other change to `server/src/vendor/shared` (`trace.ts`, the barrel) is additive with nullish fields.

#### 2.3 Data (T5)
- `server/src/db/schema/runs.ts`, `agentRuns`:
  - Add `multiAgentRunId: uuid('multi_agent_run_id').references(() => multiAgentRuns.id, { onDelete: 'set null' })`.
  - Add the index `agent_runs_multi_agent_run_idx` on it.
- `multiAgentRuns`:
  - Add the index `multi_agent_runs_ws_ran_idx` on `(workspace_id, ran_at)`.
  - Add the index `multi_agent_runs_pr_ran_idx` on `(pr_id, ran_at)`.
  - The table already exists and is registered (`db/schema.ts:41,88`); no new table, so the three-edit rule (`server/INSIGHTS.md:16`) does not apply.
- Migration `0017`: `cd server && pnpm db:generate --name multi_agent_run_link`. Never hand-edit (`server/AGENTS.md`, `server/INSIGHTS.md:27,90`).
- `agent_runs.multi_agent_run_id` is null for every single-agent run (AC-12). Only the multi-run transaction sets it.

#### 2.4 Server domain and application (T5, T6, T7), all in `server/src/modules/reviews/`

**`multi-run-types.ts`** (T5) holds domain types and ports. It has no Drizzle and no row types.
- `AgentRef { id; name; description; provider; model }`.
- `MultiRunPull { id; number; title; repoId; repoFullName; headSha }`.
- `MultiRunAgentRecord { runId; agentId|null; agentName|null; agentDescription|null; status: AgentRunStatus; error; ranAt: Date; durationMs|null; costUsd|null; score|null; verdict|null; summary|null; findingsCount|null; reviewId|null; findings: FindingRecord[] }`.
- `MultiRunRecord { id; ranAt: Date; pull: MultiRunPull; agents: MultiRunAgentRecord[] }`.
- `CreateMultiRunResult = { kind: 'created'; id; runs: {runId; agentId; agentName}[] } | { kind: 'active'; activeId }`.
- `MultiRunStore`:
  - `pullInWorkspace(ws, prId): Promise<MultiRunPull|null>`
  - `listEnabledAgents(ws): Promise<AgentRef[]>`
  - `createMultiRun(ws, prId, agents: AgentRef[]): Promise<CreateMultiRunResult>`
  - `getMultiRun(ws, id): Promise<MultiRunRecord|null>`
  - `listRecent(ws, limit): Promise<MultiRunRecord[]>` (agents without findings)
  - `latestForPull(ws, prId): Promise<MultiRunRecord|null>`
  - `estimates(ws, prId, agentIds): Promise<Map<agentId, {runId; durationMs; costUsd; summary}>>`: latest `done` run with `source='local'` only.
- `RunLauncher { launch(ws: string, prId: string, runs: {runId: string; agentId: string}[], logger?: Logger): void }`.

**`repository/multi-run.repo.ts`** (T5) is the class `MultiRunRepository implements MultiRunStore` and takes `db`.
- `createMultiRun` runs as ONE `db.transaction`:
  1. `select pg_advisory_xact_lock(hashtextextended(${'multi_agent_run:' + prId}, 0))`.
  2. Active check: `multi_agent_runs` ⨝ `agent_runs` on `multi_agent_run_id` where `pr_id = prId AND workspace_id = ws AND agent_runs.status = 'running'`, newest first, limit 1. If a row exists, return `{kind:'active'}`.
  3. Insert `multi_agent_runs`.
  4. Insert one `agent_runs` row per agent: `status 'running'`, `source 'local'`, provider/model from `AgentRef`, `multiAgentRunId`.
  5. Return the ids.
- Reads map rows to domain inside the repository. Findings use `findingRowToDto` semantics: map inline or import `../helpers.js` only if that creates no import cycle (`helpers.ts` imports row types from `./repository.js`).
- Every query filters by `workspace_id`.
- Status mapping: `null`/unknown DB status becomes `'failed'`.
- `estimates`: `DISTINCT ON (agent_id)` over `agent_runs` with `pr_id`, workspace, `status='done'` **and `source='local'`**, agent in list, ordered `ran_at desc`, left-joined to `reviews` on `reviews.run_id` (kind `review`) for `summary`.
  - CI runs (`source='ci'`, `db/schema/runs.ts:27`), which a future server `ci` module may ingest, never feed an estimate (AC-93, AC-94).
- `run.repo.ts` reaper (`:105-112`): `.set({ status: 'failed', error: sql\`coalesce(${t.agentRuns.error}, 'Interrupted by a server restart')\` })`.

**`multi-run-helpers.ts`** (T5) is pure:
- `validateSelection(ids, enabled: AgentRef[]) → { ok: true; agents: AgentRef[] } | { ok:false; reason:'agent_count'; min; max; received } | { ok:false; reason:'invalid_agents'; unknown: string[]; duplicate: string[] }`.
  - Unknown covers missing, foreign-workspace and disabled ids, because `enabled` is this workspace's enabled list.
  - Order: count range first, then ids.
- `multiRunStatus(agents) → 'running'|'finished'` (AC-11).
- `multiRunTotals({ ranAt, now, agents }) → MultiAgentTotals` (AC-19, AC-20):
  - While running: `duration_ms = now − ranAt`, `in_progress = true`.
  - Finished: `max(agent.ranAt + durationMs) − ranAt` over agents with a known duration, else null.
  - Cost: the sum of known values. `partial` = some known and some unknown. Null when none is known.
- `toSummary(record, now)` and `toDetail(record, now)` map to the contract DTOs. Agents are ordered by name ASC, then run id (A2).

**`multi-run-grouping.ts`** (T5) is pure, has no I/O and no model: `groupFindings(agents: {runId; agentId; status}[], findings: {id; runId; file; start_line; end_line; title; category; severity}[]) → LocationGroup[]`.
- Normalize the path: trim, then strip leading `./` repeatedly. It stays case-sensitive.
- Range: `[start, max(start, end ?? start)]`.
- Tokens: NFKC, lowercase, split on `/[^\p{L}\p{N}]+/u`, drop empty tokens and the fixed stop-word list (`the a an of in on for to and or with is are be not no this that`).
- Similarity: `S = TITLE_WEIGHT·Jaccard(titleTokens) + CATEGORY_WEIGHT·[category equal]`, with `TITLE_WEIGHT = 0.8`, `CATEGORY_WEIGHT = 0.2` and `GROUP_SIMILARITY_THRESHOLD = 0.35`. Jaccard of two empty sets is 0.
  - Example: "Magic number 3600" vs "Magic number for timeout" with different categories gives 0.4, which matches.
  - Example: same lines, "Hardcoded secret" vs "Missing input validation" with the same category gives 0.2, which does not match.
  - Document these constants in `constants.ts` with the formula and the examples.
- Matching (AC-85): two findings of **different agent runs** with the same normalized file, overlapping ranges and `S ≥ threshold`.
- Groups (AC-86): union-find over the matching pairs. Every finding belongs to exactly one group, singletons included (AC-39). Same-agent findings join only transitively (AC-87).
- Determinism (AC-40): sort the findings by `(file, start, end, runId, id)` before pairing. A group's representative is its first finding in that order.
- Group fields:
  - `file`, `start_line` = min start, `end_line` = max end.
  - `title` = the title of the most severe finding; ties go to sort order.
  - `key` = `${file}:${start}:${firstFindingId}`.
- Group order (AC-88): file ASC, start ASC, end ASC, key.
- Cells: one per agent of the run, in agent order (AC-67).
  - `flagged` when the agent has findings in the group (`finding_ids` sorted).
  - Otherwise by run status: `done` becomes `did_not_flag`, `failed` becomes `failed`, `cancelled` becomes `cancelled` (AC-90), and `running` becomes `running`.
- Conflict (AC-42, AC-90):
  - It is a conflict when some cell is `did_not_flag`.
  - It is also a conflict when there is more than one distinct severity across the group's findings (A3).
  - Failed, cancelled and running cells never count.
- Dismissed findings are included (AC-89). Finding text is only tokenized and never interpreted (AC-41). Inputs are not mutated (AC-14).

**`constants.ts`** (T5 adds):
- `MULTI_RUN_RECENT_LIMIT = 10`.
- `MULTI_RUN_ACTIVE_CODE = 'multi_agent_run_active'`.
- `REVIEW_START_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const`.
- The grouping constants above.

**`server/src/platform/trace-builder.ts`** (`buildRunTrace`, `:37`) exists but nothing imports it. T6 **does not use or change it**: the executor keeps building `RunTrace` inline (`run-executor.ts:350-383`, `traceFromBuffer` `:567-600`) and adds the new fields there. Adopting that builder would widen the change without need, and it may belong to the parallel `ci` work (§5).

**`trace-additions.ts`** (T6) is pure:
- `estimateTokens(text) = text == null ? null : Math.ceil(utf8Bytes(text) / 4)`, using `TextEncoder`. Local const `TOKEN_ESTIMATE_BYTES_PER_TOKEN = 4`.
- `promptBlockTokens(assembly: PromptAssembly): PromptBlockTokens`.
- `modelCallsTrace(calls: ModelCallUsage[]): ModelCallTrace[]`.
- `groundingRejectedTrace(dropped: {finding; reason}[]): GroundingRejection[]`.

**`run-executor.ts`** (T6):
- `executeRuns(ws, pull, repo, jobs, logger?, opts: { parallel?: boolean } = {})`:
  - Extract the loop body (`:154-184`) into a local `runJob`.
  - `opts.parallel` uses `await Promise.allSettled(jobs.map(runJob))`. Otherwise the existing sequential `for…await` stays (AC-2, AC-10).
  - The diff and intent are loaded once and shared, and `failAll` covers a diff failure (AC-15).
  - The implementer verifies that reviewer-core does not mutate `diff`. A grep of `review/run.ts`, `grounding.ts` and `sliceDiff` for assignments to `diff.*` is enough; if it is mutated, use `structuredClone` per job.
- In `runOneAgent`:
  - Declare `const calls: ModelCallUsage[] = []` **outside** `try`, next to `skillBlocks` (`server/INSIGHTS.md:43`).
  - Change `onEvent` to `(e) => { const c = modelCallFromEvent(e); if (c) calls.push(c); runLog.event(e.kind, e.msg, e.data); }`.
- Success trace (`:350-383`):
  - With `const outcomeCalls = outcome.calls ?? []` (the field is optional, see finding 18): `tool_calls[i].ms = outcomeCalls[i]?.ms ?? Math.round(durationMs / n)`. Use the fallback only if the lengths differ, and log a warning (AC-73).
  - Add `model_calls: modelCallsTrace(outcomeCalls)`, `prompt_block_tokens: promptBlockTokens(outcome.assembly)` and `grounding_rejected: groundingRejectedTrace(outcome.dropped)` (AC-71, AC-72).
- Failure path: `traceFromBuffer(…, calls)` writes `model_calls: modelCallsTrace(calls)` (AC-91). `prompt_block_tokens` and `grounding_rejected` are omitted, so the client shows "—".
- `agent_runs` failure values stay unchanged (tokens 0, `costUsd: null`).
- `failAll` writes `model_calls: []`.

**`multi-run-service.ts`** (T7): `MultiRunService` with narrow deps `{ store: MultiRunStore; launcher: RunLauncher; now: () => Date }`. It never touches `Container`, the LLM or GitHub, so there is no model call on estimate, read or grouping (AC-28).
- `start(ws, prId, agentIds, logger)`:
  1. `pullInWorkspace`, or `NotFoundError('Pull request not found')` (AC-5).
  2. `validateSelection` against `listEnabledAgents(ws)`.
     - `agent_count` throws `ValidationError('A multi-agent run needs 2 to 5 agents', { reason, min, max, received })` (AC-3).
     - `invalid_agents` throws `ValidationError('Invalid agents: <ids>', { reason, unknown_agent_ids, duplicate_agent_ids })` (AC-4).
  3. `store.createMultiRun`:
     - `active` throws `new ConflictError('A multi-agent run is already in progress for this pull request', { active_multi_agent_run_id })` with `.code = MULTI_RUN_ACTIVE_CODE` (AC-6, AC-7, AC-9; `server/INSIGHTS.md:25`).
  4. `launcher.launch(...)` (fire-and-forget).
  5. Return `StartMultiAgentRunResponse`.
- `get(ws, id)` returns the detail with groups, or 404 (AC-18, AC-23).
- `recent(ws)` returns the summaries, limit 10 (AC-21).
- `latest(ws, prId)` returns `{ run }`; 404 if the PR is not in the workspace (AC-22).
- `estimates(ws, prId)` returns one `AgentEstimate` per enabled agent, based only on the latest `done` run with `source = 'local'` (AC-93, AC-94); 404 if the PR is not in the workspace.

**`service.ts`** (T7): new `ReviewService.launchRuns(ws, prId, runs, logger)`.
- It loads the pull and repo through `this.repo` and the agents through `this.agents.getById`.
- It calls `void this.executor.executeRuns(ws, pull, repo, jobs, logger, { parallel: true }).catch(log)`.
- A run whose agent or pull vanished is completed `failed` with a reason, never left `running`.
- It adds no new `this.container.x` reads.
- `runReview`, `resolveTargets` and `POST /pulls/:id/review` are unchanged (AC-10).

**Routes** (`reviews/routes.ts`, T7). The wiring block builds `new MultiRunService({ store: new MultiRunRepository(container.db), launcher: { launch: (…a) => service.launchRuns(…a) }, now: () => new Date() })`. All routes use `getContext`, `schema: { params: IdParams, body?, response }` and one service call.

| Method | Path | Body | Response | Notes |
|---|---|---|---|---|
| POST | `/pulls/:id/multi-agent-runs` | `StartMultiAgentRunBody` | `201 StartMultiAgentRunResponse` | `config: { rateLimit: REVIEW_START_RATE_LIMIT }` (AC-8). The existing `/pulls/:id/review` route switches to the same constant (same values). |
| GET | `/multi-agent-runs` | — | `200 MultiAgentRunList` | 10 newest, workspace-scoped (AC-21) |
| GET | `/multi-agent-runs/:id` | — | `200 MultiAgentRunDetail` | 404 when not in the workspace (AC-23) |
| GET | `/pulls/:id/multi-agent-runs/latest` | — | `200 LatestMultiAgentRun` | (AC-22) |
| GET | `/pulls/:id/agent-estimates` | — | `200 AgentEstimates` | stored studio data only: `source='local'` done runs, CI runs ignored (AC-93, AC-94, AC-26..28) |

#### 2.5 Seed (T10)
- Put the data in a new `server/src/db/seed-multi-agent.ts` and the logic in `seed.ts`, after the Security link step (`seed.ts:451-472`) and outside `if (!pr)`. Wrap it in one `db.transaction`.
- Idempotency key: the seeded Security run (`prId`, `provider='seed'`, `agentId = Security Reviewer`) already has a `multi_agent_run_id`. If so, skip.
- Steps:
  1. Backfill `duration_ms = 8200` on that run where it is null.
  2. Insert `multi_agent_runs { workspaceId, prId, ranAt: secRun.ranAt − 1000 ms }`.
  3. Link `secRun`.
  4. Insert the Performance Reviewer run: done, provider/model `seed`, `ranAt = secRun.ranAt − 1000 ms`, `durationMs 6100`, `tokensIn 5400`, `tokensOut 820`, `costUsd 0.011`, `score 88`, `findingsCount 1`, `grounding '1/1 passed'`, `blockers 0`, `multiAgentRunId`.
  5. Insert its review: `kind 'review'`, `agentId` Perf, `runId`, `verdict 'comment'`, `model 'seed'`, and a summary.
  6. Insert one finding: `src/api/users.ts` 45–52, `WARNING`, `perf`, "N+1 query in user list endpoint", its own rationale and suggestion, `confidence 0.9`.
  7. Insert `run_traces` with `onConflictDoNothing` for both runs. They carry the new fields:
     - one `model_calls` entry each, matching the run's tokens and cost;
     - sample `prompt_block_tokens`;
     - for Security, one `grounding_rejected` entry (file not in the diff).
     - Values must satisfy the `RunTrace` TS type.
- If the Performance Reviewer is missing, log and skip.
- Result:
  - The users.ts:45-52 group is an agreement (both WARNING, done).
  - The `src/config.ts:12` Stripe group is a conflict (Perf `did_not_flag`).
  - Total time is 9.2 s and total cost is $0.025.
- Before adding the Perf run, check `server/test/seed-evals.it.test.ts:42-60`. Note that `seed.ts:463-472` only touches rows with `agentId IS NULL`, so the Perf run is safe there.
- Update e2e flows:
  - 02: `$0.014` → the new `usage_total` text. Verify with `formatUsd(0.025)` (`client/src/lib/format-usage.ts`).
  - 04: re-check `:13-16`. The Security run stays newest.
  - 11: `:18-21`. Verify the client "outside the diff" and "files with findings" counts against the client logic, then update.

#### 2.6 Client
**Moves (T4).** Move these three folders to `client/src/components/` and keep their internal structure:
- `…/pulls/[number]/_components/RunTraceDrawer/**` → `run-trace-drawer/`
- `FindingCard/**` (with `_components/TurnIntoEvalCase`) → `finding-card/`
- `RunStatus/**` → `run-status/`

Follow the `src/components/run-cost-badge` sibling for folder and file naming. Update the six importers listed in finding 4 to `@/components/...` and fix the test message imports.

Add one prop to `FindingCard`: `extraActions?: React.ReactNode`, rendered after `TurnIntoEvalCase` in the actions row (a slot, not a boolean).

**Foundation (T8):**
- `lib/hooks/multi-agent.ts`, registered in the `lib/hooks/index.ts` aggregate barrel like its siblings:
  - `useMultiAgentRun(id)`: key `["multi-agent-run", id]`, `refetchInterval: (q) => q.state.data?.status === "running" ? MULTI_AGENT_POLL_MS : false` with `MULTI_AGENT_POLL_MS = 3000` (AC-45).
  - `useRecentMultiAgentRuns()`: `["multi-agent-runs"]`, polls while any item is running.
  - `useLatestMultiAgentRun(prId)`: `["multi-agent-run-latest", prId]`.
  - `useAgentEstimates(prId)`: `["agent-estimates", prId]`, `enabled: !!prId`.
  - `useStartMultiAgentRun()`: POST `/pulls/:id/multi-agent-runs`. On success it invalidates `["multi-agent-runs"]`, `["multi-agent-run-latest", prId]`, `["pr-active-runs", prId]` and `["pr-runs", prId]`.
  - All of these go through `api.get/post` in `lib/api.ts` (add typed helpers there only if siblings do).
- `lib/hooks/reviews.ts` `useFindingAction` (`:143-170`): also invalidate the `["multi-agent-run"]` prefix (AC-57).
- `lib/multi-agent.ts`, pure, with tests:
  - `agentIdentity(agentId: string | null) → { colorIndex; icon: IconName }`. It uses FNV-1a over the id against a fixed palette (8 colours) and icon list (`Shield, Zap, Lightbulb, Cpu, Brain, Bug, Eye, Lock, Gauge, Activity, Sparkles`). Null gives a neutral identity (AC-31, A4).
  - `estimateSelection(items: {durationMs|null; costUsd|null}[]) → { durationMs; durationPartial; costUsd; costPartial }` (AC-26, AC-27).
  - `selectionProblem(n) → null | "none" | "too_few" | "too_many"`, using `MULTI_AGENT_MIN/MAX_AGENTS` from `@devdigest/shared`. This is a runtime import, so run `next build` (`client/INSIGHTS.md:21`).
  - `activeMultiRunId(err: unknown) → string | null`: `ApiError.code === "multi_agent_run_active"` plus `details.active_multi_agent_run_id` (`lib/api.ts:27-36`).
  - `defaultSelection(latest, enabledIds)` (AC-84).
  - `isRunActive(status)`.
- Duration formatting: reuse an existing formatter if one exists (grep `formatDuration` in `src/lib` and `RunTraceDrawer/helpers.ts`). Otherwise add `lib/format-duration.ts` (`8200 → "8.2s"`, `null → "—"`, AC-80). Cost and tokens always go through `format-usage.ts`/`RunCostBadge`.
- `components/agent-identity/`: `AgentIdentityIcon` (coloured icon, `aria-hidden`). Callers always render the name as text (AC-79).
- `messages/en/multiAgent.json`: the namespace for the Configure run page, recent list, shared statuses (`running/done/failed/cancelled`), estimate line, selection hints and errors (all copy from the spec, AC-81).
- `vendor/ui/nav.ts` (approved exception #5):
  - Append the group `{ section: "GLOBAL", items: [{ key: "multi-agent", label: "Multi-Agent Review", icon: "Users", href: "/multi-agent", gKey: "m" }] }`.
  - Append the SHORTCUTS row `{ keys: "g m", label: "Go to Multi-Agent Review", group: "Navigation" }`.
  - Nothing else in `vendor/ui`.
  - Add the guard `components/app-shell/nav-multi-agent.test.ts`: GLOBAL items `["multi-agent"]`, href/icon/gKey, unique gKeys, the shortcut row, `activeKeyFor("/multi-agent/abc") === "multi-agent"`, and `repoSwitchTarget("/multi-agent", "r2") === "/multi-agent"` (same for `/multi-agent/abc`).
- `components/app-shell/helpers.ts` `repoSwitchTarget`: a pathname starting with `/multi-agent` returns `/multi-agent`.

**Trace drawer additions (T9),** in the moved `components/run-trace-drawer/` with the `runs.json` namespace. In `TraceBody`:
- Show the estimated tokens next to each prompt block label, including PR description and intent: "≈ 1.2K tok (est.)".
- Add a "Diff + task (rest of user message)" row and a user total.
- Add a "Model calls" section with label, model, in, out, cost, duration.
- Add a "Rejected by grounding" section with title, `file:start–end` and reason.
- Missing values show "—", never 0 or $0.00 (AC-74, AC-75, AC-91).
- Render as plain text. The rejected findings appear only here.

**Configure run + recent list (T11):**
- `app/multi-agent/page.tsx` is a thin server page with async `searchParams` (pattern `app/eval/[agentId]/page.tsx:4-16`). It reads `pr` and renders the `'use client'` `_components/MultiAgentHomeView`.
- Contents:
  - The breadcrumb "Multi-Agent Review > Configure run" and the title "Run a Multi-Agent Review".
  - Step 1 "Pull request": a native `<select>` labelled, over `usePulls(repoId)` of the active repo, preselected from `?pr=` when that PR is in the list.
  - Step 2 "Agents to run": empty state "Pick a pull request first" plus the spec text (AC-59).
  - Once a PR is picked: enabled agents with a checkbox (vendored `Checkbox` with a visually hidden label, `client/INSIGHTS.md:80`), identity, name, the summary from `last_run.summary` or else the description, and "<duration> · <cost>" or "—". Add "Select all" (AC-60).
  - Preselection = `defaultSelection(latest, enabled)`, held as `selectionByPr[prId] ?? default`. Derive it; no syncing effect (AC-84).
  - The run button "Run multi-agent review (N)" with "≈ <time> · <cost> · parallel fan-out". It is disabled with a hint unless a PR is picked and 2–5 agents are selected (AC-61). It starts the run and then `router.push(/multi-agent/<id>)` (AC-62).
  - A 409 shows the explanation with a link to the active run (AC-34). Other errors show the message and keep the selection (AC-35). No enabled agents shows the empty state with a link to `/agents` (AC-37).
  - Below that, the recent runs list (AC-21) with rows as links to `/multi-agent/<id>`: PR #, title, agents, status, total time, total cost (AC-64). Empty state (AC-63).
  - Loading and error states use their own retry button.
- Also update `client/README.md` (route map).

**Results page (T12):**
- `app/multi-agent/[id]/page.tsx` is a thin page (async params) rendering `_components/MultiAgentResultsView`.
- Header (AC-44): the breadcrumb "Multi-Agent Review > #482" (link back), PR number and title, the mode switch, and "N agents · parallel fan-out · <total time> · <total cost>". In-progress time is marked; partial cost uses the `≥` prefix like the PR list.
- Mode switch: a local segmented control (`role="radiogroup"` with radio buttons, keyboard arrows). It persists to `localStorage` key `dd-multi-agent-mode` and is read after mount to avoid a hydration mismatch (AC-46, AC-78).
- Columns (AC-49..53): one column per agent.
  - Header: identity, name, status text, duration, cost, and `CircularScore` when done.
  - Small finding cards: severity icon with text label, title, `file:line`.
  - Footer: "View trace" and "N findings".
  - Failed shows the error text (AC-51); done with 0 findings shows "No findings" (AC-52).
- Tabs (AC-54..57): a local tablist (`role="tablist"/"tab"`, `aria-selected`) with one tab per agent plus its score.
  - The summary card has a score ring, name, summary, "View trace" and time · cost.
  - Below it, `FindingCard` items (severity, title, category, file:range, confidence %) with `extraActions` = a disabled "Learn" button and the hint "coming with Memory" (`aria-describedby`).
  - Accept/Dismiss/"Turn into eval case" keep their existing behaviour through `useFindingAction({ findingId, action, prId })`.
  - There is no Reply.
- "View trace" mounts `RunTraceDrawer` with `runId`, `agentName`, `prNumber`, `findings`, `running = status === "running"` and `onClose`. It shows the live log while running (AC-53).
- `DisagreeBlock` (AC-65..70, AC-87, AC-89, AC-90) sits below both modes:
  - The "Show only conflicts" toggle is the vendored `Toggle` wrapped in a `<label>` (`client/INSIGHTS.md:66`).
  - Each group card shows `file:line` and the title, with one cell per agent:
    - flagged: name, severity text and title, one line per finding of that agent, plus a "Dismissed" tag;
    - otherwise: "did not flag", "failed — no verdict", "cancelled — no verdict" or "running".
  - Each flagged finding's title is a disclosure button (`aria-expanded`) revealing its full rationale and suggestion (AC-70).
  - Conflict groups carry a text badge "Conflict" (AC-79).
  - Toggle on with no conflicts shows "Agents agree on every location" (AC-69).
- Loading uses `role="status"` with a label. Errors show the message plus a retry, and the rest of the page stays usable (AC-47). A 404 shows a not-found state with a link to `/multi-agent` (AC-48).
- Strings go in `messages/en/multiAgentResults.json`.

**PR page picker (T13):**
- Replace `RunReviewDropdown` in `PrDetailHeader.tsx:110-117` with a new route-private `_components/RunReviewPicker/`.
  - Delete `RunReviewDropdown/` and its one-line test. Keep the `prReview.json` `runReview` key, because `FindingsTab.tsx:175` copy refers to it.
  - Keep the `warnMerged` semantics. Read the current `RunReviewDropdown.tsx` before deleting it.
- The trigger button "Run Review ▾" has `aria-haspopup="dialog"` and `aria-expanded`. The panel closes on Escape and outside click and moves focus to the first checkbox. If an `overflow:hidden` ancestor clips it, use a portal (`client/INSIGHTS.md:45`).
- Panel contents: the heading "Pick agents to run", Clear, one checkbox row per enabled agent (identity, name, "~6s" from `useAgentEstimates` or "—"), and nothing preselected on open (AC-82, AC-83).
- The "Run multi-agent review (N)" button is disabled at 0 or more than 5, with the more-than-5 hint (AC-30).
- Two actions: "Manage agents…" opens `/agents`, and "Configure run with this PR…" opens `/multi-agent?pr=<prId>` (AC-82).
- 1 selected: call the existing `onRunStart()` (which switches to the Agent runs tab, `page.tsx:147`), then `useRunReview().mutateAsync({ prId, agentId })`, then `onRunsStarted()` (AC-32).
- 2–5 selected: `useStartMultiAgentRun`, then `router.push(/multi-agent/<id>)` (AC-33).
- 409 shows the explanation plus a link (AC-34). Other errors show the message and keep the selection (AC-35). No enabled agents shows the empty state plus a link to `/agents` (AC-37).
- `PrDetailHeader` gets a "Latest multi-agent run" link from `useLatestMultiAgentRun(prId)` when one exists (AC-36).
- Strings go in `messages/en/prReview.json`.

**i18n ownership** (no JSON file is shared within a wave):

| File | Owner |
|---|---|
| `multiAgent.json` | T8 (wave 2), then T11 (wave 3) |
| `multiAgentResults.json` | T12 |
| `runs.json` | T9 |
| `prReview.json` | T13 |

next-intl auto-loads every `messages/en/*.json` (`src/i18n/request.ts:9-24`). Component tests pass the namespaces they render (`client/INSIGHTS.md:34`).

### 3. Tasks (multi-agent)

| id | owner | owned file globs | depends_on | covers (AC ids) | skills_applied | acceptance checks |
|---|---|---|---|---|---|---|
| T1 | backend | `server/src/vendor/shared/contracts/{multi-agent,trace,observability}.ts`, `server/src/vendor/shared/index.ts`, `server/test/multi-agent-contracts.test.ts`, `.github/workflows/server-integration.yml` | — | contracts for AC-1, 18–22, 93, 71–75, 91; AC-92 (shared side) | zod, typescript-expert, onion-architecture | Contracts as in §2.2 (no `.default()`, no `.max()` on model text). The old Multi-Agent section is removed after a grep shows no users. An old trace literal (without the new fields) still parses `RunTrace`. Detail/summary sample literals parse; `cancelled` status parses. `server-integration.yml` gets `reviewer-core/**` on push and pull_request. No agent-runner workflow exists; none is added (finding 18). `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`. Agent-runner check (finding 18: `reviewer-core` `npm ci` first if `node_modules` is missing, then `cd agent-runner && pnpm typecheck && pnpm test`) green, with `git diff --stat -- agent-runner` empty |
| T2 | ui | `client/src/vendor/shared/contracts/{multi-agent,trace,observability}.ts`, `client/src/vendor/shared/index.ts` | — | same as T1 (client copy) | zod, frontend-architecture | `multi-agent.ts` is byte-identical to the T1 text in §2.2. The `trace.ts` field additions are identical. `observability.ts` has the same section removed. `cd client && ./node_modules/.bin/tsc --noEmit` (filter `.next/types` noise, `client/INSIGHTS.md:108`). The main session runs `diff server/src/vendor/shared/contracts/multi-agent.ts client/src/vendor/shared/contracts/multi-agent.ts` (empty) after the wave. |
| T3 | backend (reviewer-core) | `reviewer-core/src/review/run.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/run-calls.test.ts`, `reviewer-core/README.md` | — | AC-73, AC-76, AC-91 (engine side), AC-92 (engine side, verification) | onion-architecture, typescript-expert, unit-testing | `ModelCallUsage`, `ReviewOutcome.calls`, `ReviewInput.now`, `modelCallFromEvent` as in §2.1. Tests: single-pass gives 1 call with label `all files`, tokens/cost from the stub and `ms` from the fake clock. Map-reduce gives N calls in order. Unknown cost gives `costUsd: null` in that call. A throw on call 2 means call 1 was already emitted through `onEvent` with `data.modelCall`. Event `msg` strings, findings, score, grounding and `dropped` are unchanged versus the same stub (existing `test/run.test.ts`, `test/prompt*.test.ts` untouched and green). `calls` and `now` are optional, all existing exports and invariants are unchanged (gate, guard, blockers). `cd reviewer-core && npm ci` (fresh worktree) `&& npm run typecheck && npm test`, then `cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`, then the agent-runner check from finding 18 green with `git diff --stat -- agent-runner` empty. Tests also assert that the existing `ReviewOutcome` fields and all event `kind`/`msg` values are identical for the same stub (AC-92) |
| T4 | ui | `client/src/app/repos/[repoId]/pulls/[number]/_components/{RunTraceDrawer,FindingCard,RunStatus}/**` (delete), `client/src/components/{run-trace-drawer,finding-card,run-status}/**`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`, `…/[number]/_components/{DiffTab/DiffTab.tsx,FindingsPanel/FindingsPanel.tsx,FindingsTab/FindingsTab.tsx,RunHistory/RunFindingsModal.tsx}`, `client/src/app/repos/[repoId]/pulls/_components/PrFindingsCell/PrFindingsCell.tsx` | — | enables AC-53, AC-55; adds the `FindingCard.extraActions` slot | frontend-architecture, react-best-practices, react-testing-library | It is a pure move: no behaviour change except the new optional `extraActions` slot, plus a test that the slot renders in the expanded actions row. Importers use `@/components/...`. Moved tests fix their `messages/en/*.json` relative paths. A grep finds no remaining import of the old paths. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run FindingCard RunStatus RunTraceDrawer TraceBody FindingsPanel DiffTab FindingsTab RunHistory PrFindingsCell`; `git diff --stat -- pnpm-lock.yaml` empty |
| T5 | backend | `server/src/db/schema/runs.ts`, `server/src/db/migrations/**` (generated only), `server/src/modules/reviews/repository/multi-run.repo.ts`, `server/src/modules/reviews/repository/run.repo.ts`, `server/src/modules/reviews/{multi-run-types,multi-run-helpers,multi-run-grouping,constants}.ts`, `server/test/multi-run-grouping.test.ts`, `server/test/multi-run-helpers.test.ts` | T1 | AC-4 (helper), 11, 12 (data), 14, 16, 19, 20, 39, 40, 41, 42, 85, 86, 87, 88, 89, 90; storage for AC-1, 6, 7, 21, 22, 93, 94 | onion-architecture, drizzle-orm-patterns, postgresql-table-design, typescript-expert, unit-testing | Migration generated with `pnpm db:generate --name multi_agent_run_link`, then applied with `pnpm db:migrate`. The repo is as in §2.3 and §2.4: one transaction plus an advisory lock, workspace filters, mapping to domain, and no row types in signatures. The reaper sets the error text. Grouping unit tests: same file, overlapping lines and similar titles match; the same lines with an unrelated title do not; `./src/a.ts` equals `src/a.ts`; a missing end line counts as the start line; the A~B, B~C chain gives one group; two findings of one agent stay in one cell; same-agent-only findings never match directly; a shuffled input gives deep-equal output; groups are ordered by file then line; dismissed findings are included; a `did_not_flag` cell makes a conflict; differing severities make a conflict; failed, cancelled and running agents give the matching cell states and no conflict; the input is not mutated; injection-like titles are treated as tokens only. Helpers tests: status running/finished; totals for finished, running (elapsed with the fixed clock), all-unknown cost giving null and never 0, partial cost; `validateSelection` for 1/6 ids, unknown, duplicate, disabled (absent from the enabled list) and the order of checks. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T6 | backend | `server/src/modules/reviews/run-executor.ts`, `server/src/modules/reviews/trace-additions.ts`, `server/test/trace-additions.test.ts` | T1, T3 | AC-2, 10 (executor), 13, 15, 17 (isolation), 71, 72, 73, 76, 91 (server side) | onion-architecture, typescript-expert, unit-testing | `executeRuns(…, opts)` as in §2.4. The default stays sequential and `parallel` uses `allSettled`. `calls` are collected outside `try`. Success trace: `model_calls`, `prompt_block_tokens`, `grounding_rejected`, and `tool_calls.ms` measured. Failure trace: `model_calls` from the collected calls. `agent_runs` failure values are unchanged (`server/INSIGHTS.md:10`). The diff is not mutated (verified and noted in the PR). Unit tests on the pure helpers: block estimates use `ceil(bytes/4)` (a multi-byte string included), `diff_and_task` is never negative, null blocks give null, calls are mapped with null cost kept, dropped findings are mapped with lines. Server typecheck + unit lane, plus `pnpm exec vitest run reviews` (existing ITs, Docker) green |
| T7 | backend | `server/src/modules/reviews/{multi-run-service,routes,service}.ts`, `server/test/multi-run-service.test.ts`, `server/README.md` | T5, T6 | AC-1, 3, 4, 5, 6, 8, 9, 10 (route untouched), 18, 21, 22, 23, 93, 94, 28 | onion-architecture, fastify-best-practices, zod, security, typescript-expert, unit-testing | Routes as in the §2.4 table with `response:` schemas. The POST rate limit uses `REVIEW_START_RATE_LIMIT`, and `/pulls/:id/review` uses the same constant. The service takes narrow deps only and has no `Container`. `launchRuns` is on `ReviewService` with no new container reads. Unit tests use an in-memory fake store and launcher (no `as unknown as Container`): 1 or 6 ids give `ValidationError` naming the range with store and launcher not called; unknown or duplicate give `ValidationError` naming the ids; a missing PR gives `NotFoundError`; store `active` gives `ConflictError` with code `multi_agent_run_active` and `details.active_multi_agent_run_id`; created calls launch once with all runs and returns the ids and names; detail, summary and estimates mapping, where an agent whose only done run is `source='ci'` arrives from the store with no estimate and yields `last_run: null` (AC-94); there is no LLM dep. The repository query filters `source='local'` (AC-93; asserted against Postgres in TW1). `server/README.md` route list updated. Server typecheck + unit lane |
| T8 | ui | `client/src/lib/hooks/{multi-agent.ts,multi-agent.test.tsx,index.ts,reviews.ts}`, `client/src/lib/{multi-agent.ts,multi-agent.test.ts}`, `client/src/lib/format-duration{,.test}.ts` (only if no formatter exists), `client/src/lib/api.ts` (only if needed), `client/src/components/agent-identity/**`, `client/messages/en/multiAgent.json`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/{helpers.ts,nav-multi-agent.test.ts}` | T2 | AC-26, 27, 31, 43 (nav), 45, 57 (invalidation), 79 (identity has name text), 80 (formatters), 81 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library | Hooks, keys and polling as in §2.6. Hook tests (`renderHook` + `QueryClientProvider`, fetch stubbed): polls while running, stops when finished; start invalidates the listed keys; `useFindingAction` invalidates `["multi-agent-run"]`. Lib tests: the identity is stable for the same id and differs for others, null is neutral; `estimateSelection` covers max time, sum cost, partial flags and all-unknown giving null; `selectionProblem` for 0/1/2/5/6; `activeMultiRunId` from an `ApiError`. `nav-multi-agent.test.ts` as in §2.6, with the existing nav tests unchanged and green. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run multi-agent nav- helpers && ./node_modules/.bin/next build` (runtime `@devdigest/shared` import); lockfile diff empty |
| T9 | ui | `client/src/components/run-trace-drawer/**`, `client/messages/en/runs.json` | T2, T4 | AC-72, 74, 75, 91 (display) | frontend-architecture, react-best-practices, react-testing-library | Sections as in §2.6. `TraceBody.test.tsx`: a new trace shows the block estimates labelled as estimates, the model call rows with tokens, cost and ms, and the rejected list with the reason. An old trace (no new fields) shows "—" and never `0`/`$0.00`. A failed-run trace with 1 call lists it. Open "Prompt assembly" before querying slot labels (`client/INSIGHTS.md:80`). `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run TraceBody RunTraceDrawer`; lockfile diff empty |
| T10 | backend | `server/src/db/seed.ts`, `server/src/db/seed-multi-agent.ts`, `server/test/seed-evals.it.test.ts` (only if its helpers become ambiguous), `e2e/specs/02-repo-pulls-detail.flow.json`, `e2e/specs/04-pr-findings.flow.json`, `e2e/specs/11-pr-smart-diff.flow.json` | T5 (column), T1 (trace type) | AC-77 (data), AC-74 (seeded traces) | drizzle-orm-patterns, postgresql-table-design, typescript-expert | Seed as in §2.5. It is idempotent: two seeds give the same counts of multi-runs, agent_runs, reviews, findings and traces. It is skipped on an existing linked DB. Skills, conventions and other seed steps are untouched. The `seed.ts` header comment is updated. Flow JSONs stay valid (`node -e "JSON.parse(require('fs').readFileSync(f))"`) with the updated texts. `cd server && pnpm typecheck && pnpm exec vitest run seed integration` (Docker). The full e2e run happens in the wave-3 check |
| T11 | ui | `client/src/app/multi-agent/page.tsx`, `client/src/app/multi-agent/_components/**`, `client/messages/en/multiAgent.json`, `client/README.md` | T8 | AC-93, 94 (display), 34, 35, 37 (Configure run), 43, 58, 59, 60, 61, 62, 63, 64, 84, 78, 80, 81 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | RTL (fetch stubbed, `messages={{ multiAgent, … }}`): the breadcrumb and title; step 2 empty until a PR is picked, with the run button disabled; `?pr=` preselects the PR; agent rows show the summary or the description and "8.2s · $0.060" or "—"; Select all; preselect from the latest run with disabled agents dropped; the estimate line uses max time and sum cost with partial or "—"; the button is enabled only at 2–5 with a hint otherwise; start → `router.push` (mock `next/navigation`); 409 → explanation plus a link to `/multi-agent/<id>`; a 422 or network error keeps the selection and shows the message; no enabled agents → empty state with a link to `/agents`; recent list rows link to results and the empty state shows; loading and error retry. Checkboxes and buttons are found by role and name. PR titles are rendered as text. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run MultiAgentHome ConfigureRun RecentRuns`; lockfile diff empty |
| T12 | ui | `client/src/app/multi-agent/[id]/**`, `client/messages/en/multiAgentResults.json` | T8, T4 | AC-44, 45 (UI), 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 65, 66, 67, 68, 69, 70, 87, 89, 90 (UI), 78, 79, 80, 81 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | RTL with a detail fixture: 3 agents (done with findings, failed with an error, cancelled), a running variant, 0-finding done, one agreement group and one conflict group with a dismissed finding. Checks: header text with "parallel fan-out", time and cost; the mode switch is a radiogroup, the choice persists in `localStorage` and is restored after remount; columns show status text, score ring, cards, "View trace", "N findings", the error text and "No findings"; View trace opens the drawer for that run id (`running` passed while running); the tablist has `aria-selected`; FindingCard expand shows the rationale, suggestion, Accept, Dismiss and Turn into eval case working (POST URL asserted), Learn disabled with "coming with Memory", and no "Reply"; accept invalidates and the new state shows in both modes without changing group membership; the disagree block shows a cell per participating agent only, with "did not flag", "failed — no verdict", "cancelled — no verdict" and "running"; the toggle filters to conflicts, and with none shows "Agents agree on every location"; the finding disclosure shows the full text; 404 gives not-found plus a link; a loading state; error plus retry. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run MultiAgentResults DisagreeBlock ColumnsView TabsView ModeSwitch`; lockfile diff empty |
| T13 | ui | `client/src/app/repos/[repoId]/pulls/[number]/_components/{RunReviewPicker,RunReviewDropdown,PrDetailHeader}/**`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx` (only if a prop must change), `client/messages/en/prReview.json` | T8, T4 | AC-82, 83, 30, 31 (picker rows), 32, 33, 34, 35, 36, 37 (picker), 78, 80, 81 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library | RTL: open shows the heading, Clear, a row per enabled agent with "~6s" or "—", and nothing checked; 0 selected disables the button; 6 selected disables it with the at-most-5 hint; the Manage agents link goes to `/agents` and Configure goes to `/multi-agent?pr=<prId>`; 1 selected calls `onRunStart`, POSTs `/pulls/:id/review` with `{agentId}` and calls `onRunsStarted`; 2 selected POSTs `/pulls/:id/multi-agent-runs` and pushes `/multi-agent/<id>`; 409 shows a link; another error keeps the selection; no agents shows the empty state; Escape closes and `aria-expanded` toggles; the header shows the latest multi-run link only when one exists. `RunReviewDropdown/` is deleted and a grep finds no import of it. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run RunReviewPicker PrDetailHeader FindingsTab`; lockfile diff empty |
| TW1 | test-writer | `server/test/multi-agent-runs.it.test.ts`, `server/test/multi-agent-trace.it.test.ts` | T7, T10 | AC-1, 2, 3, 4, 5, 6, 7, 8 (if feasible), 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 93, 94, 28, 71, 72, 73, 91 | onion-architecture, fastify-best-practices | `buildApp({ overrides: { llm: { …: ScriptedLLMProvider/GatedLLM } } })` + `app.inject`. Cases: start gives 201 and rows linked to the multi-run while a single `/review` run has `multi_agent_run_id` null. `GatedLLM`: both agents reach the model before release (parallel). Validation cases for range, unknown, foreign-workspace, disabled and duplicate give a 422 envelope with nothing created and model calls = 0. A foreign PR gives 404. An active run gives a 409 envelope with the id. `Promise.all` of two starts gives one 201 and one 409. One agent fails and the other is done with its findings. Cancel one and the other finishes. Diff load failure marks all failed. Reap then start is allowed and the reaped run has an error text. Detail totals (fixed rows), unknown cost gives null, partial. The recent list returns the 10 newest. Latest null and present. A foreign multi-run id gives 404. Estimates are the latest `source='local'` done run per agent with nulls otherwise. An inserted newer `source='ci'` done run for the same agent and PR is ignored, and a ci-only agent gets `last_run: null` (AC-93, AC-94). The model is never called. `/review` `{agentId}` and `{all:true}` keep their response shape. Trace: model_calls per call, block estimates, rejected list, and a throw on call 2 gives `model_calls.length === 1`. AC-8: try `buildApp` with a non-test `nodeEnv`; if that is impossible, report it. `cd server && pnpm exec vitest run multi-agent` (Docker) |
| TW2 | test-writer | `server/test/seed-multi-agent.it.test.ts` | T10, T7 | AC-77 | drizzle-orm-patterns | Seed twice gives the same counts. `GET /multi-agent-runs/:id` for the seeded run has 2 agents, one non-conflict group (`src/api/users.ts:45`) and one conflict group (`src/config.ts:12`), total cost 0.025 and time 9200. `cd server && pnpm exec vitest run seed-multi-agent` |
| TW3 | test-writer | `e2e/specs/14-multi-agent-review.flow.json`, `e2e/README.md` (coverage row) | T10, T11, T12 | AC-43, 44, 49, 54, 64, 65, 68, 77 (read-only browser check) | — (e2e conventions in `e2e/AGENTS.md`) | Flow: open `{BASE}/`, then the sidebar link "Multi-Agent Review", then `wait --url /multi-agent`, then `wait --text "Run a Multi-Agent Review"`, then the recent row "#482" click, then `wait --url /multi-agent/`, then `wait --text "parallel fan-out"`, the agent names, "Hardcoded Stripe secret key in commit", "did not flag". Then click "Tabs" and wait for the summary text, and click "Show only conflicts" and wait for "src/config.ts". No Run Review click and no model call. Click only above the fold (1280x577). No uppercase-CSS label assertions. Validate the JSON. `./scripts/e2e.sh` (port overrides if 5433 is busy, `server/INSIGHTS.md:130`). Then revert `client/pnpm-lock.yaml` if rewritten |
| D1 | doc-writer | `reviewer-core/docs/pipeline.md`, `reviewer-core/docs/README.md`, `server/docs/**` | T3, T6, T7, T10 | docs for AC-71..76, 85–90, 91, 92, 93, 94 | — | `reviewer-core/docs/pipeline.md` is created; `agent-runner/CLAUDE.md` "Read When" already links it and it is currently missing (`reviewer-core/docs` has only `README.md`). It describes: diff → prompt (`assemblePrompt` + injection guard) → LLM (single-pass / map-reduce) → reduce → mandatory `groundFindings` gate → score from survivors → deterministic `countBlockers`, plus the new optional `ReviewOutcome.calls`, `ReviewInput.now` and the per-call `result` event `data.modelCall`, and states that these invariants are unchanged. It is linked from `reviewer-core/docs/README.md`. Server docs (a page under `server/docs/` per its README layout, indexed there) cover: the multi-agent run flow (start transaction + advisory lock, parallel fan-out, derived active status, reaper), the grouping rule and constants (0.8/0.2/0.35, union-find, conflict rule, cell states), totals and the estimate rule (`source='local'` done runs only), and the trace fields (`prompt_block_tokens` estimate method, `model_calls`, `grounding_rejected`). No code, specs or `INSIGHTS.md`; nothing under `agent-runner/` |

`owner` maps to agents as follows: backend (incl. reviewer-core) → `implementer-backend`, ui → `implementer-ui`, test-writer → `test-writer`, D1 → `doc-writer`.

### 4. Waves (multi-agent only)
- **Wave 1:** T1 ‖ T2 ‖ T3 ‖ T4 (contracts in both copies, reviewer-core, client component moves). The globs are disjoint.
- **Wave 2:** T5 ‖ T6 ‖ T8 ‖ T9.
  - T5 and T6 share no file: `constants.ts` belongs to T5, and T6 keeps its constant local.
  - T8 owns `lib/hooks/reviews.ts`. T9 owns `run-trace-drawer/**` and `runs.json`.
- **Wave 3:** T7 ‖ T10 ‖ T11 ‖ T12 ‖ T13.
  - `reviews/routes.ts`/`service.ts` belong only to T7, and the seed and e2e flows 02/04/11 only to T10.
  - `multiAgent.json` belongs only to T11, `multiAgentResults.json` to T12, and `prReview.json` plus the PR header to T13.
  - `app/multi-agent/_components/**` (T11) and `app/multi-agent/[id]/**` (T12) are disjoint. T11 owns `app/multi-agent/page.tsx`.
- **Wave 4:** D1 (doc-writer, always; user-approved) ‖ TW1 ‖ TW2 ‖ TW3 (TW* only with `--with-tests`). D1 writes only `reviewer-core/docs/**` and `server/docs/**`, so its globs are disjoint from the test-writer ones.
  - Without `--with-tests`, the main session gives TW1 and TW2 to `implementer-backend` and TW3 to `implementer-ui` as extra tasks, because these ACs would otherwise stay untested.
- **Wave 5 (main session):** wrap-up (see the wave table in §8).

No task in any wave owns an `agent-runner/**` glob. That package is verified, never edited.

Files edited across waves are only ever edited in different waves:
- `run-executor.ts`: T6.
- PR `page.tsx`: T4, then T13 only if needed.
- `multiAgent.json`: T8, then T11.
- `reviews/constants.ts`: T5 only.
- The `trace.ts` copies: T1/T2.

### 5. Risks / rollback
- **Two vendor copies.** Diff `contracts/multi-agent.ts` after waves 1 and 5 (it must be empty). Compare the `trace.ts` field text. Never diff the barrels (`server/INSIGHTS.md:135`).
- **Response serialization.** The new routes are validated, and a DB value outside the enum (category or status) gives a 500. The repository maps status defensively, and findings come from the reviewer-core schema.
- **Parallel fan-out:**
  - `runBus` and `RunLogger` are per-run (`platform/sse.ts:20-24`, `forRun`). `markReviewed` is idempotent.
  - The provider instance from `container.llm(provider)` is shared. The OpenAI SDK client is concurrency-safe, but provider rate limits may produce more 429s; `withRetry` in the adapter covers 429/5xx.
  - A shared `diff` mutation is checked in T6.
  - Only multi-runs fan out.
- **Advisory lock:**
  - It is held only for the transaction.
  - `hashtextextended` collisions only serialize unrelated PRs briefly, so correctness holds.
  - It assumes one DB, as does the reaper (`app.ts:80-81`).
- **`agent-runner/` breakage.** It compiles `reviewer-core/src` and `server/src/vendor/shared` as source, and it has no CI workflow, so a break would go unnoticed in CI.
  - Mitigations: only additive or optional changes; the `observability.ts` removal is gated on an empty grep; `agent-runner` typecheck and tests are part of the T1 and T3 acceptance and of the checks after waves 1, 3 and 5.
  - No task owns `agent-runner/**`.
- **Merge collision with a parallel server `ci` module.** The `agent-runner` docs reference `server/src/modules/ci/`, a workflow export and a CI result ingest. None of that is in this branch; it is likely being developed in parallel.
  - Collision points:
    - migration `0017` and `server/src/db/migrations/meta/_journal.json`;
    - `server/src/db/schema/runs.ts` (`agent_runs`);
    - the `server/src/vendor/shared/index.ts` barrel (and the client one);
    - `server/src/modules/index.ts`;
    - `reviews/run-executor.ts`.
  - Mitigations:
    - T5 fetches and rebases on `origin/main` right before `pnpm db:generate`. If `main` gained a migration, generate on top of it and never renumber or hand-edit.
    - The wave-5 wrap-up rebases on `origin/main` before the PR. If the migration sequence moved, it regenerates the migration (delete only this branch's generated `0017_*` files and snapshot, then `pnpm db:generate` again), then re-runs every lane.
    - This feature adds nothing to `server/src/modules/index.ts`, because the routes live in the reviews module.
    - Estimates already ignore `source='ci'` runs (AC-93), so CI ingest cannot skew them.
- **Failed-run spend** is still not in `agent_runs` (scope). The trace lists the calls.
- **Seed and e2e.** Flows 02, 04 and 11 change. Existing dev DBs get the multi-run only after `pnpm db:migrate && pnpm db:seed`. The Perf run is 1 s older to keep the default-open run stable.
- **Client lockfile.** Use local binaries only, then `git diff --stat -- client/pnpm-lock.yaml` must be empty (`client/INSIGHTS.md:5-11`). `e2e.sh` may rewrite it; revert.
- **Hydration.** The mode is read from `localStorage` after mount.
- **Rollback:**
  - Server: remove the 5 routes and the `parallel` option (the default path is unchanged). The migration is additive (a nullable column and indexes), so it can stay.
  - reviewer-core: additive fields.
  - Client: restore `RunReviewDropdown` in `PrDetailHeader`, remove the `/multi-agent` routes and the nav group.
  - Seed: delete the seeded multi-run rows.

### 6. Test plan
**Unit (implementers):**
- reviewer-core `run-calls`.
- Server: grouping, helpers, trace-additions, multi-run-service with fakes, contracts.
- Client lib/hooks tests and RTL for the picker, Configure run, results (columns, tabs, disagree), trace drawer, nav guard and moved components.

**Integration (test-writer):** TW1 and TW2 (Postgres via testcontainers).

**e2e (test-writer):** TW3, read-only over the seeded multi-run. Flows 02/04/11 are updated by T10, and the full hermetic run happens in waves 3 and 5.

**Deliberately not covered:**
- Real-model parallel runs: the hermetic suites use scripted providers.
- Rate-limit 429 in the test env: AC-8 is verified by review plus a best-effort IT.
- Visual colour fidelity: AC-31 is tested as determinism, not as pixels.
- Screen-reader announcements beyond roles, names and `aria-*` (jsdom).
- Enter/Space activation (`client/INSIGHTS.md:17`): native buttons are asserted instead.

**AC coverage**

| AC | task(s) | test (level, file, what it asserts) |
|---|---|---|
| AC-1 | T5, T7 | unit `multi-run-service.test.ts` (ids and names returned, launch once); IT TW1 `multi-agent-runs.it.test.ts` (201, rows created) |
| AC-2 | T6, T7 | IT TW1 (GatedLLM: both calls in flight before release) |
| AC-3 | T5, T7 | unit `multi-run-helpers.test.ts` + `multi-run-service.test.ts` (1/6 ids give 422 naming the range, nothing created); IT TW1 (model calls 0) |
| AC-4 | T5, T7 | unit helpers (unknown, duplicate, disabled); IT TW1 (foreign workspace) |
| AC-5 | T7 | unit service (NotFound); IT TW1 (404) |
| AC-6 | T5, T7 | unit service (409 code and details); IT TW1 |
| AC-7 | T5 | IT TW1 (two parallel starts give one 201 and one 409) |
| AC-8 | T7 | IT TW1 best effort (non-test nodeEnv, 429 on the 11th call); otherwise review-verified (finding 11) |
| AC-9 | T7 | IT TW1 (envelope `{error:{code,message,details}}` on 404/409/422) |
| AC-10 | T6, T7 | IT TW1 (`/review` `{agentId}` / `{all:true}` shape unchanged, runs unlinked); existing `reviews.it.test.ts` green |
| AC-11 | T5 | unit `multi-run-helpers.test.ts` (running/finished) |
| AC-12 | T5, T7 | IT TW1 (multi rows linked, single run null) |
| AC-13 | T6 | IT TW1 (one agent throws, the other done with findings and cost) |
| AC-14 | T5 | unit grouping (input unchanged, findings unchanged); IT TW1 (detail findings equal the stored ones) |
| AC-15 | T6 | IT TW1 (diff load failure gives all failed with the reason) |
| AC-16 | T5 | IT TW1 (`reapStaleRuns`, then the start is accepted, error text set) |
| AC-17 | T6 | IT TW1 (cancel one with GatedLLM, the other finishes) |
| AC-18 | T5, T7 | unit service (detail mapping); IT TW1 (fields present) |
| AC-19 | T5 | unit helpers (wall clock, in-progress elapsed with fixed clock) |
| AC-20 | T5 | unit helpers (sum, partial, all-unknown gives null) |
| AC-21 | T5, T7 | IT TW1 (10 newest, order) |
| AC-22 | T7 | IT TW1 (latest / null) |
| AC-23 | T7 | IT TW1 (foreign id gives 404) |
| AC-93 (was AC-24) | T5, T7, T11 | unit `multi-run-service.test.ts` (estimates mapped from the store's local-only result); IT TW1 (latest `source='local'` done per agent plus summary; a newer inserted `source='ci'` done run is ignored); RTL `ConfigureRun.test.tsx` (summary shown) |
| AC-94 (was AC-25) | T5, T7, T11 | IT TW1 (null `last_run` when the only done run is `source='ci'` or there is none); unit service (null passes through); RTL ConfigureRun ("—" plus description) |
| AC-92 | T1, T3 (verification only; no `agent-runner/**` edit) | `cd reviewer-core && npm ci` (if `node_modules` missing), then `cd agent-runner && pnpm typecheck && pnpm test` green with `git diff --stat -- agent-runner` empty (T1, T3, waves 1/3/5); unit `reviewer-core/test/run-calls.test.ts` (existing outcome fields `review`, `grounding`, `dropped`, `mode`, `assembly`, `chunks`, `tokensIn`, `tokensOut`, `costUsd`, `raw` and all event `kind`/`msg` values identical to before for the same stub) |
| AC-26 | T8, T11 | unit `lib/multi-agent.test.ts` (max/sum); RTL ConfigureRun (estimate line) |
| AC-27 | T8, T11 | unit lib (partial, "—"); RTL ConfigureRun |
| AC-28 | T7 | unit service (no LLM dep); IT TW1 (estimate route with model calls = 0) |
| AC-82 | T13 | RTL `RunReviewPicker.test.tsx` (heading, rows, Clear, two links) |
| AC-83 | T13 | RTL RunReviewPicker (none checked on open) |
| AC-30 | T13 | RTL RunReviewPicker (0 or 6 gives disabled plus hint) |
| AC-31 | T8 | unit lib (deterministic identity); RTL in T11/T12/T13 (icon plus name present) |
| AC-32 | T13 | RTL RunReviewPicker (1 agent: `/review` POST, `onRunStart` called) |
| AC-33 | T13 | RTL RunReviewPicker (2 agents: multi POST, `router.push`) |
| AC-34 | T11, T13 | RTL ConfigureRun + RunReviewPicker (409 shows a link to the active run) |
| AC-35 | T11, T13 | RTL both (error message, selection kept) |
| AC-36 | T13 | RTL `PrDetailHeader.test.tsx` (link only when a latest run exists) |
| AC-37 | T11, T13 | RTL both (empty state plus `/agents` link) |
| AC-85 | T5 | unit grouping (match rules, threshold examples) |
| AC-86 | T5 | unit grouping (chain gives one group, each finding in exactly one group) |
| AC-87 | T5, T12 | unit grouping; RTL `DisagreeBlock.test.tsx` (two findings in one cell) |
| AC-88 | T5 | unit grouping (order) |
| AC-89 | T5, T12 | unit grouping (dismissed included); RTL DisagreeBlock (dismissed tag) |
| AC-39 | T5 | unit grouping (singletons) |
| AC-40 | T5 | unit grouping (shuffled input gives equal output) |
| AC-41 | T5, T12 | unit grouping (injection-like title only tokenized); RTL DisagreeBlock (text rendered literally) |
| AC-42 | T5 | unit grouping (did_not_flag or severity difference gives a conflict) |
| AC-43 | T8, T11 | unit `nav-multi-agent.test.ts`; RTL `MultiAgentHomeView.test.tsx`; e2e TW3 |
| AC-44 | T12 | RTL `MultiAgentResultsView.test.tsx` (breadcrumb, header line); e2e TW3 |
| AC-45 | T8, T12 | hook test `multi-agent.test.tsx` (polls ≤3 s while running, stops when finished) |
| AC-46 | T12 | RTL results (localStorage restore after remount) |
| AC-47 | T11, T12 | RTL results + ConfigureRun (loading `role=status`, error plus retry) |
| AC-48 | T12 | RTL results (404 state plus link) |
| AC-49 | T12 | RTL `ColumnsView.test.tsx` (header status text, score ring when done); e2e TW3 |
| AC-50 | T12 | RTL ColumnsView (cards, View trace, count) |
| AC-51 | T12 | RTL ColumnsView (error text, other columns intact) |
| AC-52 | T12 | RTL ColumnsView ("No findings") |
| AC-53 | T4, T12 | RTL ColumnsView (drawer opens with run id, `running` passed) |
| AC-54 | T12 | RTL `TabsView.test.tsx` (tabs with scores, summary card, confidence %); e2e TW3 |
| AC-55 | T4, T12 | RTL TabsView (expand: rationale, fix, actions; Learn disabled plus hint) |
| AC-56 | T12 | RTL TabsView (no "Reply" button) |
| AC-57 | T8, T12 | hook test (invalidation); RTL results (state shown in both modes, group unchanged) |
| AC-58 | T11 | RTL ConfigureRun (breadcrumb, title, steps) |
| AC-59 | T11 | RTL ConfigureRun (empty step 2, button disabled) |
| AC-60 | T11 | RTL ConfigureRun (rows, Select all) |
| AC-84 | T11 | RTL ConfigureRun (preselect from latest, disabled agent dropped) |
| AC-61 | T11 | RTL ConfigureRun (enabled only at 2–5, hint) |
| AC-62 | T11 | RTL ConfigureRun (POST then push) |
| AC-63 | T11 | RTL `RecentRuns.test.tsx` (empty state) |
| AC-64 | T11 | RTL RecentRuns (row link); e2e TW3 |
| AC-65 | T12 | RTL DisagreeBlock (cards: file:line plus title, cell per agent); e2e TW3 |
| AC-66 | T5, T12 | unit grouping (cell states); RTL DisagreeBlock (texts) |
| AC-90 | T5, T12 | unit grouping (cancelled excluded from conflict); RTL DisagreeBlock ("cancelled — no verdict") |
| AC-67 | T5, T12 | unit grouping (cells only for run agents); RTL DisagreeBlock |
| AC-68 | T12 | RTL DisagreeBlock (toggle filters); e2e TW3 |
| AC-69 | T12 | RTL DisagreeBlock ("Agents agree on every location") |
| AC-70 | T12 | RTL DisagreeBlock (disclosure shows full text) |
| AC-71 | T6, T9 | unit `trace-additions.test.ts`; IT TW1 `multi-agent-trace.it.test.ts`; RTL `TraceBody.test.tsx` |
| AC-72 | T6, T9 | unit trace-additions (estimates); RTL TraceBody ("est." label) |
| AC-73 | T3, T6 | unit `reviewer-core/test/run-calls.test.ts` (measured ms per call); IT TW1 |
| AC-74 | T9 | RTL TraceBody (sections after the run, next to totals) |
| AC-75 | T9 | RTL TraceBody (old trace and unknown values give "—", never 0 or $0.00) |
| AC-91 | T3, T6, T9 | unit run-calls (call emitted before the throw); IT TW1 (failed run lists 1 call); RTL TraceBody |
| AC-76 | T3 | unit run-calls (findings, score, grounding, messages unchanged); existing `prompt.test.ts` green |
| AC-77 | T10 | IT TW2 `seed-multi-agent.it.test.ts`; e2e TW3 |
| AC-78 | T11, T12, T13 | RTL (roles: checkbox, radiogroup/radio, tablist/tab, switch, button; `aria-*` state) |
| AC-79 | T8, T12 | RTL results (status, severity, conflict and name as text) |
| AC-80 | T8, T11, T12, T13 | unit lib/format; RTL ("—" for unknown) |
| AC-81 | T8, T9, T11, T12, T13 | RTL renders through message catalogs (missing keys throw in next-intl) |

### 7. Open questions
No open questions remain. The user answered on 2026-12-19:
1. **Grouping constants approved:** `TITLE_WEIGHT 0.8`, `CATEGORY_WEIGHT 0.2`, `GROUP_SIMILARITY_THRESHOLD 0.35`. They are documented in `reviews/constants.ts` and the server docs. Retune only by changing the constants plus the grouping test table.
2. **AC-8:** accepted on code review (the POST uses the same `REVIEW_START_RATE_LIMIT` as `/pulls/:id/review`) if TW1 cannot enable the limiter with a non-test `nodeEnv` (`app.ts:120`).
3. **doc-writer runs after wave 3:** yes (task D1, wave 4).

**Spec amendment (re-approved 2026-12-19).** SPEC-04 gained AC-92 (the CI runner's review results, posted review/comment, result artifact and exit code are unchanged). AC-24 is renumbered to AC-93 and AC-25 to AC-94, and the estimate uses only the latest `done` run with `source = 'local'`. This plan already uses the new IDs. AC-24 and AC-25 no longer appear as live requirements.

**Follow-ups outside this feature's scope** (recorded; not planned here):
- Remove the unused multi-agent keys in `runs.json` (`:6-16,117-140`).
- A separate `agent-runner` CI workflow (`.github/workflows/agent-runner.yml` with `paths:` including `reviewer-core/**` and `server/src/vendor/shared/**`), plus an `agent-runner` row in the root `AGENTS.md` layout table. This feature may not touch anything named `agent-runner`, and the root `AGENTS.md` is not in any task's globs.

### 8. Execution manifest

#### T1: Shared contracts, server copy + CI filter   (wave 1, owner: implementer-backend)
- owned globs: `server/src/vendor/shared/contracts/multi-agent.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/contracts/observability.ts`, `server/src/vendor/shared/index.ts`, `server/test/multi-agent-contracts.test.ts`, `.github/workflows/server-integration.yml`
- covers: contracts for AC-1, 18–22, 93, 71–75, 91; AC-92 (shared side: `agent-runner` compiles unchanged)
- skills_applied: zod, typescript-expert, onion-architecture
- acceptance checks:
  - Create `multi-agent.ts` exactly as in plan §2.2 (with `export type` for each schema), plus the barrel line `export * from './contracts/multi-agent.js';`.
  - Add `PromptBlockTokens`, `ModelCallTrace`, `GroundingRejection` and the three nullish `RunTrace` fields to `trace.ts`.
  - Grep `server/src`, `server/test`, `client/src`, `reviewer-core`, `mcp/src` and `agent-runner/src` for `AgentColumn|ConflictTake|MultiAgentRun\b|AgentColumnFinding|\bConflict\b`.
    - If they appear only in the vendor copies: delete `observability.ts` lines 18-86 and the header lines 5-15 that name them, keeping `AgentStats` and `CuratorResult`.
    - Otherwise keep the old exports.
    - Every other shared change is additive (nullish fields, new file, one barrel line).
  - Tests: an old trace literal without the new fields parses; a new one parses; `MultiAgentRunDetail` and `MultiAgentRunSummary` sample literals parse; `AgentRunStatus` accepts `cancelled`.
  - `server-integration.yml`: add `'reviewer-core/**'` to both `paths:` lists (`:16-18`, `:20-22`).
  - There is no `agent-runner` workflow in `.github/workflows/`. Do not add one: it would be a change named `agent-runner` (spec non-goal; plan finding 18, §7 follow-ups).
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`
  - Agent-runner check (plan finding 18), in order:
    1. `[ -d reviewer-core/node_modules ] || (cd reviewer-core && npm ci)`. agent-runner's typecheck fails without it (`agent-runner/insights/INSIGHTS.md`, "What Doesn't Work").
    2. `[ -d agent-runner/node_modules ] || (cd agent-runner && pnpm install --frozen-lockfile)`.
    3. `cd agent-runner && pnpm typecheck && pnpm test` green.
    4. `git diff --stat -- agent-runner` empty. Never edit anything under `agent-runner/` (AC-92).
- test files: `server/test/multi-agent-contracts.test.ts`
- insights refs: `server/INSIGHTS.md:11-12` (no `.max` on model text, no `.default`), `server/INSIGHTS.md:37` (nullish trace fields), `server/INSIGHTS.md:135` (barrels differ; parity only for eval.ts), `server/INSIGHTS.md:101` (reviewer-core `npm ci` in a fresh worktree)
- depends on: none
- context:
  - `agent-runner/` compiles this vendor copy as source (`agent-runner/tsconfig.json:25`), so changes must be additive or optional.
  - `FindingRecord` is in `contracts/review-api.ts:15-20` and `Verdict` in `contracts/findings.ts:26`. `RunTrace` is at `trace.ts:76-93`, and `RunStats.cost_usd` is nullish at `:69`. The old section is `observability.ts:18-86`. No route uses the old contracts.

#### T2: Shared contracts, client copy   (wave 1, owner: implementer-ui)
- owned globs: `client/src/vendor/shared/contracts/multi-agent.ts`, `client/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/contracts/observability.ts`, `client/src/vendor/shared/index.ts`
- covers: client copy of the T1 contracts
- skills_applied: zod, frontend-architecture
- acceptance checks:
  - `multi-agent.ts` is byte-identical to plan §2.2 (the same text T1 writes).
  - The barrel gets the same `export *` line.
  - `trace.ts` gets the identical new schemas and `RunTrace` fields.
  - `observability.ts` gets the same removal (grep `client/src` for the old names first).
  - `cd client && ./node_modules/.bin/tsc --noEmit` (ignore `.next/types` noise)
  - `git diff --stat -- pnpm-lock.yaml` empty
- test files: none (type-only; T8 adds runtime use)
- insights refs: `client/INSIGHTS.md:117` (trace.ts may differ only in comments), `client/INSIGHTS.md:5-11` (lockfile), `client/INSIGHTS.md:61` (fresh worktree install)
- depends on: none
- context: the client copy of `observability.ts` has the same line numbers as the server copy (`:23-85`). After the wave the main session diffs the two `multi-agent.ts` files.

#### T3: reviewer-core per-call usage   (wave 1, owner: implementer-backend)
- owned globs: `reviewer-core/src/review/run.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/run-calls.test.ts`, `reviewer-core/README.md`
- covers: AC-73, AC-76, AC-91 (engine side), AC-92 (engine side: CI runner outcome, events and invariants unchanged)
- skills_applied: onion-architecture, typescript-expert, unit-testing
- acceptance checks:
  - Add `ModelCallUsage`, the optional `ReviewInput.now?: () => number`, the **optional** `ReviewOutcome.calls?: ModelCallUsage[]` (always set by `reviewPullRequest`) and the exported pure `modelCallFromEvent(e)`, as in plan §2.1.
  - The change is additive only. Remove or rename no export.
  - Leave untouched: `groundFindings`, the `assemblePrompt` injection guard, `countBlockers`, `toReviewPayload`, `gateTriggered` and `OpenRouterProvider`. `agent-runner/` imports them (`agent-runner/src/run.ts:3,118-144`, `index.ts:22`; invariants in `agent-runner/CLAUDE.md:61-72`).
  - Measure `ms` around `input.llm.completeStructured` (`run.ts:181-188`) with `input.now ?? Date.now`.
  - Push one record per completed call and pass `{ modelCall }` as `data` on the existing per-chunk `emit('result', …)` (`run.ts:194`) without changing its message.
  - Add no I/O.
  - Tests:
    - single-pass gives 1 call;
    - map-reduce gives N calls with labels in order;
    - `costUsd: null` stays null;
    - a throw on call 2 means call 1 was already emitted;
    - findings, score, grounding, dropped and event messages are unchanged versus the same stub;
    - existing tests untouched and green.
  - README: one line on `calls`.
  - `cd reviewer-core && npm ci && npm run typecheck && npm test`, then `cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
  - Then the agent-runner check (plan finding 18). The `reviewer-core` `npm ci` above already covers its precondition. Then `[ -d agent-runner/node_modules ] || (cd agent-runner && pnpm install --frozen-lockfile)` and `cd agent-runner && pnpm typecheck && pnpm test` green.
  - `git diff --stat -- agent-runner` must be empty: never edit `agent-runner/**`.
  - The AC-92 test in `run-calls.test.ts`: for the same stub provider, the existing `ReviewOutcome` fields (`review`, `grounding`, `dropped`, `mode`, `assembly`, `chunks`, `tokensIn`, `tokensOut`, `costUsd`, `raw`) and the sequence of event `kind`/`msg` values match what the engine produced before the change. Compute the expectation from the code before the edit; only `data.modelCall` is new.
- test files: `reviewer-core/test/run-calls.test.ts`
- insights refs: `reviewer-core/INSIGHTS.md:4,6` (prompt byte-identical), `reviewer-core/INSIGHTS.md:10` (`npm ci`), `server/INSIGHTS.md:31-32` (cost flow, no extra model call)
- depends on: none
- context:
  - Loop at `run.ts:169-195`.
  - `ReviewOutcome` at `:100-118`.
  - `ReviewEvent = { kind; msg; data?: unknown }` at `:38-42`.
  - `StructuredResult` has `model`, `tokensIn`, `tokensOut`, `costUsd`, `raw`, `attempts` (`server/src/vendor/shared/adapters.ts:72-80`).
  - Exports at `src/index.ts:42-51`.
  - The stub provider pattern is in `test/run.test.ts:116,147`.
  - `agent-runner` resolves `@devdigest/reviewer-core` to `../reviewer-core/src/index.ts` (`agent-runner/tsconfig.json:24`). It reads `outcome.review` and `outcome.costUsd` and calls `reviewPullRequest` in `src/run.ts:118` and `src/run.test.ts:346`. It constructs no `ReviewOutcome`.

#### T4: Promote RunTraceDrawer, FindingCard, RunStatus to `src/components`   (wave 1, owner: implementer-ui)
- owned globs: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/**`, `…/_components/FindingCard/**`, `…/_components/RunStatus/**` (all removed), `client/src/components/run-trace-drawer/**`, `client/src/components/finding-card/**`, `client/src/components/run-status/**`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx`, `…/[number]/_components/DiffTab/DiffTab.tsx`, `…/[number]/_components/FindingsPanel/FindingsPanel.tsx`, `…/[number]/_components/FindingsTab/FindingsTab.tsx`, `…/[number]/_components/RunHistory/RunFindingsModal.tsx`, `client/src/app/repos/[repoId]/pulls/_components/PrFindingsCell/PrFindingsCell.tsx`
- covers: enables AC-53, AC-55; adds the `FindingCard.extraActions` slot
- skills_applied: frontend-architecture, react-best-practices, react-testing-library
- acceptance checks:
  - Move the folders with their internals (nested `_components`, `TurnIntoEvalCase`, constants, helpers, styles, tests, `index.ts`). Follow the naming of the sibling `src/components/run-cost-badge`.
  - Change importers to `@/components/...`.
  - Fix the test `messages/en/*.json` paths.
  - Add the optional `extraActions?: React.ReactNode`, rendered after `TurnIntoEvalCase` in the expanded actions row, with one test.
  - No other behaviour change. A grep for the old paths gives zero hits.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run FindingCard RunStatus RunTraceDrawer TraceBody FindingsPanel DiffTab FindingsTab RunHistory PrFindingsCell`
  - `git diff --stat -- pnpm-lock.yaml` empty
- test files: the moved `FindingCard.test.tsx`, `RunStatus.test.tsx`, `RunTraceDrawer.test.tsx` and `TraceBody.test.tsx` (paths updated)
- insights refs: `client/INSIGHTS.md:81` (message import depth), `client/INSIGHTS.md:22` (vitest filters with brackets match nothing: filter by name), `client/INSIGHTS.md:119` (use `@/` across areas; `vi.mock` specifiers), `client/INSIGHTS.md:87` (FocusTrap)
- depends on: none
- context:
  - Importers: `page.tsx:17` (default import `RunTraceDrawer`), `DiffTab.tsx:18`, `FindingsPanel.tsx:9`, `FindingsTab.tsx:5` (`RunStatus`), `RunFindingsModal.tsx:18` and `PrFindingsCell.tsx:9` (`FindingCard/helpers` `lineLabel`).
  - `FindingCard` props are at `FindingCard.tsx:27-46`, actions at `:100-122`.
  - `RunTraceDrawer` props: `runId`, `agentName?`, `prNumber?`, `findings?`, `running?`, `onClose` (`RunTraceDrawer.tsx:19-29`).

#### T5: Data, repository and pure multi-run domain   (wave 2, owner: implementer-backend)
- owned globs: `server/src/db/schema/runs.ts`, `server/src/db/migrations/**` (generated only), `server/src/modules/reviews/repository/multi-run.repo.ts`, `server/src/modules/reviews/repository/run.repo.ts`, `server/src/modules/reviews/multi-run-types.ts`, `server/src/modules/reviews/multi-run-helpers.ts`, `server/src/modules/reviews/multi-run-grouping.ts`, `server/src/modules/reviews/constants.ts`, `server/test/multi-run-grouping.test.ts`, `server/test/multi-run-helpers.test.ts`
- covers: AC-4 (helper), 11, 12 (data), 14, 16, 19, 20, 39, 40, 41, 42, 85, 86, 87, 88, 89, 90; storage for AC-1, 6, 7, 21, 22, 93, 94
- skills_applied: onion-architecture, drizzle-orm-patterns, postgresql-table-design, typescript-expert, unit-testing
- acceptance checks:
  - **Right before generating:** `git fetch origin && git rebase origin/main`. Do it only with a clean tree and the executing session's OK; otherwise report to the main session.
    - If `main` gained a migration or a `meta/_journal.json` entry, generate on top of it. Never renumber or hand-edit (§5, merge-collision risk).
  - Schema change and indexes as in plan §2.3, then `cd server && pnpm db:generate --name multi_agent_run_link && pnpm db:migrate`.
  - The `estimates` query filters `status='done' AND source='local'` (AC-93, AC-94).
  - `multi-run-types.ts` (ports, domain types), `MultiRunRepository` (transaction with the advisory lock, workspace-scoped reads, row-to-domain mapping inside the repo), the reaper error text, the pure helpers and grouping, and the constants: all exactly as in plan §2.4.
  - Unit tests listed in the plan §3 T5 row.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`
- test files: `server/test/multi-run-grouping.test.ts`, `server/test/multi-run-helpers.test.ts`
- insights refs: `server/INSIGHTS.md:10` (null cost never 0), `server/INSIGHTS.md:16,27,90` (schema and drizzle-kit generation), `server/INSIGHTS.md:47` (unique-violation shape, if used), `server/INSIGHTS.md:62` (`reviews.agent_id` has no FK), `server/INSIGHTS.md:81` (eval race precedent), `server/INSIGHTS.md:100` (typecheck excludes `test/`)
- depends on: T1
- context:
  - `agent_runs` is at `db/schema/runs.ts:9-34` and `multi_agent_runs` at `:44-53`; it is already registered (`db/schema.ts:41,88`).
  - The reaper is `run.repo.ts:105-112` and `createAgentRun` is `run.repo.ts:117-140` (copy its values for the in-transaction insert).
  - `reviews.run_id` has no FK (`run.repo.ts:71-77`).
  - `findingRowToDto` is at `reviews/helpers.ts:34`; watch the import cycle with `repository.ts`.
  - Agents: the `description` and `enabled` columns are at `db/schema/agents.ts:14,32`.
  - The facade class pattern is `reviews/repository.ts:25`.
  - `Severity` is uppercase and the category lowercase (`server/INSIGHTS.md:93`).

#### T6: Executor parallel option and trace additions   (wave 2, owner: implementer-backend)
- owned globs: `server/src/modules/reviews/run-executor.ts`, `server/src/modules/reviews/trace-additions.ts`, `server/test/trace-additions.test.ts`
- covers: AC-2, 10 (executor), 13, 15, 17 (isolation), 71, 72, 73, 76, 91 (server side)
- skills_applied: onion-architecture, typescript-expert, unit-testing
- acceptance checks:
  - `executeRuns(ws, pull, repo, jobs, logger?, opts: { parallel?: boolean } = {})` with the extracted `runJob`. `parallel` uses `Promise.allSettled`, and the default is the unchanged sequential loop.
  - `calls` are collected in `runOneAgent` outside `try` through `modelCallFromEvent`. The success path reads `outcome.calls ?? []`, because the field is optional.
  - The success trace adds `model_calls`, `prompt_block_tokens` and `grounding_rejected`, and `tool_calls.ms` is measured.
  - `traceFromBuffer` gets a `calls` param and `failAll` passes `[]`.
  - `agent_runs` failure values are unchanged.
  - Verify that reviewer-core never mutates `diff` (grep) and note the result.
  - The pure `trace-additions.ts` (local `TOKEN_ESTIMATE_BYTES_PER_TOKEN = 4`) is tested.
  - Do not import or edit `server/src/platform/trace-builder.ts` (`buildRunTrace`, currently unused). The trace stays built inline in the executor (plan §2.4).
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run reviews` (Docker; existing ITs must stay green)
- test files: `server/test/trace-additions.test.ts`
- insights refs: `server/INSIGHTS.md:10` (failed runs keep `costUsd: null`), `server/INSIGHTS.md:36` (`formatCostPlain` for log lines), `server/INSIGHTS.md:43` (state declared outside `try` for the failure trace), `server/INSIGHTS.md:72` (`ceil(bytes/4)` estimate rule), `server/INSIGHTS.md:108` (known gap this closes in the trace)
- depends on: T1, T3
- context:
  - `executeRuns` is at `run-executor.ts:97-185` (loop `:154-184`, `failAll` `:117-136`).
  - `runOneAgent` is at `:188-437`: `onEvent` at `:312`, success trace at `:350-383`, catch at `:411-436`.
  - `traceFromBuffer` is at `:567-600`.
  - `assembly.user` is the whole user message (`reviewer-core/src/prompt.ts:180-218`), so `diff_and_task = max(0, est(user) − Σ est(pr_description, intent, skills, memory, repo_map, specs, callers))`, and `system` is separate.

#### T7: Multi-run service, routes, launchRuns   (wave 3, owner: implementer-backend)
- owned globs: `server/src/modules/reviews/multi-run-service.ts`, `server/src/modules/reviews/routes.ts`, `server/src/modules/reviews/service.ts`, `server/test/multi-run-service.test.ts`, `server/README.md`
- covers: AC-1, 3, 4, 5, 6, 8, 9, 10 (route untouched), 18, 21, 22, 23, 93, 94, 28
- skills_applied: onion-architecture, fastify-best-practices, zod, security, typescript-expert, unit-testing
- acceptance checks:
  - `MultiRunService({ store, launcher, now })` as in plan §2.4.
  - The 409 uses `ConflictError` with `.code = MULTI_RUN_ACTIVE_CODE` and `details.active_multi_agent_run_id`.
  - `ReviewService.launchRuns` adds no new `this.container.x` reads and never leaves a run `running` on a lookup failure.
  - The five routes from the §2.4 table, with `schema: { params, body?, response }`, `getContext`, and one service call each.
  - The POST and the existing `/pulls/:id/review` use `REVIEW_START_RATE_LIMIT`.
  - Unit tests with in-memory fakes (no `as unknown as Container`), including the estimates case where a ci-only agent gives `last_run: null` (AC-94).
  - The repository `estimates` query (T5) filters `source='local'`. Confirm that and do not widen it (AC-93).
  - `server/README.md` route list updated, including one paragraph on grouping constants and the estimate rule.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`
- test files: `server/test/multi-run-service.test.ts`
- insights refs: `server/INSIGHTS.md:25` (domain 409 code override), `server/INSIGHTS.md:11` (response serialization 500s), `server/INSIGHTS.md:65` (service built once in the wiring block, logger as a method arg), `server/INSIGHTS.md:89` (lazy container lookups for spies)
- depends on: T5, T6
- context:
  - Wiring is at `reviews/routes.ts:19-22`, and the POST review rate limit at `:27-29`.
  - `getContext` is at `modules/_shared/context.ts:14-23` and `IdParams` in `modules/_shared/schemas.ts`.
  - Errors are in `platform/errors.ts:7-54`; the envelope is produced by `app.ts:141-189`, and Zod body failures give 422.
  - `ReviewService` constructor at `service.ts:33-41`; `runReview` at `:107-141` (keep it unchanged).

#### T8: Client foundation: hooks, lib, identity, nav, namespace   (wave 2, owner: implementer-ui)
- owned globs: `client/src/lib/hooks/multi-agent.ts`, `client/src/lib/hooks/multi-agent.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/hooks/reviews.ts`, `client/src/lib/multi-agent.ts`, `client/src/lib/multi-agent.test.ts`, `client/src/lib/format-duration.ts` + `.test.ts` (only if no duration formatter exists), `client/src/lib/api.ts` (only if needed), `client/src/components/agent-identity/**`, `client/messages/en/multiAgent.json`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/helpers.ts`, `client/src/components/app-shell/nav-multi-agent.test.ts`
- covers: AC-26, 27, 31, 43 (nav), 45, 57 (invalidation), 79 (identity), 80 (formatters), 81
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library
- acceptance checks:
  - Hooks, keys, polling (3000 ms while running), lib helpers, identity, nav exception #5 (GLOBAL group, `multi-agent`, `Users`, `/multi-agent`, gKey `m`, SHORTCUTS `g m`) and the `repoSwitchTarget` case: all as in plan §2.6.
  - `useFindingAction` also invalidates the `["multi-agent-run"]` prefix.
  - `multiAgent.json` holds the configure, recent, status, estimate, hint and error strings (spec wording).
  - Tests as in the plan §3 T8 row. The existing `nav-context.test.ts` and `nav-skills.test.ts` stay unchanged and green.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run multi-agent nav- helpers && ./node_modules/.bin/next build`
  - `git diff --stat -- pnpm-lock.yaml` empty
- test files: `client/src/lib/hooks/multi-agent.test.tsx`, `client/src/lib/multi-agent.test.ts`, `client/src/components/app-shell/nav-multi-agent.test.ts` (+ `format-duration.test.ts` if created)
- insights refs: `client/INSIGHTS.md:21` (`next build` after a runtime shared import), `client/INSIGHTS.md:53-57,79,86` (nav exception shape and guard tests, `repoSwitchTarget`), `client/INSIGHTS.md:27-35` (format-usage / RunCostBadge single source), `client/INSIGHTS.md:47` (`useFindingAction` invalidations), `client/INSIGHTS.md:110-111` (renderHook mutation timing), `client/INSIGHTS.md:89` (pure helpers take a translator or return keys)
- depends on: T2
- context:
  - `nav.ts:21-38` (groups) and `:60-72` (SHORTCUTS); the Sidebar renders `section` raw (`vendor/ui/shell/Sidebar.tsx:57`).
  - `shell.json:7,26` already has `globalGroup` and `nav.multi-agent`.
  - `helpers.ts:28` already has `activeKeyFor`, and `repoSwitchTarget` is at `:43-45`.
  - The hooks barrel is at `lib/hooks/index.ts:4-15` (`export *`).
  - `useFindingAction` is at `lib/hooks/reviews.ts:143-170`.
  - `ApiError { code, details }` is at `lib/api.ts:27-36`.
  - `Agent` has `id`, `name`, `description` and `enabled` (`vendor/shared/contracts/knowledge.ts:285-302`).

#### T9: Trace drawer additions   (wave 2, owner: implementer-ui)
- owned globs: `client/src/components/run-trace-drawer/**`, `client/messages/en/runs.json`
- covers: AC-72, 74, 75, 91 (display)
- skills_applied: frontend-architecture, react-best-practices, react-testing-library
- acceptance checks:
  - In `TraceBody`: per-block "≈ N tok (est.)" (all blocks incl. PR description and intent, plus "Diff + task" and the user total), a "Model calls" section (label, model, in, out, cost via `formatUsd`, ms) and a "Rejected by grounding" section (title, `file:start–end`, reason).
  - Missing values show "—".
  - Model text is rendered as plain text.
  - Tests as in the plan §3 T9 row.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run TraceBody RunTraceDrawer`
  - Lockfile diff empty
- test files: `client/src/components/run-trace-drawer/_components/TraceBody/TraceBody.test.tsx` (path per T4's move)
- insights refs: `client/INSIGHTS.md:27-31` (formatUsd "—", `formatTokenCount`), `client/INSIGHTS.md:80` (Prompt assembly section collapsed by default; `formatTokenCount(1500)` = "1.5K")
- depends on: T2, T4
- context:
  - Sections render in `TraceBody.tsx`: stats at `:45-59`, prompt assembly at `:63-81`, tool calls at `:83-93`.
  - `PromptBlock` currently takes label, text and colour.
  - `formatTokens` is in `RunTraceDrawer/helpers.ts:26-27`.
  - The new trace fields are nullish (`RunTrace` in `vendor/shared/contracts/trace.ts`).

#### T10: Seed multi-agent run and e2e assertion updates   (wave 3, owner: implementer-backend)
- owned globs: `server/src/db/seed.ts`, `server/src/db/seed-multi-agent.ts`, `server/test/seed-evals.it.test.ts` (only if its helpers become ambiguous), `e2e/specs/02-repo-pulls-detail.flow.json`, `e2e/specs/04-pr-findings.flow.json`, `e2e/specs/11-pr-smart-diff.flow.json`
- covers: AC-77 (data), AC-74 (seeded traces)
- skills_applied: drizzle-orm-patterns, postgresql-table-design, typescript-expert
- acceptance checks:
  - Seed exactly as in plan §2.5 (idempotency key, Perf run 1 s older, the values, traces with the new fields satisfying `RunTrace`).
  - Read `seed-evals.it.test.ts:42-60` and keep it green.
  - Update flows: 02 `$0.014` to the new `usage_total` text; 04 `:13-16` re-checked; 11 `:18-21` recomputed from the client's latest-per-agent and outside-the-diff logic.
  - JSON stays valid.
  - `cd server && pnpm typecheck && pnpm exec vitest run seed integration` (Docker)
  - The full `./scripts/e2e.sh` run is the wave-3 check (the client is being changed in parallel).
- test files: none new (TW2 covers it); existing seed ITs run
- insights refs: `server/INSIGHTS.md:58,84` (seed outside `if (!pr)`, link step), `server/INSIGHTS.md:60` (latest-review-per-agent rule in three places), `server/INSIGHTS.md:107` (seed values asserted by flows 02/04), `server/INSIGHTS.md:120` (seed never overwrites existing rows), `e2e/INSIGHTS.md:13,19` (flows rely on seeded usage; escape quotes in JSON)
- depends on: T5, T1
- context:
  - The seeded run is at `seed.ts:198-214` (no `durationMs`, no trace), the review at `:217-230` and the findings at `:232-257`.
  - The Security link step is at `:451-472` (only `agentId IS NULL`).
  - Agents are at `:350-412`, and the Performance Reviewer is named exactly `'Performance Reviewer'` (`:372`).
  - Flows: 02 `:8`, 04 `:13-16`, 11 `:18-21`.

#### T11: Configure run page and recent runs   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/multi-agent/page.tsx`, `client/src/app/multi-agent/_components/**`, `client/messages/en/multiAgent.json`, `client/README.md`
- covers: AC-93, 94 (display), 34, 35, 37 (Configure run), 43, 58, 59, 60, 61, 62, 63, 64, 84, 78, 80, 81
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - A thin server `page.tsx` with async `searchParams.pr` renders the `'use client'` `MultiAgentHomeView`, with Configure run and RecentRuns as in plan §2.6.
  - Selection is derived (`selectionByPr[prId] ?? defaultSelection`), with no syncing effect.
  - The retry button uses an i18n label (not `ErrorState`).
  - Add the `client/README.md` route map entries.
  - Tests as in the plan §3 T11 row.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run MultiAgentHome ConfigureRun RecentRuns`
  - Lockfile diff empty
- test files: `client/src/app/multi-agent/_components/MultiAgentHomeView/MultiAgentHomeView.test.tsx`, `…/ConfigureRun/ConfigureRun.test.tsx`, `…/RecentRuns/RecentRuns.test.tsx`
- insights refs: `client/INSIGHTS.md:80` (Checkbox label workaround), `client/INSIGHTS.md:60` (ErrorState English Retry), `client/INSIGHTS.md:13,17` (fireEvent only; keyboard assertions), `client/INSIGHTS.md:90` (toast `role=status` ambiguity), `client/INSIGHTS.md:34` (pass every rendered namespace)
- depends on: T8
- context:
  - Thin-page pattern: `app/eval/[agentId]/page.tsx:4-16`.
  - `useActiveRepo()` returns `{ repoId, repos, activeRepo, reposLoaded }` (`lib/repo-context.tsx:10-16,58`).
  - `usePulls(repoId)` key `["pulls", repoId]` returns `PrMeta[]`, and `id` may be null (`lib/hooks/core.ts:100-110`).
  - `useAgents()` key `["agents"]`.
  - Hooks and helpers come from T8 (`lib/hooks/multi-agent.ts`, `lib/multi-agent.ts`, `components/agent-identity`).

#### T12: Results page (Columns, Tabs, Where agents disagree)   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/multi-agent/[id]/**`, `client/messages/en/multiAgentResults.json`
- covers: AC-44, 45 (UI), 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 65, 66, 67, 68, 69, 70, 87, 89, 90 (UI), 78, 79, 80, 81
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - A thin `page.tsx` with async `params` renders the `'use client'` `MultiAgentResultsView`.
  - Header, ModeSwitch (radiogroup, `localStorage` `dd-multi-agent-mode` read after mount), ColumnsView, TabsView (local tablist; `FindingCard` from `@/components/finding-card` with `extraActions` for the disabled Learn plus "coming with Memory"; no Reply), DisagreeBlock and the `RunTraceDrawer` mount: all as in plan §2.6.
  - Tests as in the plan §3 T12 row.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run MultiAgentResults DisagreeBlock ColumnsView TabsView ModeSwitch`
  - Lockfile diff empty
- test files: `client/src/app/multi-agent/[id]/_components/MultiAgentResultsView/MultiAgentResultsView.test.tsx`, `…/ColumnsView/ColumnsView.test.tsx`, `…/TabsView/TabsView.test.tsx`, `…/DisagreeBlock/DisagreeBlock.test.tsx`, `…/ModeSwitch/ModeSwitch.test.tsx`
- insights refs: `client/INSIGHTS.md:66` (Toggle in `<label>` for a named switch), `client/INSIGHTS.md:65` (non-compact SeverityBadge for a readable label), `client/INSIGHTS.md:23` (Toggle/IconBtn no `disabled`), `client/INSIGHTS.md:32-35` (RunCostBadge plus `runs` namespace in tests), `client/INSIGHTS.md:22` (vitest filter by name, not a bracketed path), `client/INSIGHTS.md:87` (FocusTrapModal / drawer)
- depends on: T8, T4
- context:
  - `RunTraceDrawer` is a default export with props `{ runId, agentName?, prNumber?, findings?, running?, onClose }` and shows the live log via `useRunEvents` when `running`.
  - `FindingCard` needs `repoFullName`/`headSha` for links (taken from `MultiAgentPr.repo_full_name/head_sha`) and reads the `prReview` and `eval` namespaces.
  - `useFindingAction({ findingId, action, prId })`.
  - The detail contract is `MultiAgentRunDetail` (agents with `FindingRecord[]`, groups with cells holding `finding_ids`).

#### T13: PR-page agent picker   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunReviewPicker/**`, `…/[number]/_components/RunReviewDropdown/**` (deleted), `…/[number]/_components/PrDetailHeader/**`, `client/src/app/repos/[repoId]/pulls/[number]/page.tsx` (only if a prop must change), `client/messages/en/prReview.json`
- covers: AC-82, 83, 30, 31 (picker rows), 32, 33, 34, 35, 36, 37 (picker), 78, 80, 81
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library
- acceptance checks:
  - `RunReviewPicker` as in plan §2.6 (trigger plus panel, Escape and outside click, no preselection, Clear, rows with "~Ns" or "—", disabled at 0 or more than 5 with the hint, Manage agents and Configure-with-this-PR links, 1 agent uses the existing single run with `onRunStart`/`onRunsStarted`, 2–5 start a multi-run then push, 409 link, errors keep the selection, empty state).
  - `PrDetailHeader` mounts it in place of `RunReviewDropdown` (`:110-117`) and shows the latest multi-run link.
  - Delete `RunReviewDropdown/` after carrying over the `warnMerged` behaviour.
  - Tests as in the plan §3 T13 row.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run RunReviewPicker PrDetailHeader FindingsTab`
  - Lockfile diff empty
- test files: `…/_components/RunReviewPicker/RunReviewPicker.test.tsx`, `…/_components/PrDetailHeader/PrDetailHeader.test.tsx`
- insights refs: `client/INSIGHTS.md:45` (portal popover when clipped by `overflow:hidden`), `client/INSIGHTS.md:80` (Checkbox label), `client/INSIGHTS.md:17` (keyboard assertions), `client/INSIGHTS.md:81` (message import depth)
- depends on: T8, T4
- context:
  - `RunReviewDropdown` props are at `RunReviewDropdown.tsx:14-33` and `kick` at `:41-49`.
  - `page.tsx:147` passes `onRunStart={() => setTab("findings")}` and `:148` passes `onRunsStarted`.
  - `PrDetailHeader` props are at `PrDetailHeader.tsx:9-19`.
  - `useRunReview()` POSTs `/pulls/:id/review` (`lib/hooks/reviews.ts:128-140`).
  - The Agents page is `/agents`, and Configure run is `/multi-agent?pr=<prId>`.

#### TW1: Integration tests: multi-agent routes and trace   (wave 4, owner: test-writer)
- owned globs: `server/test/multi-agent-runs.it.test.ts`, `server/test/multi-agent-trace.it.test.ts`
- covers: AC-1, 2, 3, 4, 5, 6, 7, 8 (best effort), 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 93, 94, 28, 71, 72, 73, 91
- skills_applied: onion-architecture, fastify-best-practices
- acceptance checks:
  - The ci-source case is mandatory: insert a newer `done` run with `source='ci'` for an agent and PR and assert that `GET /pulls/:id/agent-estimates` still returns the older `source='local'` run. A ci-only agent gets `last_run: null` (AC-93, AC-94).
  - The cases listed in the plan §3 TW1 row, using `buildApp` + `app.inject`, `ScriptedLLMProvider`/`GatedLLM`, and rows inserted directly where faster (explicit `createdAt`).
  - `cd server && pnpm exec vitest run multi-agent` (Docker)
- test files: `server/test/multi-agent-runs.it.test.ts`, `server/test/multi-agent-trace.it.test.ts`
- insights refs: `server/INSIGHTS.md:22,88,92` (mock and scripted providers, `overrides.llm` keys), `server/INSIGHTS.md:62` (no FK on `reviews.agent_id`), `server/INSIGHTS.md:58` (per-test repo and PR), `server/INSIGHTS.md:111` (insert rows directly)
- depends on: T7, T10
- context:
  - `ScriptedLLMProvider(scriptFn, { id?, costUsd? })` is at `test/helpers/scripted-llm.ts:17-25` (10 in / 5 out per call).
  - `GatedLLM.release()` is at `test/helpers/eval.ts:49-61`.
  - The reaper is reached via `new ReviewService(container).reapStaleRuns()` (`app.ts:83`).
  - The routes are in the plan §2.4 table.

#### TW2: Integration test: seeded multi-agent run   (wave 4, owner: test-writer)
- owned globs: `server/test/seed-multi-agent.it.test.ts`
- covers: AC-77
- skills_applied: drizzle-orm-patterns
- acceptance checks:
  - Seed twice gives identical counts.
  - The seeded detail has 2 agents, the `src/api/users.ts:45` group is not a conflict, and the `src/config.ts:12` group is a conflict with Perf `did_not_flag`.
  - Totals are 9200 ms and 0.025.
  - `cd server && pnpm exec vitest run seed-multi-agent`
- test files: `server/test/seed-multi-agent.it.test.ts`
- insights refs: `server/INSIGHTS.md:53` (verify seed idempotency by counting rows)
- depends on: T10, T7
- context: plan §2.5.

#### TW3: e2e flow over the seeded multi-agent run   (wave 4, owner: test-writer)
- owned globs: `e2e/specs/14-multi-agent-review.flow.json`, `e2e/README.md`
- covers: AC-43, 44, 49, 54, 64, 65, 68, 77
- skills_applied: e2e conventions (`e2e/AGENTS.md`)
- acceptance checks:
  - The flow as in the plan §3 TW3 row.
  - Read-only, no model call, clicks only above the fold, `wait --text` after each `wait --url`, no uppercase-CSS labels, valid JSON.
  - Add a coverage row in `e2e/README.md`.
  - `./scripts/e2e.sh` passes all 14 flows. Revert `client/pnpm-lock.yaml` if it was rewritten.
  - The main session adds the `e2e/docs/specs/README.md` index line linking SPEC-04 (`e2e/AGENTS.md:33-34`).
- test files: `e2e/specs/14-multi-agent-review.flow.json`
- insights refs: `e2e/INSIGHTS.md:9` (ports), `e2e/INSIGHTS.md:19` (JSON quotes), `e2e/INSIGHTS.md:26` (wait before click), `e2e/INSIGHTS.md:28` (1280x577 viewport), `e2e/INSIGHTS.md:34` (uppercase labels)
- depends on: T10, T11, T12
- context:
  - Nav entries are real `<a>` links.
  - The seeded multi-run is on `acme/payments-api` PR #482 with the Security and Performance Reviewers.
  - The conflict group is `src/config.ts:12` "Hardcoded Stripe secret key in commit".

#### D1: Docs for the reviewer-core pipeline and the server multi-run flow   (wave 4, owner: doc-writer)
- owned globs: `reviewer-core/docs/pipeline.md`, `reviewer-core/docs/README.md`, `server/docs/**`
- covers: documentation for AC-71..76, 85–90, 91, 92, 93, 94
- skills_applied: mermaid-diagram (optional pipeline and flow diagrams)
- acceptance checks:
  - `reviewer-core/docs/pipeline.md` is created and linked from `reviewer-core/docs/README.md`. It fills the dangling "Read When" link in `agent-runner/CLAUDE.md`. Content:
    - the stages: `assemblePrompt` with the injection guard and fenced untrusted blocks, then single-pass or map-reduce `completeStructured`, then `reduceReviews`, then the mandatory `groundFindings` gate, then `scoreFromFindings` over survivors, then deterministic `countBlockers`;
    - the outcome fields, including the optional `calls` and `dropped`;
    - the event stream, including `result` events carrying `data.modelCall`;
    - the optional `ReviewInput.now`;
    - an explicit "Invariants (unchanged by SPEC-04)" list;
    - a note that `server` and `agent-runner` compile this source.
  - Server: a page under `server/docs/` following `server/docs/README.md`'s layout, added to its index. It covers:
    - the multi-agent run lifecycle (routes, start transaction + advisory lock, 409 code `multi_agent_run_active`, parallel fan-out only for multi-runs, derived active status, the reaper);
    - the grouping rule with the approved constants and examples;
    - conflict and cell states;
    - totals;
    - the estimate rule (`source='local'` done runs only; CI runs ignored);
    - the trace additions (`prompt_block_tokens` as `ceil(utf8 bytes / 4)` estimates incl. `diff_and_task`, `model_calls` also on failure, `grounding_rejected`).
  - No edits outside the owned globs. `git diff --stat -- agent-runner` is empty.
- test files: none
- insights refs: `server/INSIGHTS.md:72` (estimate rule), `reviewer-core/INSIGHTS.md:4,6` (prompt invariants)
- depends on: T3, T6, T7, T10
- context: plan §2.1 (engine), §2.4 (server design), §2.5 (seed example: 9.2 s, $0.025, one agreement and one conflict group).

#### Wave table

| wave | tasks | status | check after the wave |
|---|---|---|---|
| 1 | T1, T2, T3, T4 | pending | `diff server/src/vendor/shared/contracts/multi-agent.ts client/src/vendor/shared/contracts/multi-agent.ts` empty; `trace.ts` new fields match. `cd reviewer-core && npm run typecheck && npm test`. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`. Agent-runner check (finding 18: `reviewer-core` `npm ci` if `node_modules` is missing, then `cd agent-runner && pnpm typecheck && pnpm test`) green, and `git diff --stat -- agent-runner` empty. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`. `git diff --stat -- client/pnpm-lock.yaml` empty |
| 2 | T5, T6, T8, T9 | pending | `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test` (Docker; existing ITs green after the migration). `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run && ./node_modules/.bin/next build`. Lockfile clean |
| 3 | T7, T10, T11, T12, T13 | pending | Server typecheck + unit + IT lanes. Client tsc + vitest + `next build`. `./scripts/e2e.sh` (13 flows, with 02/04/11 updated) green. Revert `client/pnpm-lock.yaml` if it was rewritten. `git diff --stat -- agent-runner` is empty, the agent-runner check (finding 18: `reviewer-core` `npm ci` first if needed, then `cd agent-runner && pnpm typecheck && pnpm test`) is green, no `ci/` dir was created, and `vendor/ui` changed only in `nav.ts` |
| 4 | D1 (doc-writer); TW1, TW2, TW3 (only with `--with-tests`; otherwise reassign to implementers, see §4) | pending | D1: `reviewer-core/docs/pipeline.md` exists and is linked from `reviewer-core/docs/README.md`; server docs are indexed in `server/docs/README.md`; `git diff --stat -- agent-runner` is empty. Tests: `cd server && pnpm exec vitest run multi-agent seed-multi-agent`; `./scripts/e2e.sh` (14 flows) |
| 5 | main session wrap-up | pending | **First `git fetch origin && git rebase origin/main`** (§5, merge collisions with a parallel `ci` module). If `main` gained a migration, regenerate T5's migration on top (never renumber by hand) and re-run `pnpm db:migrate`. Contract diff again. Lockfiles clean (incl. `agent-runner/pnpm-lock.yaml`). Full lanes: reviewer-core, server unit + IT, client tsc/vitest/build, the agent-runner check (finding 18: `reviewer-core` `npm ci` if needed, then `cd agent-runner && pnpm typecheck && pnpm test`) with no diff under `agent-runner/` (AC-92), and e2e. `plan-verifier`, then fixes, then `architecture-reviewer` (≤3 iterations), then `/pr-self-review`. Spec `Status: implemented` and index statuses in `server/specs`, `client/specs`, `reviewer-core/specs`, plus the `e2e/docs/specs` index line. `/engineering-insights` for server, client, reviewer-core and e2e, incl. recording nav exception #5 in `client/INSIGHTS.md`. Conventional Commits. Push to `origin`, then `gh pr create --repo MaxDMT16/dev-digest` |

Next step for the executing session: Wave 1 (T1, T2, T3, T4)
