# Implementation Plan: Product eval pipeline for reviewer agents (SPEC-03)

Status: implemented
Spec: [server/specs/2026-12-12-eval-pipeline.md](../../server/specs/2026-12-12-eval-pipeline.md) (SPEC-03, approved; the client index links to it)
Branch: `feat/eval-pipeline`. Author: `implementation-planner`. Decisions D1-D13 come from the `/sdd-plan` interview of 2026-12-12. D14-D16 and the confirmation of assumptions A1-A7 came from the user later the same day (2026-12-12). None of them are revisited here.

## Implementation Plan: Product eval pipeline
**Size:** medium+ — **Risk triggers:** DB schema + migrations (drops the unused `eval_cases`/`eval_runs` scaffold and creates four tables); shared Zod contract in both `vendor/shared` copies (new `contracts/eval.ts`, old `Eval*` shapes removed); DI/adapters (LLM provider options in `adapters/llm/openai.ts`, `adapters/llm/anthropic.ts`, new `Container.llmForEval`); review orchestration that calls `reviewer-core` (`reviewPullRequest`); 14 new routes and a new server module; agent version write path (Promote); four new screens/surfaces and new client data hooks; approved exception to the `src/vendor/ui/nav.ts` do-not-touch rule; i18n message structure (`eval.json`); seed data.
**Spec status:** exists at `server/specs/2026-12-12-eval-pipeline.md` (approved; `server/specs/README.md:20`, `client/specs/README.md:21`).

### Requirements review
**Verdict:** READY WITH ASSUMPTIONS

Findings (1-10 come from the interview digest and are resolved by the decisions noted; 11-20 are new and are handled by the assumptions below):

1. AC-42/AC-47 "exactly one model call, no retry": `reviewPullRequest` re-prompts on a schema failure up to `maxRetries` (default 2, `reviewer-core/src/review/run.ts:30-32,130,186`), and `OpenRouterProvider` builds the OpenAI SDK client with `maxRetries: opts.maxRetries ?? 2` and `timeout: opts.timeoutMs ?? 90_000` (`reviewer-core/src/llm/openrouter.ts:51-56`). Resolved by **D3**: an uncached eval provider plus `strategy: 'single-pass'`, `maxRetries: 0`.
2. AC-35/36 versus recall/precision: `ReviewOutcome` gives `review.findings` (kept) and `dropped[]` (`run.ts:100-118`). Resolved by **D4**. `reviewer-core` does not change.
3. AC-41/73/91: `agent_versions.config_json.skills` holds bare ids (`server/src/modules/agents/repository.ts:150-169,204-207`); seeded agents have no `agent_versions` row. Resolved by **D5**: every eval run stores its own config snapshot.
4. The unused scaffold `server/src/db/schema/eval.ts:7-35` and the contracts `knowledge.ts:49-84` and `eval-ci.ts:19-89` (both copies) are referenced only by `server/test/contracts.test.ts:12,174-189` and the barrel comment `server/src/vendor/shared/index.ts:7`. Resolved by **D6**: replace them.
5. The vendored `Modal` (`client/src/vendor/ui/kit/Modal.tsx:19-67`) renders in place, with `role="dialog"`, and has no focus trap, Escape handling or focus return. `ConfirmDialog` (`client/src/components/ConfirmDialog/ConfirmDialog.tsx:29-41`) focuses Cancel and closes on Escape, but it neither traps focus nor returns it. Resolved by **D11**.
6. No line-diff library is installed. Resolved by **D8**.
7. AC-60 needs an edit to `client/src/vendor/ui/nav.ts:29-36,59-70`, an approved exception (`client/INSIGHTS.md:49-53`). `FlaskConical` is already an `IconName` (`client/src/vendor/ui/icons.tsx:31`). The free g-key is `e` (taken: p, x, s, a, c).
8. AC-78 needs a real model. Resolved by **D9**: a hermetic test plus a manual run whose results go into a report.
9. A stored `pr_files.patch` starts at `@@` with no header (`server/INSIGHTS.md:14`). The case diff is rebuilt with a `diff --git`/`---`/`+++` header, the same recipe as `server/src/modules/reviews/diff-loader.ts:32-44`. The eval module copies the recipe and does not import it.
10. The response serializer validates responses (`server/src/app.ts:63-66`, `server/INSIGHTS.md:11`), so response records carry no `.max()`. Stored jsonb is read with `safeParse` (`server/INSIGHTS.md:74`). The global `bodyLimit` is 1 MB (`server/src/app.ts:47-50`).
11. **Seeded findings have no agent.** The seeded review for PR #482 is inserted without `agentId` (`server/src/db/seed.ts:208-221`), and `reviews.agent_id` has no FK (`server/src/db/schema/reviews.ts:17`). AC-5 ("assign the case to the agent that produced the finding") therefore cannot be met for seeded findings, or for findings whose agent was deleted. → **A1** (confirmed) answers 422 in that case. **D14** links the seeded PR #482 review and its seeded `agent_runs` row (`seed.ts:189-205`, column `agentId`) to the Security Reviewer, so the demo PR works.
12. **The studio OpenAI and Anthropic adapters retry on their own.** Each structured attempt is wrapped in `withRetry(() => withTimeout(...))` (`server/src/adapters/llm/openai.ts:96-110`; `anthropic.ts:99-117`). The SDK clients are built with default retries (`openai.ts:51-53`, `anthropic.ts:45-46`), and `buildLlm` passes no options (`server/src/platform/container.ts:240-263`). D3 ("SDK maxRetries 0") therefore needs additive constructor options on both adapters. With no options passed, behaviour stays exactly as today. → Assumption **A2**.
13. `reviewPullRequest` does not pass `timeoutMs` to `completeStructured` (`run.ts:181-188`), and `OpenRouterProvider` ignores the per-request timeout (`openrouter.ts:59-116`). The 120 s limit (AC-85) is therefore enforced by (a) a `Promise.race` in the eval executor at 120 000 ms and (b) a provider-level timeout of 125 000 ms. The race always settles first, so the reason is deterministic, and the SDK aborts the hanging request soon after. `withTimeout` alone would let the request run on (`server/INSIGHTS.md:20`).
14. **AC-91 cannot happen under D5.** Every run made by this feature records `skills` (possibly `[]`). AC-91 applies only to a snapshot whose `skills` is `null`. The contract keeps `skills` nullable, and the path is covered by an integration test with a hand-made snapshot row.
15. **Skill versions cannot be pinned on an agent.** `agent_skills` links skill ids only (`agents/repository.ts:194-207`). Promote copies skill ids and their order. If a skill's body changed after the run, the promoted version uses the current body. → **D15**: the Promote confirmation lists this drift, from server-computed `promote.skill_drift`.
16. **AC-26 message.** A body over the limit reaches the generic branch of the error handler (`server/src/app.ts:173-177`) as `internal_error` with Fastify's text, which does not name the limit. The eval plugin maps `FST_ERR_CTP_BODY_TOO_LARGE` itself (see Design).
17. **"Files" input (AC-6, AC-11, AC-23).** The spec defines the input but not its use in the prompt. The plan passes case files as fenced `projectDocs` (`reviewer-core/src/prompt.ts:80-98`, one `wrapUntrusted` block per file). They are frozen case inputs, not live repository documents, so the "repo context" Non-goal is respected. → Assumption **A3**.
18. **Run case on an unsaved case (AC-19).** There is nothing stored to run. → Assumption **A4**.
19. **The FindingCard sits inside the shortcut handlers.** `FindingsPanel` handles global `a`/`d`/`j`/`k` keys, ignoring only INPUT/TEXTAREA (`FindingsPanel.tsx:53-54` per digest), and the card is clickable. A modal mounted from the card must stop `keydown` and `click` propagation, otherwise pressing `a` on a modal button accepts the finding.
20. `drizzle-kit generate` asks interactively ("created or renamed?") when a diff drops and adds tables or columns together. An implementer agent cannot answer that prompt. → The migration is generated in **two steps** (drop, then create). Neither step prompts.

Lesser notes: `agents.version` may not change when only skill links change (not verified, digest finding 3), so two runs can show the same `vN` with different skills. Compare uses the run snapshots, so this stays correct, but the label can confuse users (Risks). `ErrorState` has a hard-coded English "Retry" (`client/INSIGHTS.md:56`), which is an accepted exception to the i18n NFR.

**Recommendations**
- Reuse, don't rebuild: `reviewPullRequest` (`reviewer-core/src/review/run.ts:128`), `parseUnifiedDiff` (`server/src/adapters/git/diff-parser.ts:14-79`, injected), `container.skillsRepo.resolvedForAgent` + `formatSkillBlock` (wired in the composition root), the `ReviewService.reapStaleRuns` boot pattern (`server/src/app.ts:71-86`), the per-route rate limit (`reviews/routes.ts:29`), `ConflictError`/`ValidationError`/`AppError` (`server/src/platform/errors.ts:7-35`), `ConfirmDialog`, vendored `MetricCard`/`Sparkline`/`LineChart`/`Tabs`/`Toggle`/`Checkbox`/`Textarea`/`EmptyState`/`ErrorState`/`Skeleton`, and `formatUsd` (`client/src/lib/format-usage.ts`).
- Keep every derived number on the server, in pure functions: deltas, regressions, the compare skill diff, `is_current_config` and cost aggregation. The client only formats. This keeps the determinism NFR in one tested place.
- Do the work in this order: contracts and schema first, then the pure scoring core with exhaustive tests, then the executor, then the routes. The UI follows the same order: foundation, editor, tab, dashboard.
- Not in scope, kept out: "Run all agents", skill-owned cases, an e2e flow (D2), any `reviewer-core` change.

**Answers received (Interview result):** D1 multi-agent; D2 implementers write the tests for the ACs they cover (no test-writer, no e2e flow); D3 one call with a 120 s limit through an uncached eval provider; D4 scoring sets; D5 run config snapshot and Promote from it; D6 schema replacement; D7 polling, no SSE; D8 hand-written LCS; D9 hermetic sensitivity test plus a manual report; D10 seed of 8 to 20 cases on the Security Reviewer; D11 focus-trap wrapper with `ConfirmDialog` reuse; D12 a read-only draft endpoint; D13 rate limits and null cost.

**Later user decisions (2026-12-12):**
- **D14:** the seed links the sample PR #482 review, and the seeded `agent_runs` row, to the built-in Security Reviewer (agent id looked up by name). "Turn into eval case" then works on the demo PR after seeding. The link is applied as an UPDATE outside `if (!pr)`, so an existing dev DB gets it on `pnpm db:seed`. A DB that has not been reseeded keeps the old null agent and gets A1's 422.
- **D15:** the Promote confirmation warns about skill drift. It lists each snapshot skill whose current version differs from the version recorded in the run, and each snapshot skill that no longer exists. The server returns this as `EvalRunComparison.promote.skill_drift`, and the UI shows it in the Promote confirm dialog. It is a decision in the AC-75/AC-91 area; there is no new AC id.
- **D16:** the manual AC-78 real-model run uses the Security Reviewer's seeded provider and model (`DEFAULT_PROVIDER`/`DEFAULT_MODEL` in the seed), with about 3 runs of 10 cases.

**Confirmed assumptions (user, 2026-12-12; A1-A7 confirmed as written)**
- **A1** (finding 11): when the finding's review has no `agent_id`, or that agent no longer exists in the workspace, `GET /findings/:id/eval-case-draft` answers `422 eval_agent_unknown` ("The agent that produced this finding is unknown, so a case cannot be created from it"). The card shows that message, and nothing is stored. After D14, seeded PR #482 findings resolve to the Security Reviewer once the DB is (re)seeded. There is no agent picker.
- **A2** (finding 12): `OpenAIProvider` and `AnthropicProvider` get an optional second constructor argument `{ sdkMaxRetries?, retries?, timeoutMs? }`. Only `Container.llmForEval` passes it.
- **A3** (finding 17): case files are passed to the model as fenced `projectDocs` (`{ path, content }`).
- **A4** (finding 18): Run case is enabled only for a stored case with no unsaved edits. Otherwise it is disabled with the hint "Save the case first, or turn on Run on save".
- **A5:** Save rejects a diff that parses to no file with a hunk (`422 eval_invalid_diff`). A header-less `@@` patch would otherwise always score 0 grounding. Cases built from findings get the header rebuilt.
- **A6:** Promote sets the agent's skill links to the snapshot's skills, in order and enabled. Skills that are currently linked but not in the snapshot stay linked as disabled. Snapshot skills that no longer exist in the workspace are skipped and named in the response.
- **A7:** "expected N findings, got M": N = the number of `must_find` expectations, M = the post-gate findings (D4).

### Execution mode
**multi-agent** (user choice in D1, "use /sdd-implement"). This fits because the backend and UI halves have separate file sets and can run side by side once the contracts land. Every wave holds at most one UI task, so `client/messages/en/eval.json` always has a single owner per wave.

### 1. Context & goals / non-goals
**Goal:** users turn judged findings into eval cases, run an agent over a frozen case set with one model call per case, and get mechanical recall, precision, citation accuracy and invalid citations. They can then compare two runs and promote the newer configuration. Seeded cases on the Security Reviewer support a sensitivity check.

**Non-goals (spec):** "Run all agents"; skill-owned cases; LLM-as-judge or matching on severity/category/title; CI evals, export to CI, MCP tools; repository context in eval runs; line tolerance; automatic retry; multi-user permissions; changes to the normal review flow, accept/dismiss, or agent config editing other than Promote; locales other than English. **Plan non-goals:** e2e flow (D2), SSE (D7), `reviewer-core` changes, new dependencies (D8), touching `PluginEvalCase` (`productionize.ts`), `conformance_checks` or `composed_reviews` (`server/src/db/schema/eval.ts:37-56`).

### 2. Design

#### 2.1 Shared contract `contracts/eval.ts` (both copies, byte-identical)
New file `server/src/vendor/shared/contracts/eval.ts` and `client/src/vendor/shared/contracts/eval.ts`, exported from both `index.ts` barrels (`export * from './contracts/eval.js';`). Remove `EvalPerTrace`, `EvalRun`, `EvalOwnerKind`, `EvalCase` from both `knowledge.ts` (`:49-84`). Remove `EvalCaseInput`, `EvalRunRecord`, `EvalRunResult`, `EvalTrendPoint`, `EvalDashboard`, plus the `EvalRun, EvalOwnerKind` import, from both `eval-ci.ts` (`:3,15-89`). Leave the rest of `eval-ci.ts` as it is. Update the barrel comment (`index.ts:7`). Rules: no `.default()` (`server/INSIGHTS.md:12`); response records have no `.max()`.

```ts
import { z } from 'zod';
import { Severity, FindingCategory } from './findings.js';
import { Provider } from './knowledge.js';

/**
 * Product eval pipeline (SPEC-03, server/specs/2026-12-12-eval-pipeline.md).
 * Request bodies validate input; response records carry no `.max()` so stored
 * user/model text can never fail response serialization. No `.default()`.
 */

// ---- Expectations (AC-12, AC-13) ----
export const EvalExpectationKind = z.enum(['must_find', 'must_not_flag']);
export type EvalExpectationKind = z.infer<typeof EvalExpectationKind>;

export const EvalExpectation = z
  .object({
    kind: EvalExpectationKind,
    file: z.string().min(1),
    start_line: z.number().int().min(1),
    end_line: z.number().int().min(1).optional(),
    severity: Severity.optional(),
    category: FindingCategory.optional(),
    title: z.string().optional(),
  })
  .refine((e) => e.end_line === undefined || e.end_line >= e.start_line, {
    message: 'end_line must not be below start_line',
    path: ['end_line'],
  });
export type EvalExpectation = z.infer<typeof EvalExpectation>;
export const EvalExpectations = z.array(EvalExpectation);

// ---- Case inputs (AC-5, AC-16, AC-23) ----
export const EvalCaseFile = z.object({ path: z.string().min(1), content: z.string() });
export type EvalCaseFile = z.infer<typeof EvalCaseFile>;

/** Stored/returned inputs. `diff` may be '' only in an unsaved draft (AC-10). */
export const EvalCaseInputs = z.object({
  diff: z.string(),
  files: z.array(EvalCaseFile),
  pr_title: z.string(),
  pr_description: z.string(),
});
export type EvalCaseInputs = z.infer<typeof EvalCaseInputs>;

/** Inputs accepted on save: a non-blank diff is required (AC-16). */
export const EvalCaseInputsBody = EvalCaseInputs.extend({
  diff: z.string().refine((s) => s.trim().length > 0, { message: 'A diff is required' }),
  files: z.array(EvalCaseFile).max(20),
});

export const EvalCaseCreateBody = z.object({
  name: z.string().trim().min(1).max(200),
  draft: z.boolean().optional(),
  source_finding_id: z.string().uuid().nullish(),
  inputs: EvalCaseInputsBody,
  expectations: EvalExpectations,
});
export type EvalCaseCreateBody = z.infer<typeof EvalCaseCreateBody>;

export const EvalCaseUpdateBody = z.object({
  name: z.string().trim().min(1).max(200),
  inputs: EvalCaseInputsBody,
  expectations: EvalExpectations,
});
export type EvalCaseUpdateBody = z.infer<typeof EvalCaseUpdateBody>;

// ---- Results (AC-19, AC-21, AC-38, AC-47, AC-81, AC-85) ----
export const EvalResultStatus = z.enum(['pass', 'fail', 'error']);
export type EvalResultStatus = z.infer<typeof EvalResultStatus>;
export const EvalRunCaseStatus = z.enum(['pending', 'pass', 'fail', 'error']);
export type EvalRunCaseStatus = z.infer<typeof EvalRunCaseStatus>;

export const EvalCaseCounts = z.object({
  must_find_total: z.number().int(),
  must_find_matched: z.number().int(),
  true_positives: z.number().int(),
  must_not_flag_hits: z.number().int(),
  unexpected_findings: z.number().int(),
  findings_returned: z.number().int(),
  findings_grounded: z.number().int(),
  invalid_citations: z.number().int(),
});
export type EvalCaseCounts = z.infer<typeof EvalCaseCounts>;

export const EvalResultFinding = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  severity: z.string(),
  category: z.string(),
  title: z.string(),
  /** Survived the review's grounding gate (scored for recall/precision, D4). */
  kept: z.boolean(),
  /** start_line inside a new-side hunk of the same file (citation accuracy, D4). */
  grounded: z.boolean(),
});
export type EvalResultFinding = z.infer<typeof EvalResultFinding>;

export const EvalCaseResult = z.object({
  status: EvalResultStatus,
  error_reason: z.string().nullable(),
  /** Number of must_find expectations. */
  expected_count: z.number().int(),
  /** Post-gate findings; null when the case ended in error. */
  got_count: z.number().int().nullable(),
  counts: EvalCaseCounts.nullable(),
  findings: z.array(EvalResultFinding),
  duration_ms: z.number().int(),
  /** null = unknown, never 0. */
  cost_usd: z.number().nullable(),
  ran_at: z.string(),
  /** null = single-case run (Run case / Run on save, AC-21). */
  run_id: z.string().nullable(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResult>;

// ---- Cases ----
export const EvalCase = z.object({
  id: z.string(),
  agent_id: z.string(),
  name: z.string(),
  draft: z.boolean(),
  source_finding_id: z.string().nullable(),
  inputs: EvalCaseInputs,
  expectations: EvalExpectations,
  last_result: EvalCaseResult.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type EvalCase = z.infer<typeof EvalCase>;

export const EvalCaseList = z.object({
  dataset_version: z.number().int(),
  cases: z.array(EvalCase),
});
export type EvalCaseList = z.infer<typeof EvalCaseList>;

/** GET /findings/:id/eval-case-draft — read-only, never writes (D12). */
export const EvalCaseDraft = z.object({
  agent: z.object({ id: z.string(), name: z.string() }),
  existing_case: EvalCase.nullable(),
  draft: z
    .object({
      name: z.string(),
      draft: z.boolean(),
      source_finding_id: z.string(),
      inputs: EvalCaseInputs,
      expectations: EvalExpectations,
    })
    .nullable(),
  missing_patch: z.boolean(),
});
export type EvalCaseDraft = z.infer<typeof EvalCaseDraft>;

// ---- Runs (AC-39..AC-50) ----
export const EvalSkillRef = z.object({ id: z.string(), name: z.string(), version: z.number().int() });
export type EvalSkillRef = z.infer<typeof EvalSkillRef>;

export const EvalConfigSnapshot = z.object({
  config_version: z.number().int(),
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  /** null = skills not recorded (AC-91). */
  skills: z.array(EvalSkillRef).nullable(),
});
export type EvalConfigSnapshot = z.infer<typeof EvalConfigSnapshot>;

/** Fractions 0..1; null = denominator 0 ("n/a", AC-37). */
export const EvalMetrics = z.object({
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  citation_accuracy: z.number().nullable(),
  invalid_citations: z.number().int(),
  unexpected_findings: z.number().int(),
});
export type EvalMetrics = z.infer<typeof EvalMetrics>;

export const EvalRunStatus = z.enum(['running', 'completed', 'failed']);
export type EvalRunStatus = z.infer<typeof EvalRunStatus>;

export const EvalRunSummary = z.object({
  id: z.string(),
  agent_id: z.string(),
  status: EvalRunStatus,
  started_at: z.string(),
  finished_at: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  config_version: z.number().int(),
  dataset_version: z.number().int(),
  provider: Provider,
  model: z.string(),
  case_count: z.number().int(),
  finished_count: z.number().int(),
  passed_count: z.number().int(),
  failed_count: z.number().int(),
  error_count: z.number().int(),
  metrics: EvalMetrics,
  /** Sum of known case costs; null = unknown (never 0). */
  cost_usd: z.number().nullable(),
  /** true when at least one executed case had an unknown cost (AC-50). */
  cost_partial: z.boolean(),
  failure_reason: z.string().nullable(),
});
export type EvalRunSummary = z.infer<typeof EvalRunSummary>;

export const EvalRunCaseResult = z.object({
  position: z.number().int(),
  case_id: z.string().nullable(),
  case_name: z.string(),
  status: EvalRunCaseStatus,
  result: EvalCaseResult.nullable(),
});
export type EvalRunCaseResult = z.infer<typeof EvalRunCaseResult>;

export const EvalRunDetail = EvalRunSummary.extend({
  config: EvalConfigSnapshot,
  results: z.array(EvalRunCaseResult),
});
export type EvalRunDetail = z.infer<typeof EvalRunDetail>;

// ---- Agent summary, dashboard (AC-54, AC-61..AC-70) ----
export const EvalPeriodQuery = z.object({ days: z.enum(['7', '30', '90']).optional() });
export type EvalPeriodQuery = z.infer<typeof EvalPeriodQuery>;

export const EvalMetricKey = z.enum(['recall', 'precision', 'citation_accuracy']);
export type EvalMetricKey = z.infer<typeof EvalMetricKey>;

/** latest − previous, as fractions; null when either side is n/a. */
export const EvalMetricDeltas = z.object({
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  citation_accuracy: z.number().nullable(),
});
export type EvalMetricDeltas = z.infer<typeof EvalMetricDeltas>;

export const EvalRegression = z.object({ metric: EvalMetricKey, drop_pp: z.number() });
export type EvalRegression = z.infer<typeof EvalRegression>;

export const EvalAgentSummary = z.object({
  agent: z.object({
    id: z.string(),
    name: z.string(),
    provider: Provider,
    model: z.string(),
    version: z.number().int(),
  }),
  dataset_version: z.number().int(),
  cases_total: z.number().int(),
  confirmed_cases: z.number().int(),
  latest: EvalRunSummary.nullable(),
  previous: EvalRunSummary.nullable(),
  deltas: EvalMetricDeltas.nullable(),
  regressions: z.array(EvalRegression),
  active_run: EvalRunSummary.nullable(),
  /** Total cost of the latest completed run; null = unknown (AC-57). */
  estimated_cost_usd: z.number().nullable(),
  /** Runs started within the period, newest first (AC-66, AC-67). */
  runs: z.array(EvalRunSummary),
});
export type EvalAgentSummary = z.infer<typeof EvalAgentSummary>;

export const EvalTrendPoint = z.object({
  run_id: z.string(),
  started_at: z.string(),
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  citation_accuracy: z.number().nullable(),
});
export type EvalTrendPoint = z.infer<typeof EvalTrendPoint>;

export const EvalAgentCard = z.object({
  agent_id: z.string(),
  name: z.string(),
  provider: Provider,
  model: z.string(),
  cases_total: z.number().int(),
  latest: EvalRunSummary.nullable(),
  trend: z.array(EvalTrendPoint),
});
export type EvalAgentCard = z.infer<typeof EvalAgentCard>;

export const EvalDashboardRun = EvalRunSummary.extend({ agent_name: z.string() });
export type EvalDashboardRun = z.infer<typeof EvalDashboardRun>;

export const EvalDashboard = z.object({
  agents: z.array(EvalAgentCard),
  recent_runs: z.array(EvalDashboardRun),
});
export type EvalDashboard = z.infer<typeof EvalDashboard>;

// ---- Compare and Promote (AC-71..AC-76, AC-89..AC-91) ----
export const EvalCompareQuery = z.object({ a: z.string().uuid(), b: z.string().uuid() });
export type EvalCompareQuery = z.infer<typeof EvalCompareQuery>;

export const EvalSkillChange = z.object({
  id: z.string(),
  name: z.string(),
  change: z.enum(['added', 'removed', 'version_changed']),
  old_version: z.number().int().nullable(),
  new_version: z.number().int().nullable(),
});
export type EvalSkillChange = z.infer<typeof EvalSkillChange>;

/** D15: a snapshot skill whose current version differs from the run's; current_version null = no longer exists. */
export const EvalSkillDrift = z.object({
  id: z.string(),
  name: z.string(),
  run_version: z.number().int(),
  current_version: z.number().int().nullable(),
});
export type EvalSkillDrift = z.infer<typeof EvalSkillDrift>;

export const EvalRunWithConfig = z.object({ run: EvalRunSummary, config: EvalConfigSnapshot });
export type EvalRunWithConfig = z.infer<typeof EvalRunWithConfig>;

export const EvalRunComparison = z.object({
  old: EvalRunWithConfig,
  new: EvalRunWithConfig,
  deltas: EvalMetricDeltas.extend({ cost_usd: z.number().nullable() }),
  provider_changed: z.boolean(),
  model_changed: z.boolean(),
  /** null when either run has no recorded skills. */
  skill_changes: z.array(EvalSkillChange).nullable(),
  dataset_mismatch: z.boolean(),
  promote: z.object({
    run_id: z.string(),
    config_version: z.number().int(),
    is_current_config: z.boolean(),
    skills_recorded: z.boolean(),
    /** D15: drift of the newer run's snapshot skills vs their current versions; [] when none or not recorded. */
    skill_drift: z.array(EvalSkillDrift),
  }),
});
export type EvalRunComparison = z.infer<typeof EvalRunComparison>;

export const EvalPromoteResult = z.object({
  agent_id: z.string(),
  version: z.number().int(),
  skills_kept_current: z.boolean(),
  skipped_skills: z.array(z.string()),
});
export type EvalPromoteResult = z.infer<typeof EvalPromoteResult>;
```

#### 2.2 Routes (new module `server/src/modules/eval`)
All routes resolve the agent as `(workspaceId, agentId)` first. If it is not found: `404 not_found` and no model call (AC-51). Errors use the standard shape `{ error: { code, message, details? } }` (AC-52). Path params are local `z.object({ id: z.string().uuid(), caseId|runId: z.string().uuid() })` in `routes.ts`.

| Method | Path | In | 2xx out | Errors |
|---|---|---|---|---|
| GET | `/agents/:id/eval-cases` | — | 200 `EvalCaseList` | 404 |
| POST | `/agents/:id/eval-cases` | `EvalCaseCreateBody` | 201 `EvalCase` | 404 (agent or source finding outside the workspace), 409 `eval_case_name_taken`, 409 `eval_case_exists_for_finding`, 422 `validation_error` / `eval_invalid_diff`, 413 `payload_too_large` |
| GET | `/agents/:id/eval-cases/:caseId` | — | 200 `EvalCase` | 404 |
| PUT | `/agents/:id/eval-cases/:caseId` | `EvalCaseUpdateBody` | 200 `EvalCase` | 404, 409 name, 422, 413 |
| DELETE | `/agents/:id/eval-cases/:caseId` | — | 204 | 404 |
| POST | `/agents/:id/eval-cases/:caseId/confirm` | — | 200 `EvalCase` | 404 |
| POST | `/agents/:id/eval-cases/:caseId/run` (rate limit 10/min) | — | 200 `EvalCaseResult` | 404, 409 `eval_run_in_progress`, 500 `config_error` |
| GET | `/findings/:id/eval-case-draft` | — | 200 `EvalCaseDraft` | 404, 422 `eval_finding_not_judged`, 422 `eval_agent_unknown` (A1) |
| POST | `/agents/:id/eval-runs` (rate limit 10/min) | — | 202 `EvalRunSummary` (status `running`, `case_count`) | 404, 409 `eval_run_in_progress`, 422 `eval_no_cases`, 422 `eval_too_many_cases` (details `{ max: 20, confirmed }`), 500 `config_error` |
| GET | `/agents/:id/eval-runs/compare?a&b` | `EvalCompareQuery` | 200 `EvalRunComparison` | 404 (either run not of this agent) |
| GET | `/agents/:id/eval-runs/:runId` | — | 200 `EvalRunDetail` | 404 |
| POST | `/agents/:id/eval-runs/:runId/promote` | — | 200 `EvalPromoteResult` | 404, 409 `eval_run_not_completed`, 409 `eval_already_current` |
| GET | `/agents/:id/eval-summary?days=7\|30\|90` | `EvalPeriodQuery` (default 30) | 200 `EvalAgentSummary` | 404 |
| GET | `/eval/dashboard` | — | 200 `EvalDashboard` | — |

AC-26: the eval plugin registers an encapsulated `setErrorHandler`. It maps `err.code === 'FST_ERR_CTP_BODY_TOO_LARGE'` to `413 { error: { code: 'payload_too_large', message: 'Case input exceeds the 1 MB request limit (1,048,576 bytes); nothing was saved' } }` and rethrows any other error, so the parent handler in `app.ts:130-178` keeps its behaviour. The IT test must show that other errors still come out unchanged. If delegation does not work in Fastify 5, the fallback is the same branch in `app.ts`, limited to these eval paths.

#### 2.3 Data (Drizzle, `server/src/db/schema/eval.ts`)
Replace `evalCases`/`evalRuns`. Keep `conformanceChecks`/`composedReviews` byte-for-byte. Tables (snake_case columns, `uuid` PK `defaultRandom()`, `timestamptz`):
- `eval_cases`: `id`, `workspace_id` → workspaces (cascade), `agent_id` → agents (cascade), `source_finding_id` → findings (**set null**, AC-9), `name text not null`, `draft boolean not null default false`, `input_diff text not null`, `input_files jsonb not null default '[]'`, `pr_title text not null default ''`, `pr_description text not null default ''`, `expectations jsonb not null default '[]'`, `last_result jsonb` (nullable, an `EvalCaseResult`), `created_at`, `updated_at`. Unique `(agent_id, name)` (AC-15), unique `(source_finding_id)` (AC-8; Postgres allows many NULLs), index `(agent_id)`.
- `eval_datasets`: `agent_id` PK → agents (cascade), `workspace_id`, `version integer not null default 0`, `updated_at`. This holds the dataset version per agent (D6).
- `eval_runs`: `id`, `workspace_id`, `agent_id` → agents (cascade), `status text` (`running|completed|failed`), `config_snapshot jsonb not null`, `config_version int`, `dataset_version int`, `provider text`, `model text`, `case_count`, `finished_count`, `passed_count`, `failed_count`, `error_count` (int, default 0), `recall`/`precision`/`citation_accuracy` (double, nullable), `invalid_citations`, `unexpected_findings` (int default 0), `cost_usd double` nullable, `cost_partial boolean default false`, `failure_reason text`, `started_at`, `finished_at`, `duration_ms`. **Partial unique index** `(agent_id) WHERE status = 'running'` (AC-46). Indexes: `(agent_id, started_at desc)`, `(workspace_id, started_at desc)`.
- `eval_run_results`: `id`, `run_id` → eval_runs (cascade), `case_id` → eval_cases (**set null**, AC-25/AC-40), `position int`, `case_snapshot jsonb not null` (`{ name, inputs, expectations }`, frozen at start, AC-40), `status text` (`pending|pass|fail|error`), `result jsonb` (nullable `EvalCaseResult`), `finished_at`. Unique `(run_id, position)`, index `(case_id)`.

`server/src/db/schema.ts` needs the three edits per table (`server/INSIGHTS.md:16`). **Migration in two steps** (finding 20): (1) remove `evalCases`/`evalRuns` from `schema/eval.ts` and `schema.ts`, run `pnpm db:generate --name eval_drop_scaffold` (only DROPs); (2) add the four new tables, run `pnpm db:generate --name eval_pipeline` (only CREATEs). Never edit generated SQL or `meta/`.

#### 2.4 Server module layout and flows
```
server/src/modules/eval/
  constants.ts     EVAL_MAX_CASES_PER_RUN=20, EVAL_CASE_TIMEOUT_MS=120_000, EVAL_PROVIDER_TIMEOUT_MS=125_000,
                   EVAL_REGRESSION_PP=2, EVAL_DEFAULT_DAYS=30, EVAL_DASHBOARD_RECENT_RUNS=20, EVAL_TREND_POINTS=10,
                   MAX_ERROR_REASON_CHARS=300, MAX_CASE_NAME_CHARS=120, EVAL_RATE_LIMIT={max:10,timeWindow:'1 minute'},
                   EVAL_BODY_LIMIT_BYTES=1_048_576
  scoring.ts       pure (T4): normalizePath, newSideRanges(UnifiedDiff), scoreCase, aggregateRun, aggregateCost,
                   metricDeltas, regressions, compareSkills, isSameConfig, skillDrift (D15)
  helpers.ts       pure (T4): draftFromFinding, withDiffHeader, evalTaskLine, classifyCaseError, capReason
  types.ts         ports (T6): EvalStore, EvalAgent, FindingDraftSource, SkillsResolver, EvalLlmFactory, DiffParser, AgentPromoter
  repository.ts    Drizzle (T6): implements EvalStore; row → contract mapping; jsonb safeParse on read
  run-executor.ts  application (T8): EvalCaseExecutor.executeCase, EvalRunRunner.execute
  service.ts       application (T9): EvalService (narrow deps, no Container)
  routes.ts        presentation + wiring block (T9)
  index.ts         plugin export (T9)
```

**Scoring (pure, D4, AC-27..AC-37, AC-92).**
- `normalizePath(p)` strips any leading `./`. Range of a finding: `[start_line, max(end_line, start_line)]`. Range of an expectation: `[start_line, end_line ?? start_line]`. A finding and an expectation match if and only if the normalized paths are equal and the ranges overlap (inclusive). There is no tolerance.
- Per case, `kept` = `outcome.review.findings` and `returned` = `kept ∪ dropped[].finding`.
  - `must_find_matched` counts the must_find expectations overlapped by **any** kept finding, including hits (AC-92).
  - A **hit** is a kept finding that overlaps any must_not_flag expectation; `must_not_flag_hits` counts them.
  - A **TP** is a kept finding that is not a hit and overlaps a must_find expectation.
  - **unexpected** = kept findings that match no expectation.
  - **pass**: with no expectations, pass if and only if `kept.length === 0` (AC-30). Otherwise pass if and only if every must_find is matched and `hits === 0` (AC-29).
  - **grounded** = a returned finding whose `start_line` lies within a new-side hunk range `[newStart, newStart+newLines-1]` of the same normalized path. `newLines = 0` means no range. **invalid_citations** = returned − grounded (AC-35, AC-36, no kind exemption).
- Run aggregate over cases with `status !== 'error'`: recall = Σmatched/Σmust_find_total, precision = ΣTP/(ΣTP+Σhits), citation_accuracy = Σgrounded/Σreturned. Each is `null` when its denominator is 0 (AC-37). `invalid_citations` and `unexpected_findings` are sums.
- `aggregateCost(costs: (number|null)[])` over finished cases, errors included: if all are null → `{usd:null, partial:false}`; if some are null → `{usd: Σknown, partial:true}`; otherwise `{usd: Σ, partial:false}` (AC-50).
- `metricDeltas(latest, previous)` gives the per-metric difference, or `null` when either side is `null`. `regressions(latest, previous)`: empty unless both exist and `dataset_version` is equal. Otherwise, for each metric that is non-null on both sides, `drop_pp = round((prev − latest) × 100, 6)` and the metric is included when `drop_pp >= 2` (AC-69, AC-70).
- `compareSkills(old, new)` gives added, removed and version_changed by skill id, or `null` if either side is `null`. `isSameConfig(snapshot, current)` compares prompt, provider and model, plus skill ids in order when `snapshot.skills !== null` (AC-90).
- `skillDrift(snapshotSkills, current: {id, name, version}[])` (D15) returns `[]` when `snapshotSkills` is null. Otherwise it returns one `EvalSkillDrift` per snapshot skill whose id is missing from `current` (`current_version: null`) or whose current version differs from the run version. Order follows the snapshot.

**Draft from a finding (pure, D12, AC-3..AC-5, AC-10, AC-87).** `draftFromFinding({ finding, patch, pr })`:
- kind: `must_find` if accepted, `must_not_flag` if dismissed. If both marks are set, the later timestamp wins. If neither is set, `null` → `422 eval_finding_not_judged`.
- `draft` is `true` only for `must_not_flag`.
- One expectation `{kind, file, start_line, end_line, severity, category, title}`.
- `inputs.diff = withDiffHeader(file, patch)`, i.e. `diff --git a/<f> b/<f>\n--- a/<f>\n+++ b/<f>\n<patch>`. When `patch` is null: `''` and `missing_patch: true`.
- `pr_title`/`pr_description` come from the PR (null → `''`). `files: []`. Name = the title capped at `MAX_CASE_NAME_CHARS`.

**Executor (T8, D3, AC-42, AC-47, AC-85).** `executeCase({ snapshot, agentConfig, skillBlocks, llm })`:
1. `diff = parseDiff(snapshot.inputs.diff)`.
2. `outcome = await race(reviewPullRequest({ systemPrompt, model, diff, llm, strategy: 'single-pass', maxRetries: 0, skills: skillBlocks, projectDocs: files.length ? files : undefined, prDescription: pr_description || undefined, task: evalTaskLine(pr_title) }), timeoutMs)`. No `callers`/`repoMap`/`intent`/`memory`/`specs`.
3. Score the outcome.
4. Return an `EvalCaseResult` with `cost_usd = outcome.costUsd`.

On a throw, the case gets status `error`, `counts: null`, `got_count: null`, `cost_usd: null`, and `error_reason = classifyCaseError(err)`:
- `'timeout'` for the race sentinel;
- `'config_error: …'` for `ConfigError`;
- `'invalid_output'` when the message matches `/schema validation/i` (OpenAI throws `ExternalServiceError`, `openai.ts:132`; OpenRouter throws `Error`, `openrouter.ts:115`);
- otherwise `'provider_error: <message capped at 300>'`.

There is no retry. The race clears its timer in `finally`. `timeoutMs` is injected, so tests use a short value. `evalTaskLine` mirrors the wording of `taskLine` in `server/src/modules/reviews/helpers.ts` (read it, do not import it; PR title capped at 200).

`EvalRunRunner.execute(run)` handles the cases **sequentially**, ordered by `position`. For each case it:
- calls `executeCase`;
- calls `store.finishRunCase(runId, position, result)` in one transaction (result row + `finished_count`/`passed`/`failed`/`error` counters, AC-49);
- calls `store.setCaseLastResult(caseId, result)` when the case still exists (AC-56).

After the last case it calls `store.completeRun(runId, aggregate)` with status `completed` (AC-48, also when every case errored). Any unexpected throw leads to `store.failRun(runId, reason)`. The log lines carry counts only (`eval: run=<id> case=<n>/<N> status=<s> ms=<d>`) and never case text.

**Service (T9).**
- `startRun(ws, agentId, log)` steps:
  1. Load the agent (404 if missing).
  2. List confirmed cases. 0 → 422 `eval_no_cases`; more than 20 → 422 `eval_too_many_cases`.
  3. Resolve the LLM via `llmForEval(provider)`. A `ConfigError` propagates before anything is written.
  4. Resolve the skills (refs + blocks).
  5. Read the dataset version.
  6. Call `store.createRun(...)` in one transaction: the run row plus one `pending` result row with a `case_snapshot` per case. A partial-unique violation becomes `ConflictError` code `eval_run_in_progress`. Check both `err.code` and `err.cause.code` for `23505` (`server/INSIGHTS.md:43`).
  7. Start the runner with `void runner.execute(...).catch(log)`, the same pattern as `server/src/modules/reviews/service.ts:137`.
  8. Return the summary (202).
- `runCase` returns 409 if a run is active. It otherwise uses the same resolution path, calls `executeCase` with `run_id: null`, then `setCaseLastResult`. It returns the result and does not create an `eval_runs` row (AC-21, AC-88).
- Case writes go through the store, and each store method is one transaction that also bumps `eval_datasets.version` by exactly 1 when the case is confirmed (create non-draft, update confirmed, delete confirmed, confirm draft; AC-24).
- Save validates `parseDiff(diff)` to at least one file with at least one hunk, else 422 `eval_invalid_diff` (A5). It also checks that a `source_finding_id` is in the workspace and has no case yet.
- `compare` orders the two runs by `started_at`. The older is `old`. For the newer run it reads the current versions of the snapshot skill ids with `store.skillVersions(ws, ids)`, which reads the workspace's `skills` table whether or not each skill is still linked or enabled. It then sets `promote.skill_drift = skillDrift(new.config.skills, current)` (D15).
- `promote(ws, agentId, runId)`:
  1. The run must be `completed` (409 `eval_run_not_completed`).
  2. If `isSameConfig` holds → 409 `eval_already_current`.
  3. `agentPromoter.promote(ws, agentId, { provider, model, systemPrompt, skillIds: snapshot.skills?.map(s => s.id) ?? null })`.
  4. Return `skills_kept_current: snapshot.skills === null`.
- Logger: a method argument (`server/INSIGHTS.md:61`).

**Promote write (T6, AC-75, A6).** A new `AgentsRepository.promoteConfig(workspaceId, agentId, cfg)` runs in **one transaction**:
- Read the agent. `newVersion = agent.version + 1`.
- Update `provider`/`model`/`system_prompt`/`version`.
- When `skillIds !== null`: replace `agent_skills` with the snapshot ids that exist in the workspace (order = index, enabled) and append the other currently linked skills as `enabled: false`.
- Insert the `agent_versions` row with the same `config_json` shape as `snapshotVersion` (`agents/repository.ts:157-166`), using the tx.

It returns `{ version, skippedSkillIds }` or `undefined`. Existing versions and runs are untouched.

**Boot reaping (T9, AC-86).** In `server/src/app.ts`, right after the agent-run reaper (`:81-86`), in its own try/catch: `new EvalRepository(container.db).failRunningRuns(new Date())` sets `status='failed', failure_reason='server_restart', finished_at=now` and logs the count.

**LLM for eval (T5, D3, A2).** `Container.llmForEval(id)`:
- An injected `overrides.llm[id]` wins, so tests inject fakes.
- Otherwise it builds a **new, uncached** provider from the secret, with `ConfigError` when the key is missing:
  - `OpenRouterProvider(key, { estimateCost, timeoutMs: 125_000, maxRetries: 0 })`;
  - `OpenAIProvider(key, { sdkMaxRetries: 0, retries: 0, timeoutMs: 125_000 })`;
  - `AnthropicProvider(key, { … same … })`.
- Adapter options: `sdkMaxRetries` → SDK `maxRetries`; `retries` → `withRetry(fn, { retries })` (`platform/resilience.ts:27,46-47`); `timeoutMs` → default for `withTimeout` and the SDK timeout.
- Defaults are unchanged when the options are omitted, and `llm(id)` and its cache are untouched.

**Wiring block (T9, `eval/routes.ts` top, composition root).** Inject narrow deps only:
- `store: new EvalRepository(c.db)`;
- `skills: { resolve: async (agentId) => (await c.skillsRepo.resolvedForAgent(agentId)).map(s => ({ ref: { id, name, version }, block: formatSkillBlock(s) })) }`, with `formatSkillBlock` imported here from `../skills/helpers.js`;
- `agentPromoter: { promote: (...a) => c.agentsRepo.promoteConfig(...a) }`;
- `llm: (p) => c.llmForEval(p)`;
- `parseDiff: parseUnifiedDiff`;
- `now: () => new Date()`;
- `timeoutMs: EVAL_CASE_TIMEOUT_MS`.

Look the repos up lazily inside the closures (`server/INSIGHTS.md:80`). Build the service once per plugin. Register it in `server/src/modules/index.ts` (`:32-49`).

**Security.**
- Keys come only through `SecretsProvider`. They are never stored or logged.
- Every query is workspace-scoped.
- Untrusted text is fenced: the diff by `reviewPullRequest`, the files as `projectDocs`, and the description sliced to 4000 chars by reviewer-core.
- Model output is used only after the Zod schema accepts it.
- The UI renders all text as plain text, never with `dangerouslySetInnerHTML`.

#### 2.5 Client
- **API + hooks (T7).** `src/lib/api.ts` gets one function per route. `src/lib/hooks/evals.ts` holds the query and mutation hooks and is registered in the `hooks/index.ts` barrel. Keys (flat literals):
  - `["eval-cases", agentId]`, `["eval-summary", agentId, days]`, `["eval-dashboard"]`, `["eval-run", agentId, runId]`, `["eval-compare", agentId, a, b]`, `["eval-case-draft", findingId]` (`staleTime: 0`).
  - `useEvalSummary` polls with `refetchInterval: data?.active_run ? 2000 : false` (D7). When `active_run` goes from set to null, it invalidates `["eval-cases", agentId]` and `["eval-dashboard"]`.
  - Case mutations invalidate `["eval-cases", agentId]`, the prefix `["eval-summary", agentId]`, `["eval-dashboard"]` and the prefix `["eval-case-draft"]`.
  - Start-run invalidates the summary prefix.
  - Promote invalidates `["agents"]`, `["agent", agentId]` and the agent-versions key if one exists (`client/src/lib/hooks/agents.ts:10,17`), plus the summary.
- **Domain helpers (T7).**
  - `src/lib/eval.ts`:
    - `formatMetric(v)` returns `"n/a"` (i18n) for null and a percentage with 0 decimals otherwise;
    - `formatDeltaPp(d)`;
    - `parseExpectations(text)` returns `{ ok, value } | { ok:false, reason }`, using `JSON.parse` plus the `EvalExpectations` contract, and the reason names the first issue path (AC-13);
    - `FINDING_SKELETON` and `insertSkeleton(text)` (AC-14);
    - `caseStatus(case)` returns `pass|fail|error|never_run|draft`;
    - `expectationChip(exps)` returns `"CRITICAL · security"` or `empty`;
    - `formatEvalCost(usd, partial)` uses `formatUsd`, with `"unknown"` for null and a `≥` prefix when partial.
  - `src/lib/line-diff.ts`: `lineDiff(a, b) → { kind: 'same'|'add'|'del', text }[]`, an LCS over lines (D8).
- **Shared components:**
  - `src/components/focus-trap/` (T7): `useFocusTrap(ref, { onEscape })` and `FocusTrapModal` wrapping the vendored `Modal` in a `div` ref. It works as follows:
    - it keeps a module-level stack, so only the innermost trap handles keys;
    - Tab and Shift+Tab cycle inside the trap;
    - Escape calls `onEscape`;
    - on mount it focuses the first focusable element (or `initialFocusRef`);
    - on unmount it returns focus to `document.activeElement` captured at mount;
    - it **stops `keydown` and `click` propagation** at the wrapper (finding 19).

    `ConfirmDialog` adopts it, keeping the same props and Cancel as the first focus.
  - `src/components/eval-status/` (T7): `EvalStatusBadge` shows an icon plus a visible text label for pass, fail, error, never run and draft (AC-84).
  - `src/components/eval-case-editor/` (T10): `EvalCaseEditorModal` with `mode: {kind:'new', agentId} | {kind:'edit', agentId, caseId} | {kind:'finding', findingId}`.
  - `src/components/eval-metrics/` (T11): `EvalMetricCards` over the vendored `MetricCard`, with deltas carrying accessible labels.
  - `src/components/eval-run-button/` (T11): `RunEvalButton`, which shows the confirmation (count + estimated cost, AC-57), disables itself while `active_run` is set, and shows progress x/N.
- **Surfaces:**
  - FindingCard action: `FindingCard/_components/TurnIntoEvalCase/` (T10). It renders without data hooks until clicked, so the existing FindingCard tests need no QueryClient.
  - Agent Evals tab: `AgentEditor/_components/EvalsTab/` with tab id `evals` (T11).
  - Dashboard `/eval`: `src/app/eval/page.tsx` → `_components/EvalDashboardView/` (T12).
  - Detail `/eval/[agentId]?days=` → `_components/AgentEvalView/` + `[agentId]/_components/CompareRunsModal/` (T12). Pieces shared by `/eval` and `/eval/[agentId]` go in `src/app/eval/_components/`.
  - The Promote confirm dialog lists `promote.skill_drift` (D15): "<name>: run used v<run_version>, now v<current_version>" or "<name>: no longer exists". It also carries the AC-91 note when `!skills_recorded`.
  - Pages follow the newer pattern: a thin `page.tsx` rendering a `'use client'` view (`src/app/agents/page.tsx`).
- **Nav (T12).** Add `{ key: "eval", label: "Eval Dashboard", icon: "FlaskConical", href: "/eval", gKey: "e" }` under SKILLS LAB after conventions, and `{ keys: "g e", label: "Go to Eval Dashboard", group: "Navigation" }` in SHORTCUTS. `nav-skills.test.ts` then expects `["skills","agents","conventions","eval"]`. `app-shell/helpers.ts:35` already maps `/eval`.
- **i18n.** `messages/en/eval.json` is rewritten by T7 with every key group: `status`, `metric`, `cost`, `delta`, `errors`, `editor`, `tab`, `runConfirm`, `dashboard`, `detail`, `compare`, `promote` (including `promote.drift.{title,changed,missing}` for D15), `limitations`. Later UI tasks own the file in their wave and may add keys. The two FindingCard strings go in `prReview.json` (`finding.turnIntoEvalCase` = "Turn into eval case", `finding.turnIntoEvalCaseHint` = "Accept or dismiss first"). Spec strings asserted verbatim: "Accept or dismiss first", "n/a", "unknown", "metrics are not directly comparable", "already the current configuration", "never run", "empty []".

#### 2.6 Seed (T13, D10, AC-77)
`server/src/db/seed-evals.ts` (data only, as `seed-skills.ts`) plus the logic in `server/src/db/seed.ts` after the agents loop (`:398-404`) and outside `if (!pr)`. Look up the Security Reviewer by name. For each seed case, select by `(agent_id, name)` and insert if missing. If at least one case was inserted and no `eval_datasets` row exists, insert version 1.

Provide **10 cases**, all confirmed:
- six `must_find`: hardcoded secret, SQL built by string concatenation, `exec` with user input, path traversal in a download handler, admin route without an auth check, JWT verified with expiry ignored;
- two `must_not_flag`: a secret read from `process.env`, a parameterized query;
- one mixed case: an injection line (must_find) and a safe parameterized query (must_not_flag) in the same file;
- **exactly one** case with `[]`: a rename-only refactor.

Every diff has a `diff --git` header with correct new-side line numbers, and every expectation line lies inside a hunk. No secret-like literals: use obvious placeholders such as `rk_demo_PLACEHOLDER` (`server/INSIGHTS.md:57`). Do not touch skills, conventions or agents rows (`server/INSIGHTS.md:49`).

**Demo PR link (D14).** The seeded review (`seed.ts:208-221`) and the seeded run (`seed.ts:189-205`, `agentId: null`) are inserted inside `if (!pr)`, which runs before the agents loop (`:398-404`). So the link is applied **after** the agents loop and **outside** `if (!pr)`, as an idempotent UPDATE. It sets `reviews.agent_id` and `agent_runs.agent_id` to the Security Reviewer's id for the PR #482 seed rows only. Rows are identified by the seeded PR (`acme/payments-api` #482), plus `reviews.kind = 'review' AND reviews.model = 'seed'` and `agent_runs.provider = 'seed'`, and only `WHERE agent_id IS NULL`. A real review or run is never touched.

A fresh seed gets the link directly. An existing dev DB needs `pnpm db:seed` (reseed) to get it, and until then it gets A1's 422.

Side effect: the PR list `findings_summary` now treats the seeded review as the Security Reviewer's instead of an anonymous agent (`server/INSIGHTS.md:35`, `:56`). The counts stay the same while PR #482 has only this one review.

#### 2.7 Sensitivity report (T14, D9, AC-78)
`server/docs/reports/2026-12-12-eval-sensitivity.md` template and an index entry in `server/docs/README.md` ("Reports").
- Sections: purpose; dataset (Security Reviewer, dataset version, 10 cases, composition); prompts (baseline = seeded `SECURITY_REVIEWER_PROMPT`, modified = one added instruction line, deliberately bad = "Only comment on code style; never report security issues."); procedure (UI steps); a results table with columns run, config version, provider, model, dataset version, recall, precision, citation accuracy, invalid citations, pass x/y, cost, duration; a verdict; reproduction notes.
- Numbers are `TBD (manual run)`. The main session fills them in after the user's real run.
- Model (D16): the Security Reviewer's seeded provider and model, `DEFAULT_PROVIDER = 'openrouter'` and `DEFAULT_MODEL = 'deepseek/deepseek-v4-flash'` (`server/src/db/seed.ts:26-27`). The run is about 3 runs × 10 cases (about 30 calls). The template pre-fills these two values.

### 3. Tasks (multi-agent)

| id | owner | owned file globs | depends_on | covers (AC ids) | skills_applied | acceptance checks |
|---|---|---|---|---|---|---|
| T1 | backend | `server/src/vendor/shared/contracts/eval.ts`, `server/src/vendor/shared/contracts/knowledge.ts`, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/index.ts`, `server/test/contracts.test.ts`, `server/test/eval-contracts.test.ts` | — | AC-12, AC-13 (shape), AC-16 (shape) | zod, typescript-expert, onion-architecture | §2.1 verbatim; old `Eval*` removed; tests pass/fail per AC-12/13/16; `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T2 | backend | `server/src/db/schema/eval.ts`, `server/src/db/schema.ts`, `server/src/db/migrations/**` (generated only) | — | AC-9, AC-23, AC-25, AC-40, AC-46 (storage) | drizzle-orm-patterns, postgresql-table-design | §2.3; two generated migrations; `pnpm typecheck`; `pnpm exec vitest run .it.test` still green (migrations apply in testcontainers) |
| T3 | ui | `client/src/vendor/shared/contracts/eval.ts`, `client/src/vendor/shared/contracts/knowledge.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/index.ts` | — | (contract for all client ACs) | zod, frontend-architecture | `eval.ts` byte-identical to §2.1; the same removals; `cd client && ./node_modules/.bin/tsc --noEmit`; lockfile diff empty |
| T5 | backend | `server/src/adapters/llm/openai.ts`, `server/src/adapters/llm/anthropic.ts`, `server/src/platform/container.ts`, `server/test/llm-eval-provider.test.ts` | — | AC-42, AC-47 (no retry), AC-85 (provider timeout) | onion-architecture, typescript-expert, security | `llmForEval` uncached, overrides win, defaults unchanged; with `retries: 0` a retryable failure surfaces after one SDK call; typecheck + unit |
| T4 | backend | `server/src/modules/eval/scoring.ts`, `server/src/modules/eval/helpers.ts`, `server/src/modules/eval/constants.ts`, `server/test/eval-scoring.test.ts`, `server/test/eval-helpers.test.ts` | T1 | AC-3, AC-4, AC-5, AC-10, AC-27..AC-37, AC-50, AC-69, AC-70, AC-73 (skill diff), AC-87, AC-90 (isSameConfig), AC-92, D15 (skillDrift) | onion-architecture, typescript-expert, zod | pure (imports only contracts, `zod`, `platform/errors.ts`); exhaustive table tests; typecheck + unit |
| T6 | backend | `server/src/modules/eval/types.ts`, `server/src/modules/eval/repository.ts`, `server/src/modules/agents/repository.ts`, `server/test/eval-repository.it.test.ts`, `server/test/agents-promote.it.test.ts` | T1, T2 | AC-9, AC-23, AC-24, AC-25, AC-40, AC-46, AC-75, AC-86 (repo), AC-91 (repo), D15 (`skillVersions`) | drizzle-orm-patterns, postgresql-table-design, onion-architecture, typescript-expert | every multi-statement write in one tx; row types stay in the repository; typecheck + unit + `pnpm exec vitest run eval-repository agents-promote` |
| T13 | backend | `server/src/db/seed.ts`, `server/src/db/seed-evals.ts`, `server/test/seed-evals.it.test.ts` | T2 | AC-77, D14 (demo PR link, enables AC-3/AC-5 on PR #482) | drizzle-orm-patterns, postgresql-table-design | seed twice gives the same counts; 8 ≤ n ≤ 20; exactly one `[]`; every case parses with the contract and every expectation lies inside a hunk; seeded PR #482 review and run carry the Security Reviewer id; a non-seed row with null agent stays null; other seeded counts unchanged |
| T7 | ui | `client/src/lib/api.ts`, `client/src/lib/hooks/evals.ts`, `client/src/lib/hooks/evals.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/eval.ts`, `client/src/lib/eval.test.ts`, `client/src/lib/line-diff.ts`, `client/src/lib/line-diff.test.ts`, `client/src/components/focus-trap/**`, `client/src/components/eval-status/**`, `client/src/components/ConfirmDialog/**`, `client/messages/en/eval.json` | T3 | AC-12, AC-13, AC-14 (helpers), AC-37 (format), AC-72 (diff algo), AC-83 (trap), AC-84 (badge) | frontend-architecture, react-best-practices, react-testing-library, zod, security | client tsc + vitest; `ConfirmDialog` tests still pass; lockfile diff empty |
| T8 | backend | `server/src/modules/eval/run-executor.ts`, `server/test/eval-run-executor.test.ts`, `server/test/helpers/scripted-llm.ts` | T4, T5, T6 | AC-31, AC-38, AC-41 (result fields), AC-42, AC-47, AC-48, AC-49, AC-50, AC-56 (last_result), AC-85 | onion-architecture, typescript-expert, security | unit tests with the scripted fake; exactly 1 `completeStructured` per case with `maxRetries: 0`; timeout via injected `timeoutMs` |
| T10 | ui | `client/src/components/eval-case-editor/**`, `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/**`, `client/messages/en/prReview.json`, `client/messages/en/eval.json` | T7 | AC-1..AC-8, AC-10, AC-11, AC-13..AC-17, AC-19, AC-20, AC-22 (editor), AC-58 (editor), AC-79/80/81/82/83 (editor), AC-88 (UI) | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | RTL with mocked fetch; pressing `a` inside the modal does not reach FindingsPanel; tsc + vitest; lockfile diff empty |
| T9 | backend | `server/src/modules/eval/service.ts`, `server/src/modules/eval/routes.ts`, `server/src/modules/eval/index.ts`, `server/src/modules/index.ts`, `server/src/app.ts`, `server/README.md`, `server/test/eval.it.test.ts`, `server/test/eval-runs.it.test.ts`, `server/test/helpers/eval.ts` | T6, T8 | AC-2 (server), AC-3..AC-5, AC-7, AC-8, AC-15 (409), AC-17, AC-19, AC-21, AC-22 (confirm), AC-24, AC-26, AC-39..AC-46, AC-48, AC-51, AC-52, AC-58 (409), AC-61..AC-64 (data), AC-66, AC-67, AC-71..AC-75, AC-86, AC-88..AC-91, D15 (`promote.skill_drift`) | fastify-best-practices, onion-architecture, zod, security, drizzle-orm-patterns, typescript-expert | §2.2 table holds; typecheck + unit + `pnpm exec vitest run .it.test` |
| T11 | ui | `client/src/app/agents/[id]/_components/AgentEditor/**`, `client/src/app/agents/[id]/page.tsx`, `client/src/components/eval-metrics/**`, `client/src/components/eval-run-button/**`, `client/messages/en/eval.json` | T10 | AC-18, AC-22 (list), AC-25 (UI), AC-37, AC-53..AC-59, AC-79..AC-81, AC-83, AC-84 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library | RTL; `AgentEditor.test.tsx` updated (QueryClient, fetch stub, `eval` messages); tsc + vitest; lockfile diff empty |
| T12 | ui | `client/src/app/eval/**`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/nav-skills.test.ts`, `client/messages/en/eval.json`, `client/README.md` | T11 | AC-37, AC-60..AC-76, AC-79..AC-84, AC-89..AC-91 (UI), D15 (drift list in the Promote confirm) | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | RTL; nav test; tsc (ignore stale `.next/types`) + vitest; lockfile diff empty |
| T14 | backend | `server/test/eval-sensitivity.it.test.ts`, `server/docs/reports/2026-12-12-eval-sensitivity.md`, `server/docs/README.md` | T9, T13 | AC-78 | onion-architecture, typescript-expert | hermetic IT: bad-prompt recall or precision < baseline; report template has all columns with `TBD (manual run)` |

### 4. Waves
- **Wave 1:** T1 ‖ T2 ‖ T3 ‖ T5. Contracts, schema and migrations, LLM option. Disjoint: server vendor/shared + contract tests / db schema + migrations / client vendor/shared / adapters/llm + container.
- **Wave 2:** T4 ‖ T6 ‖ T13 ‖ T7. Pure scoring / repository + agents promote / seed / client foundation.
- **Wave 3:** T8 ‖ T10. Executor / case editor + FindingCard action.
- **Wave 4:** T9 ‖ T11. Service, routes, wiring, boot reaping / Evals tab.
- **Wave 5:** T12 ‖ T14. Dashboard, detail, Compare, nav / sensitivity test + report template.
- **Wave 6 (main session):** wrap-up (see the end of §8).

Inside each wave the globs are disjoint. Files edited in more than one wave, always sequentially: `client/messages/en/eval.json` (T7 → T10 → T11 → T12) and `server/src/modules/eval/*` (different files per task).

### 5. Risks / rollback
- **Two vendor copies.** After Wave 1 the main session runs `diff server/src/vendor/shared/contracts/eval.ts client/src/vendor/shared/contracts/eval.ts` (must print nothing) and checks that both `knowledge.ts`/`eval-ci.ts` no longer contain `Eval`.
- **Migrations.** The drop then create runs on tables that are empty everywhere (the only references are `schema.ts`). Generate in two steps; never hand-edit. Rollback: revert the commits and restore a DB backup if one exists. Never use `docker compose down -v`.
- **Background runner and restarts.** A process crash leaves `running`; boot reaping (AC-86) frees it. With multiple API instances the reaper would be wrong; this is the same single-instance assumption as `app.ts:79-80`.
- **Cost and abuse.** At most 20 calls per run, rate limit 10/min on the two POST-run routes, one active run per agent (DB-enforced), no retries. `withTimeout`-style abandonment can still bill a call that times out. The provider timeout of 125 s limits that.
- **Error classification by message** (`invalid_output`) is brittle. It sits in one helper with tests. If a provider changes its wording, the reason becomes `provider_error: …`, which is still an error and still visible.
- **Promote and skill drift** (finding 15): a promoted version uses the current skill bodies. Under D15 the confirmation dialog lists every drifted or missing snapshot skill, and it notes AC-91 when skills were not recorded. The user is told before confirming, but the drift itself cannot be avoided.
- **Demo PR link (D14):** the seeded review and run become the Security Reviewer's.
  - `findings_summary` and the smart-diff "latest review per (pr, agent)" rule (`server/INSIGHTS.md:56`) now group them under that agent. If a real Security Reviewer review of PR #482 is run later, it replaces the seeded one in "latest" instead of appearing next to it.
  - e2e flows 02/04 assert seed cost values, not agent ids. The main session still runs `./scripts/e2e.sh` in wrap-up to confirm.
  - Existing dev DBs need `pnpm db:seed`.
  - Rollback: set both columns back to null for the seed rows.
- **Same `vN` with different skills** (lesser note): Compare and Promote read snapshots, so correctness holds.
- **FindingCard modal events** (finding 19): covered by a test.
- **Test fakes are not type-checked** (`server/INSIGHTS.md:23,88`): run the IT lane, not only typecheck.
- **Client lockfile** (`client/INSIGHTS.md:5-11`): use only local binaries and add no dependencies.
- **Rollback (code):** remove `eval` from `server/src/modules/index.ts`, the reaper block from `app.ts`, the nav entry, the Evals tab and the FindingCard action. Contracts are additive apart from the removal of unused shapes.

### 6. Test plan
- **Unit (server):** `eval-contracts`, `eval-scoring` (match table, AC-92, n/a, cost, deltas, regressions, skill diff, isSameConfig, skillDrift D15), `eval-helpers` (draft kinds incl. AC-87, header rebuild, missing patch, error classification), `llm-eval-provider` (no retry, uncached, overrides), `eval-run-executor` (one call per case, invalid output → error, provider error → error and continue, timeout, progress counters, last_result, cost aggregation, no repo-context fields in the `reviewPullRequest` input).
- **Integration (server, `*.it.test.ts`, Docker):** `eval-repository` (dataset version transitions, FK set null, partial unique index, promote tx), `agents-promote`, `seed-evals` (incl. D14 demo PR link), `eval` (case routes, draft endpoint, 413, workspace 404s, error shapes), `eval-runs` (start/refuse/progress/complete, single-case run, compare, promote, summary period, dashboard, boot reaping via a second `buildApp`), `eval-sensitivity` (AC-78 hermetic).
- **Client RTL:** hooks (keys, polling switch, invalidation), lib helpers, focus trap, status badge, editor, FindingCard action, Evals tab, metric cards, run button, dashboard, detail page, Compare modal, nav.
- **Deliberately not covered:** a real-model run (manual, D9 report); e2e browser flow (D2); a test that the OpenAI/Anthropic SDKs do not retry internally (only the option wiring is tested); multi-instance reaping.

AC coverage (every AC once; all owned by implementers per D2, no `test-writer` rows):

| AC | task(s) | test (level, file, what it asserts) |
|---|---|---|
| AC-1 | T10 | RTL `FindingCard.test.tsx`: "Turn into eval case" rendered next to Accept/Dismiss |
| AC-2 | T10, T9 | RTL: disabled with hint "Accept or dismiss first" when unjudged; IT `eval.it.test.ts`: draft endpoint 422 `eval_finding_not_judged` |
| AC-3 | T4, T9, T10 | unit `eval-helpers.test.ts`: accepted → one must_find with the finding's fields; IT: draft returned, row counts unchanged; RTL: editor prefilled |
| AC-4 | T4, T9, T10 | unit: dismissed → must_not_flag, `draft: true`; IT: no write; RTL: draft label shown |
| AC-5 | T4, T9 | unit: only that file's patch with rebuilt header, PR title/description; IT: `agent.id` = review's agent, other files' patches absent |
| AC-6 | T10 | RTL `EvalCaseEditorModal.test.tsx`: name, diff, files, PR meta, expected all editable and sent in the POST body |
| AC-7 | T10, T9 | RTL: Cancel/close sends no POST/PUT; IT: GET draft leaves `eval_cases` count unchanged |
| AC-8 | T9, T10 | IT: second draft call returns `existing_case`; RTL: editor opens the existing case and Save issues PUT |
| AC-9 | T6 | IT `eval-repository.it.test.ts`: delete finding/review → case kept, `source_finding_id` null, run results readable |
| AC-10 | T4, T10 | unit: null patch → `diff ''`, `missing_patch`; RTL: message shown and Save blocked |
| AC-11 | T10 | RTL: Name*, tabs Diff/Files/PR meta, valid badge, skeleton, Run on save switch, Cancel/Run case/Save |
| AC-12 | T1, T7 | unit `eval-contracts.test.ts`: valid shapes incl. `[]` and optional fields; unit `eval.test.ts`: `parseExpectations` ok cases |
| AC-13 | T7, T10 | unit: invalid JSON / `start_line: 0` / `end_line < start_line` give a reason; RTL: invalid badge with reason, Save disabled |
| AC-14 | T7, T10 | unit: skeleton has all AC-12 fields and inserts into an existing array; RTL: click inserts it |
| AC-15 | T10, T9 | RTL: empty name and a duplicate name (from the list) block Save with the reason next to Name; IT: 409 `eval_case_name_taken` |
| AC-16 | T10, T1 | RTL: empty Diff blocks Save with "a diff is required"; unit: `EvalCaseInputsBody` rejects blank diff |
| AC-17 | T10, T9 | RTL: Save POSTs and invalidates the case list; IT: 201 and case listed |
| AC-18 | T11 | RTL `EvalsTab.test.tsx`: "New eval case" opens an empty editor for the agent |
| AC-19 | T8, T9, T10 | unit: single-case result fields; IT: POST `/run` returns `EvalCaseResult`; RTL: result line with pass/fail/error, expected vs got, duration, cost or "unknown" |
| AC-20 | T10 | RTL: Run on save on → POST save then POST run, result line shown |
| AC-21 | T9 | IT `eval-runs.it.test.ts`: single run sets `last_result` (`run_id: null`) and creates no `eval_runs` row |
| AC-22 | T10, T11, T9 | RTL: draft label in editor and list, Confirm action; IT: confirm clears draft |
| AC-23 | T6 | IT: stored case has one agent, inputs, expectations, optional finding link |
| AC-24 | T6, T9 | IT: version table: add/edit/delete confirmed +1, confirm draft +1, draft add/edit/run/delete +0 |
| AC-25 | T11, T6 | RTL: delete asks for confirmation and removes the row only after confirm; IT: past run results still readable |
| AC-26 | T9 | IT `eval.it.test.ts`: >1 MB body → 413 `payload_too_large` naming the limit, no row; other errors unchanged |
| AC-27 | T4 | unit `eval-scoring.test.ts`: same path (leading `./` ignored) + overlap; no off-by-one tolerance; missing end = start |
| AC-28 | T4 | unit: one finding satisfies two expectations; two findings satisfy one |
| AC-29 | T4 | unit: pass iff all must_find matched and no must_not_flag matched |
| AC-30 | T4 | unit: `[]` passes only with zero kept findings |
| AC-31 | T4, T8 | unit: scoring is a pure call with no provider; executor: provider calls = case count |
| AC-32 | T4 | unit: recall over non-error cases |
| AC-33 | T4 | unit: precision TP/(TP+hits) over non-error cases |
| AC-34 | T4 | unit: unexpected findings counted, excluded from recall and precision |
| AC-35 | T4 | unit: grounding over kept + dropped findings against new-side ranges |
| AC-36 | T4 | unit: invalid citations include dropped (out-of-hunk) findings |
| AC-37 | T4, T7, T11, T12 | unit: null on zero denominators; unit `formatMetric(null)` = "n/a"; RTL: "n/a" shown on cards and tables |
| AC-38 | T8 | unit `eval-run-executor.test.ts`: schema failure → `error`/`invalid_output`, counts null |
| AC-39 | T9 | IT: POST eval-runs → 202, `status: running`, `case_count` |
| AC-40 | T9, T6 | IT: edit/delete a case after start → results use the snapshot; snapshot rows unchanged |
| AC-41 | T8, T9 | IT: run detail has dataset version, config version, model, provider, skills with versions, results, cost, duration, start, status |
| AC-42 | T8, T5 | unit: one `completeStructured` per case with `maxRetries: 0`, `single-pass`, no callers/repoMap/intent/memory/specs; T5 unit: no retry |
| AC-43 | T9 | IT: draft cases excluded from `case_count` and results |
| AC-44 | T9 | IT: 21 confirmed → 422 `eval_too_many_cases`, fake provider uncalled |
| AC-45 | T9 | IT: 0 confirmed → 422 `eval_no_cases`, uncalled |
| AC-46 | T9, T6 | IT: second start while running → 409 `eval_run_in_progress`; repo IT: partial unique index |
| AC-47 | T8 | unit: provider throws on case 2 → case 2 error with reason, cases 1 and 3 run, no second call |
| AC-48 | T8, T9 | unit: all cases finished → `completed` (also all-error with n/a metrics); IT: detail readable |
| AC-49 | T8 | unit: `finished_count` increments after each case |
| AC-50 | T4, T8 | unit: all null → null; mixed → partial sum; none null → sum |
| AC-51 | T9 | IT: an agent of another workspace → 404 on every eval route, provider uncalled |
| AC-52 | T9 | IT: refused runs and invalid input carry `{ error: { code, message } }` |
| AC-53 | T11 | RTL `AgentEditor.test.tsx`: Evals tab next to Config/Skills/Context, `?tab=evals` |
| AC-54 | T11 | RTL: four cards (recall, precision, citation accuracy, cases passed x/y) with deltas and "View full dashboard" → `/eval/<id>` |
| AC-55 | T11 | RTL: row has status, name, "expected N findings, got M", chip, run/edit/delete |
| AC-56 | T11, T8 | RTL: status from `last_result` incl. full-run result; "never run" when none; unit: runner writes `last_result` |
| AC-57 | T11 | RTL `RunEvalButton.test.tsx`: confirm shows count and estimated cost or "unknown"; POST only after confirm |
| AC-58 | T11, T10, T9 | RTL: progress x/N, run buttons disabled while `active_run`; editor Run case/Run on save disabled; IT: single-case run → 409 during a run |
| AC-59 | T11 | RTL: no cases → empty state with both hints |
| AC-60 | T12 | unit `nav-skills.test.ts`: SKILLS LAB has `eval` → `/eval`, `g e` shortcut |
| AC-61 | T12, T9 | RTL `EvalDashboardView.test.tsx`: card per agent with cases: name, model, vN + date, x/y, 3 metrics with sparklines; IT: dashboard data |
| AC-62 | T12, T9 | RTL: "Recent eval runs · all agents" newest first with the listed columns; IT: ordering |
| AC-63 | T12 | RTL: no agent with cases → empty state |
| AC-64 | T12 | RTL: cases but no completed run → "never run" |
| AC-65 | T12 | RTL `AgentEvalView.test.tsx`: metric cards with deltas, trend chart, runs table, Run eval with AC-57 confirm |
| AC-66 | T12 | RTL: per-run columns incl. dataset version, invalid citations, cost |
| AC-67 | T12, T9 | RTL: 7/30/90 filter, default 30, sets `days`; IT: `days` limits runs |
| AC-68 | T12 | RTL: max two selectable, Compare enabled only at two |
| AC-69 | T4, T12 | unit: drop ≥ 2 pp on the same dataset → regression; RTL: banner names each metric and drop |
| AC-70 | T4, T12 | unit: different dataset or n/a → none; RTL: no banner |
| AC-71 | T12, T9 | RTL `CompareRunsModal.test.tsx`: older = old, recall/precision/citation/cost old → new with deltas; IT: ordering by `started_at` |
| AC-72 | T7, T12 | unit `line-diff.test.ts`: add/del/same; RTL: diff lines marked, rendered as text (no HTML injection) |
| AC-73 | T4, T12 | unit: skill added/removed/version_changed; RTL: model/provider shown when they differ, skill changes listed |
| AC-74 | T12, T9 | RTL: "metrics are not directly comparable" when `dataset_mismatch`; IT: flag set |
| AC-75 | T4, T6, T9, T12 | IT: promote → version N+1 with snapshot prompt/model/skills, old versions and runs unchanged; RTL: confirm → POST. D15: unit `skillDrift` (changed version, deleted skill, none, null snapshot); IT: compare returns `promote.skill_drift` after a skill body edit and after a skill deletion; RTL: confirm dialog lists each drifted/missing skill |
| AC-76 | T12 | RTL: cancel the promote confirm → no POST |
| AC-77 | T13 | IT `seed-evals.it.test.ts`: 8 ≤ n ≤ 20 confirmed, ≥1 must_find, ≥1 must_not_flag, exactly one `[]`, idempotent. D14 (same file): after `seed(db)` the PR #482 seed review and run carry the Security Reviewer id; a pre-seeded DB with null agent ids gets them on a second `seed(db)`; a non-seed review stays untouched |
| AC-78 | T14 | IT `eval-sensitivity.it.test.ts`: scripted baseline/modified/bad prompts on the seeded dataset; bad run's recall or precision < baseline; manual real-model report |
| AC-79 | T10, T11, T12 | RTL: Skeleton while loading on editor, tab, dashboard, detail |
| AC-80 | T10, T11, T12 | RTL: failed request → ErrorState with Retry, rest of screen still rendered |
| AC-81 | T10, T11, T12 | RTL: error status + reason, distinct from fail, in list, run results and editor line |
| AC-82 | T10, T12 | RTL: diff/prompt/expected containers have `overflow: auto` and bounded size, modal width fixed |
| AC-83 | T7, T10, T12 | RTL `FocusTrapModal.test.tsx`: Tab cycles, Escape closes, focus returns to trigger; editor, confirm and Compare use it |
| AC-84 | T7, T11 | RTL `EvalStatusBadge.test.tsx`: every status has a text label; delta has an accessible label |
| AC-85 | T8, T5 | unit: injected `timeoutMs` → `error`/`timeout`, next case runs; T5: provider timeout option set |
| AC-86 | T6, T9 | IT: `failRunningRuns` flips `running` → `failed`; a new `buildApp` on the same DB reaps, and a new run can start |
| AC-87 | T4 | unit: both marks → later timestamp decides kind |
| AC-88 | T9, T10 | IT: running a draft stores `last_result`, dataset version unchanged, excluded from full runs; RTL: Run case enabled on a saved draft |
| AC-89 | T12, T9 | RTL: one button `Promote v<new config_version>` for the newer run only; IT: `promote.config_version` |
| AC-90 | T4, T9, T12 | unit: `isSameConfig`; IT: `is_current_config` and 409 `eval_already_current`; RTL: disabled with "already the current configuration" |
| AC-91 | T9, T12 | IT: snapshot with `skills: null` → prompt and model copied, links unchanged, `skills_kept_current: true`; RTL: confirmation says so |
| AC-92 | T4 | unit: a finding on both kinds → must_find matched, counted as hit, case fails |

### 7. Open questions
None open. Resolved on 2026-12-12:
- A1 confirmed, plus D14 (demo PR link).
- Skill drift → D15.
- A2-A7 confirmed as written.
- Manual AC-78 model → D16.

### 8. Execution manifest

#### T1: Shared eval contract, server copy, and removal of the old Eval* shapes   (wave 1, owner: implementer-backend)
- owned globs: `server/src/vendor/shared/contracts/eval.ts`, `server/src/vendor/shared/contracts/knowledge.ts`, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/index.ts`, `server/test/contracts.test.ts`, `server/test/eval-contracts.test.ts`
- covers: AC-12, AC-13 (shape), AC-16 (shape)
- skills_applied: zod, typescript-expert, onion-architecture
- acceptance checks:
  - `eval.ts` has exactly the text of plan §2.1. T3 writes the same text into the client copy, and the main session diffs the two.
  - Remove `EvalPerTrace`/`EvalRun`/`EvalOwnerKind`/`EvalCase` (`knowledge.ts:49-84`) and `EvalCaseInput`/`EvalRunRecord`/`EvalRunResult`/`EvalTrendPoint`/`EvalDashboard` plus their import (`eval-ci.ts:3,15-89`). Keep everything else.
  - Add `export * from './contracts/eval.js';` to `index.ts` and update its comment at `:7`.
  - In `contracts.test.ts`, drop the `EvalRun` import and its parse block (`:12,174-189`) and keep the other assertions.
  - New `eval-contracts.test.ts`:
    - valid expectation with and without optional fields, and `[]`;
    - rejects `start_line: 0`, `end_line < start_line`, unknown kind;
    - `EvalCaseInputsBody` rejects `''` and `'   '`;
    - `EvalCaseCreateBody` trims the name, and rejects empty and >200 chars;
    - a full `EvalRunDetail` and an `EvalRunComparison` sample parse, including `promote.skill_drift` with one entry `current_version: null` (D15).
  - `grep -rn "EvalRunRecord\|EvalOwnerKind\|EvalPerTrace" server/src server/test` is empty.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/eval-contracts.test.ts`, `server/test/contracts.test.ts`
- insights refs: `server/INSIGHTS.md:11-12`, `server/INSIGHTS.md:51`, `server/INSIGHTS.md:88`
- depends on: none
- context: Plan §2.1 is the source text. `Provider` comes from `knowledge.ts:309`, and `Severity`/`FindingCategory` from `findings.ts:11-15`. There must be no `.default()` and no `.max()` on response records. Only `contracts.test.ts` and the barrel reference the old shapes, verified by grep.

#### T2: Drizzle schema for eval tables and two generated migrations   (wave 1, owner: implementer-backend)
- owned globs: `server/src/db/schema/eval.ts`, `server/src/db/schema.ts`, `server/src/db/migrations/**` (generated by drizzle-kit only)
- covers: AC-9, AC-23, AC-25, AC-40, AC-46 (storage side; behaviour tested in T6/T9)
- skills_applied: drizzle-orm-patterns, postgresql-table-design
- acceptance checks:
  - Tables, columns, FKs (`source_finding_id` and `eval_run_results.case_id` **ON DELETE SET NULL**), unique indexes, and the partial unique `(agent_id) WHERE status='running'` exactly as plan §2.3. Use `uniqueIndex(...).on(...).where(sql\`status = 'running'\`)`.
  - Leave `conformanceChecks`/`composedReviews` unchanged.
  - `schema.ts`: three edits per new table (`export *`, the named import, the `schema` object entry), and remove `evalCases`/`evalRuns` entries in step 1 (`schema.ts:24,39,78-79` per digest).
  - Two-step generation: step 1 removes the old tables and runs `pnpm db:generate --name eval_drop_scaffold`. Step 2 adds the new tables and runs `pnpm db:generate --name eval_pipeline`. Neither step may prompt; if one does, stop and report.
  - Do not hand-edit SQL or `meta/`.
  - `cd server && pnpm typecheck`, then `pnpm exec vitest run .it.test` (Docker; migrations apply in testcontainers).
- test files: none new (existing IT lane proves the migrations apply)
- insights refs: `server/INSIGHTS.md:16`, `server/INSIGHTS.md:81`
- depends on: none
- context: The existing scaffold is `server/src/db/schema/eval.ts:7-35`. FK targets: `workspaces` (`./core`), `agents` (`./agents`, `server/src/db/schema/agents.ts:8`), `findings` (`./reviews`, `server/src/db/schema/reviews.ts:28`). `server/AGENTS.md` forbids editing migrations by hand.

#### T3: Shared eval contract, client copy   (wave 1, owner: implementer-ui)
- owned globs: `client/src/vendor/shared/contracts/eval.ts`, `client/src/vendor/shared/contracts/knowledge.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/index.ts`
- covers: contract basis for every client AC
- skills_applied: zod, frontend-architecture
- acceptance checks:
  - `eval.ts` is byte-identical to plan §2.1 and to the server copy.
  - The same removals as T1 in the client `knowledge.ts`/`eval-ci.ts`, and the same barrel export.
  - `grep -rn "EvalRunRecord\|EvalOwnerKind" client/src` is empty.
  - `cd client && ./node_modules/.bin/tsc --noEmit` (filter `^.next/types`).
  - `git diff --stat -- pnpm-lock.yaml` is empty.
- test files: none (type-only; covered by T7 tests)
- insights refs: `client/INSIGHTS.md:5-11`, `client/INSIGHTS.md:107`
- depends on: none
- context: The client copy is imported as `@devdigest/shared`. The old Eval shapes are identical in both copies and unused in `client/src` (verified by grep).

#### T5: Uncached no-retry LLM provider for eval   (wave 1, owner: implementer-backend)
- owned globs: `server/src/adapters/llm/openai.ts`, `server/src/adapters/llm/anthropic.ts`, `server/src/platform/container.ts`, `server/test/llm-eval-provider.test.ts`
- covers: AC-42, AC-47 (no retry), AC-85 (provider-level timeout)
- skills_applied: onion-architecture, typescript-expert, security
- acceptance checks:
  - `OpenAIProvider`/`AnthropicProvider` constructors accept an optional `opts?: { sdkMaxRetries?: number; retries?: number; timeoutMs?: number }`:
    - `sdkMaxRetries` → SDK client `maxRetries`;
    - `retries` → every `withRetry(fn, { retries })`;
    - `timeoutMs` → SDK `timeout` and the default for `withTimeout`.
  - With no `opts`, behaviour is exactly as today.
  - New `Container.llmForEval(id)`:
    - `overrides.llm?.[id]` wins;
    - otherwise it builds a **new** provider on each call (never cached), throwing `ConfigError` when the key is missing;
    - OpenRouter gets `new OpenRouterProvider(key, { estimateCost, timeoutMs: 125_000, maxRetries: 0 })`, OpenAI/Anthropic get `{ sdkMaxRetries: 0, retries: 0, timeoutMs: 125_000 }`.
  - `llm()`/`llmCache`/`invalidateSecretCaches` unchanged.
  - Unit tests:
    - two `llmForEval` calls return different instances;
    - override returned when set;
    - `ConfigError` when the secret is missing (`MockSecretsProvider({})`);
    - with `retries: 0`, a retryable (5xx-like) failure in the stubbed create call propagates after exactly one call.
  - typecheck + unit lane.
- test files: `server/test/llm-eval-provider.test.ts`
- insights refs: `server/INSIGHTS.md:20`, `server/INSIGHTS.md:79`, `server/INSIGHTS.md:89`
- depends on: none
- context:
  - `container.ts:212-263` (`llm`, `llmWithKey`, `buildLlm`).
  - `openai.ts:51-53,96-110`; `anthropic.ts:45-46,99-117`; `withRetry` opts `retries` at `platform/resilience.ts:27,46-47`.
  - `OpenRouterProvider` options at `reviewer-core/src/llm/openrouter.ts:27-37,51-56`. Do not edit reviewer-core.
  - The constant 125 000 = `EVAL_CASE_TIMEOUT_MS + 5_000`. Define a local constant in `container.ts`; `platform/` must not import `modules/`.

#### T4: Pure eval scoring and draft helpers   (wave 2, owner: implementer-backend)
- owned globs: `server/src/modules/eval/scoring.ts`, `server/src/modules/eval/helpers.ts`, `server/src/modules/eval/constants.ts`, `server/test/eval-scoring.test.ts`, `server/test/eval-helpers.test.ts`
- covers: AC-3, AC-4, AC-5, AC-10, AC-27, AC-28, AC-29, AC-30, AC-31, AC-32, AC-33, AC-34, AC-35, AC-36, AC-37, AC-50, AC-69, AC-70, AC-73 (skill diff), AC-87, AC-90 (isSameConfig), AC-92, D15 (skillDrift)
- skills_applied: onion-architecture, typescript-expert, zod
- acceptance checks:
  - Functions and constants exactly as plan §2.4 "constants.ts", "Scoring" and "Draft from a finding".
  - The files import only `@devdigest/shared` types, `zod` and `platform/errors.ts`: no Drizzle, no adapters, no `reviewer-core` runtime.
  - `scoreCase` input: `{ expectations, kept: Finding[], returned: Finding[], ranges: Map<string, Array<[number, number]>> }`.
  - `newSideRanges(diff: UnifiedDiff)` uses `DiffHunk.newStart/newLines` (`server/src/vendor/shared/adapters.ts:192-204`).
  - `classifyCaseError(err, timeoutSentinel)` maps: timeout → `'timeout'`, `ConfigError` → `'config_error: …'`, `/schema validation/i` → `'invalid_output'`, else `'provider_error: <≤300 chars>'`.
  - `evalTaskLine(prTitle)` mirrors the wording of `taskLine` in `server/src/modules/reviews/helpers.ts` (read only; title ≤200).
  - Table tests cover every AC listed, including:
    - leading `./`;
    - off-by-one (no match);
    - missing `end_line`;
    - finding `end_line < start_line`;
    - overlap of one finding with two expectations;
    - a finding on both kinds (AC-92);
    - the `[]` case with zero and with one finding;
    - all-error run → every metric null;
    - cost null / mixed / known;
    - deltas with nulls;
    - regression exactly at 2.0 pp included and at 1.99 excluded;
    - different `dataset_version` → none;
    - skill diff added/removed/version_changed/null;
    - `isSameConfig` with `skills: null`;
    - `skillDrift` (D15): changed version, skill missing from `current` (→ `current_version: null`), no drift → `[]`, null snapshot → `[]`, snapshot order kept;
    - draft kinds incl. both marks (later wins, AC-87);
    - the neither-marked case returns null;
    - header rebuild for a `@@`-first patch;
    - null patch → `''` and `missing_patch`.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/eval-scoring.test.ts`, `server/test/eval-helpers.test.ts`
- insights refs: `server/INSIGHTS.md:10`, `server/INSIGHTS.md:14`, `server/INSIGHTS.md:60`
- depends on: T1
- context:
  - D4 decides the scoring sets: recall/precision/unexpected/pass on kept (`outcome.review.findings`); grounding and invalid citations on kept + dropped, with no kind exemption.
  - `Finding` fields are at `findings.ts:47-62`.
  - The header recipe is the same as `server/src/modules/reviews/diff-loader.ts:32-44`. Copy it; importing another module is forbidden.
  - Use the unit-testing skill rules (fixed clock, no snapshots).

#### T6: Eval repository, ports, and agents promote write   (wave 2, owner: implementer-backend)
- owned globs: `server/src/modules/eval/types.ts`, `server/src/modules/eval/repository.ts`, `server/src/modules/agents/repository.ts`, `server/test/eval-repository.it.test.ts`, `server/test/agents-promote.it.test.ts`
- covers: AC-9, AC-23, AC-24, AC-25, AC-40, AC-46, AC-75, AC-86 (repository part), AC-91 (repository part), D15 (`skillVersions`)
- skills_applied: drizzle-orm-patterns, postgresql-table-design, onion-architecture, typescript-expert
- acceptance checks:
  - `types.ts` declares, in contract and domain types only:
    - `EvalStore`;
    - `EvalAgent { id, workspaceId, name, provider, model, systemPrompt, version }`;
    - `FindingDraftSource { finding{ id, file, startLine, endLine, severity, category, title, acceptedAt, dismissedAt }, agentId: string|null, pr{ title, body }, patch: string|null }`;
    - `SkillsResolver { resolve(agentId) → { ref: EvalSkillRef, block: string }[] }`;
    - `EvalLlmFactory`, `DiffParser`, `AgentPromoter`.
  - `EvalRepository implements EvalStore`. Every query is workspace-scoped. It covers:
    - `getAgent`, `listCases`, `getCase`, `getCaseBySourceFinding`;
    - `createCase`/`updateCase`/`deleteCase`/`confirmCase`, each in **one transaction** with the dataset bump rules of AC-24, mapping unique violations (`err.code` or `err.cause.code` `'23505'`) to `ConflictError` codes `eval_case_name_taken` / `eval_case_exists_for_finding`;
    - `datasetVersion`, `listConfirmedCases`, `setCaseLastResult` (no-op if gone);
    - `findingDraftSource(ws, findingId)` (finding ⋈ review ⋈ pull, plus `pr_files.patch` for `finding.file`, all in the workspace);
    - `createRun` (one tx: run + `pending` result rows with `case_snapshot`; partial-unique violation → `ConflictError('…', …)` with code `eval_run_in_progress`);
    - `finishRunCase` (one tx: result + counters), `completeRun`, `failRun`, `failRunningRuns(now)` → count;
    - `getRun`, `listRuns(agentId, since)`, `latestCompletedRuns(agentId, 2)`, `activeRun`;
    - `dashboardAgents(ws)`, `recentRuns(ws, limit)`, `trend(agentIds, n)`;
    - `skillVersions(ws, ids) → { id, name, version }[]` (D15): reads the workspace's `skills` rows for those ids whether or not they are linked or enabled. Ids that are absent are simply not returned.
  - jsonb reads use `safeParse`. An invalid row becomes `null`/empty with a warn log, never a 500.
  - `AgentsRepository.promoteConfig(workspaceId, agentId, { provider, model, systemPrompt, skillIds: string[]|null })` runs in **one transaction** per plan §2.4 "Promote write" (A6) and returns `{ version, skippedSkillIds }` or `undefined`.
  - IT tests:
    - the AC-24 transition table;
    - delete finding → `source_finding_id` null (AC-9);
    - delete case → `eval_run_results.case_id` null and the snapshot readable (AC-25, AC-40);
    - a second `running` insert for the same agent violates the index (AC-46);
    - `failRunningRuns` (AC-86);
    - `promoteConfig` writes version N+1 with the snapshot's prompt, model and skills, keeps older `agent_versions` rows and `eval_runs` untouched, and with `skillIds: null` leaves links unchanged (AC-91);
    - `skillVersions` returns the current version of a linked, a disabled and an unlinked skill, omits a deleted id, and never returns another workspace's skill (D15).
  - typecheck + unit + `cd server && pnpm exec vitest run eval-repository agents-promote`.
- test files: `server/test/eval-repository.it.test.ts`, `server/test/agents-promote.it.test.ts`
- insights refs: `server/INSIGHTS.md:11`, `server/INSIGHTS.md:23`, `server/INSIGHTS.md:41`, `server/INSIGHTS.md:43`, `server/INSIGHTS.md:58`, `server/INSIGHTS.md:74`, `server/INSIGHTS.md:88`
- depends on: T1, T2
- context:
  - `agents/repository.ts:114-169` (update and `snapshotVersion`, `config_json` shape), `:194-207` (links), and the transactional `setSkillItems` pattern below `:226`.
  - Findings columns are at `server/src/db/schema/reviews.ts:28-46`, and `reviews.agent_id` has no FK (`:17`).
  - IT harness: `test/helpers/pg.ts` `startPg()`.

#### T13: Seed curated Security Reviewer eval cases and link the demo PR review (D14)   (wave 2, owner: implementer-backend)
- owned globs: `server/src/db/seed.ts`, `server/src/db/seed-evals.ts`, `server/test/seed-evals.it.test.ts`
- covers: AC-77, D14 (demo PR link; makes AC-3/AC-5 reachable on seeded PR #482)
- skills_applied: drizzle-orm-patterns, postgresql-table-design
- acceptance checks:
  - 10 confirmed cases per plan §2.6 in a data-only module `seed-evals.ts`. The insert logic in `seed.ts` runs after the agents loop, outside `if (!pr)`, select-before-insert by `(agent_id, name)`, plus the `eval_datasets` row with version 1 when it is absent and at least one case was inserted.
  - The Security Reviewer is looked up by name. If it is missing, throw with a clear message.
  - IT:
    - `seed(db)` twice gives the same `eval_cases` count;
    - 8 ≤ n ≤ 20;
    - ≥1 must_find, ≥1 must_not_flag, exactly one case with `[]`;
    - every `expectations` array parses with `EvalExpectations`;
    - every expectation `start_line` lies within a new-side hunk of its file (parse with `parseUnifiedDiff`);
    - skills, agents and conventions counts unchanged.
  - D14 per plan §2.6 "Demo PR link":
    - an idempotent UPDATE, after the agents loop and outside `if (!pr)`, sets `reviews.agent_id` (seed review: `kind='review'`, `model='seed'`, PR #482) and `agent_runs.agent_id` (seed run: `provider='seed'`, PR #482) to the Security Reviewer's id;
    - it applies only where `agent_id IS NULL`.
  - D14 IT tests (same file):
    - after `seed(db)` both rows carry the Security Reviewer id;
    - after a manual reset of both to null, a second `seed(db)` restores the ids (the path an existing dev DB takes on reseed);
    - a non-seed review of PR #482 with `agent_id` null stays null;
    - the `findings` rows and the run's cost/tokens are unchanged.
  - Update the `seed.ts` header comment, mentioning that existing dev DBs need `pnpm db:seed` for the link.
  - typecheck + `pnpm exec vitest run .it.test`.
- test files: `server/test/seed-evals.it.test.ts`
- insights refs: `server/INSIGHTS.md:35-36`, `server/INSIGHTS.md:44-49`, `server/INSIGHTS.md:56-57`, `server/INSIGHTS.md:95`, `server/INSIGHTS.md:108`
- depends on: T2
- context:
  - Security Reviewer at `server/src/db/seed.ts:350-360`; agent insert loop `:398-404`; seed entry `seed(db)` at `:61`.
  - The seeded run (`:189-205`, `agentId: null`, `provider: 'seed'`) and review (`:208-221`, no `agentId`, `model: 'seed'`) are created inside `if (!pr)`, before the agents exist, so the link must come later as an UPDATE.
  - `reviews.agent_id` has no FK (`server/src/db/schema/reviews.ts:17`).
  - Watch the "latest review per (pr, agent)" rule (`server/INSIGHTS.md:35,56`).
  - Use placeholder secrets only. GitHub push protection and `server/INSIGHTS.md:57` both apply.

#### T7: Client eval foundation (API, hooks, helpers, focus trap, status badge, messages)   (wave 2, owner: implementer-ui)
- owned globs: `client/src/lib/api.ts`, `client/src/lib/hooks/evals.ts`, `client/src/lib/hooks/evals.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/eval.ts`, `client/src/lib/eval.test.ts`, `client/src/lib/line-diff.ts`, `client/src/lib/line-diff.test.ts`, `client/src/components/focus-trap/**`, `client/src/components/eval-status/**`, `client/src/components/ConfirmDialog/**`, `client/messages/en/eval.json`
- covers: AC-12, AC-13, AC-14 (helpers), AC-37 (formatting), AC-72 (diff algorithm), AC-83 (trap), AC-84 (badge)
- skills_applied: frontend-architecture, react-best-practices, react-testing-library, zod, security
- acceptance checks:
  - API functions for every route in plan §2.2.
  - Hooks, keys, polling and invalidation per plan §2.5 "API + hooks", registered in the hooks barrel like their siblings.
  - `lib/eval.ts` helpers per §2.5. `parseExpectations` reasons name the issue path (for example `[0].end_line: end_line must not be below start_line`), and `formatEvalCost(null)` = "unknown" via i18n at the call site (the helper returns a token or takes the label).
  - `lib/line-diff.ts` is a pure LCS line diff.
  - `focus-trap`: `useFocusTrap` plus `FocusTrapModal` per §2.5, with tests for:
    - Tab and Shift+Tab wrap;
    - Escape → `onEscape`;
    - focus returns to the trigger on unmount;
    - nested traps (only the innermost reacts);
    - `keydown` and `click` do not propagate out of the wrapper (a parent `onKeyDown`/window listener is not called).
  - `ConfirmDialog` uses the trap. Its existing tests stay green and it gets a focus-return test.
  - `EvalStatusBadge` gives text plus an icon for pass/fail/error/never_run/draft/running/pending.
  - `eval.json` is rewritten with all key groups of §2.5, including the verbatim spec strings. Remove the old unused keys.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `git diff --stat -- pnpm-lock.yaml` is empty.
- test files: `client/src/lib/hooks/evals.test.tsx`, `client/src/lib/eval.test.ts`, `client/src/lib/line-diff.test.ts`, `client/src/components/focus-trap/FocusTrapModal.test.tsx`, `client/src/components/eval-status/EvalStatusBadge.test.tsx`, `client/src/components/ConfirmDialog/ConfirmDialog.test.tsx`
- insights refs: `client/INSIGHTS.md:5-13`, `client/INSIGHTS.md:16-17`, `client/INSIGHTS.md:23-30`, `client/INSIGHTS.md:56`, `client/INSIGHTS.md:71`, `client/INSIGHTS.md:100-101`
- depends on: T3
- context:
  - `api.ts` has `apiFetch`/`ApiError` (`client/src/lib/api.ts:23-86`). The hooks pattern is `client/src/lib/hooks/agents.ts` (keys `["agents"]`, `["agent", id]` at `:10,17`).
  - The vendored `Modal` renders in place (`client/src/vendor/ui/kit/Modal.tsx:19-67`), and `ConfirmDialog` is at `client/src/components/ConfirmDialog/ConfirmDialog.tsx:19-82`.
  - Cost formatting goes only through `src/lib/format-usage.ts`. The spec wants "unknown", not "—", for null.
  - Do not edit `src/vendor/ui`.

#### T8: Eval case executor and run runner   (wave 3, owner: implementer-backend)
- owned globs: `server/src/modules/eval/run-executor.ts`, `server/test/eval-run-executor.test.ts`, `server/test/helpers/scripted-llm.ts`
- covers: AC-31, AC-38, AC-41 (result fields), AC-42, AC-47, AC-48, AC-49, AC-50, AC-56 (last_result write), AC-85
- skills_applied: onion-architecture, typescript-expert, security
- acceptance checks:
  - `EvalCaseExecutor` and `EvalRunRunner` per plan §2.4 "Executor". The constructor takes narrow deps `{ store: Pick<EvalStore, 'finishRunCase'|'completeRun'|'failRun'|'setCaseLastResult'>, parseDiff, now, timeoutMs, log }`. No `Container`; `reviewPullRequest` is imported from `@devdigest/reviewer-core`.
  - `test/helpers/scripted-llm.ts` has a `ScriptedLLMProvider implements LLMProvider` with these features:
    - configurable `id`;
    - `script(req) → Review | Error | 'hang'`;
    - `costUsd: number|null`;
    - it records calls (`maxRetries`, `messages`).
  - Unit tests, with an in-memory fake store:
    - exactly one `completeStructured` per case with `maxRetries: 0`;
    - the assembled messages contain no callers/repo-map/intent/memory sections and contain the case files fenced;
    - invalid output → `error` + `invalid_output`, `counts: null`;
    - throw on case 2 → error with reason, case 3 still runs, no second call for case 2;
    - `'hang'` with `timeoutMs: 20` → `timeout`;
    - `finished_count` increments per case;
    - `completeRun` called with aggregated metrics (all-error → nulls) and cost (null / partial / sum);
    - `setCaseLastResult` called with the result for each case that still has a `case_id`.
  - typecheck + unit lane.
- test files: `server/test/eval-run-executor.test.ts`, `server/test/helpers/scripted-llm.ts`
- insights refs: `server/INSIGHTS.md:10`, `server/INSIGHTS.md:20-22`, `server/INSIGHTS.md:39`, `server/INSIGHTS.md:69`
- depends on: T4, T5, T6
- context:
  - `reviewPullRequest` input and outcome: `reviewer-core/src/review/run.ts:44-118,128-226`. Single-pass is one chunk (`:120-126,151-154`), and `costUsd` sums `res.costUsd` (`:191`).
  - Do not change reviewer-core.
  - Use the scoring and helpers from T4 and the ports from T6 `types.ts`.

#### T10: Case editor modal and FindingCard "Turn into eval case"   (wave 3, owner: implementer-ui)
- owned globs: `client/src/components/eval-case-editor/**`, `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/**`, `client/messages/en/prReview.json`, `client/messages/en/eval.json`
- covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-10, AC-11, AC-13, AC-14, AC-15, AC-16, AC-17, AC-19, AC-20, AC-22 (editor), AC-58 (editor), AC-79, AC-80, AC-81, AC-82, AC-83 (editor), AC-88 (UI)
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - `EvalCaseEditorModal` (`mode` union per §2.5) is built on `FocusTrapModal`. Design ref image 6: title "Eval case · <name>", Name*, Input tabs Diff / Files / PR meta, an Expected output JSON textarea with valid/invalid badge and "+ Finding skeleton", a last-run result box, a "Run on save" switch (`Toggle` inside a `<label>`), and Cancel / Run case / Save.
  - Validation:
    - name non-empty and unique among the agent's cases, using `useEvalCases`;
    - diff non-empty;
    - expected output via `parseExpectations`.
    - The reasons are shown next to the fields. Server 409/422/413 messages appear inline.
  - Save:
    - POST for a new case or one from a finding; PUT for an existing one.
    - Run on save → POST `/run` after a successful save.
    - Run case only for a stored case with no unsaved edits (A4), disabled while the agent's `active_run` is set (read `useEvalSummary`).
    - Draft: label plus a "Confirm" action (POST confirm).
  - From a finding:
    - fetch `useEvalCaseDraft`;
    - `existing_case` → edit mode;
    - `missing_patch` → message plus empty Diff;
    - 422 `eval_finding_not_judged`/`eval_agent_unknown` → message and no editor body.
  - Cancel or close stores nothing.
  - Long diff, prompt and JSON sit in `overflow: auto`, height-bounded areas and never widen the modal.
  - The FindingCard gets a "Turn into eval case" button next to Accept/Dismiss (design ref image 1). It is disabled with the visible/`aria-describedby` hint "Accept or dismiss first" when neither `accepted_at` nor `dismissed_at` is set, and it mounts the modal only on click (no data hooks before). Focus returns to the button on close.
  - RTL tests cover every AC listed, including: pressing `a` inside the open modal does not trigger the parent shortcut; the result line shows "unknown" for a null cost and an error status with its reason.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; lockfile diff empty.
- test files: `client/src/components/eval-case-editor/EvalCaseEditorModal.test.tsx`, `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.test.tsx`
- insights refs: `client/INSIGHTS.md:13`, `client/INSIGHTS.md:30`, `client/INSIGHTS.md:62`, `client/INSIGHTS.md:76-77`, `client/INSIGHTS.md:106`
- depends on: T7
- context:
  - `FindingCard` props `f`, `onAction`, `pending` at `FindingCard.tsx:26-46`; Accept/Dismiss at `:105-116`; namespace `prReview` at `:46`. It is wired from `FindingsPanel.tsx:89` and `DiffTab.tsx:94-101`; do not change those.
  - Contract `EvalCaseDraft`/`EvalCase`/`EvalCaseResult` in `@devdigest/shared`.
  - Messages-import depth in tests: count the `../` levels.

#### T9: Eval service, routes, wiring, boot reaping   (wave 4, owner: implementer-backend)
- owned globs: `server/src/modules/eval/service.ts`, `server/src/modules/eval/routes.ts`, `server/src/modules/eval/index.ts`, `server/src/modules/index.ts`, `server/src/app.ts`, `server/README.md`, `server/test/eval.it.test.ts`, `server/test/eval-runs.it.test.ts`, `server/test/helpers/eval.ts`
- covers: AC-2 (server), AC-3, AC-4, AC-5, AC-7, AC-8, AC-15 (409), AC-17, AC-19, AC-21, AC-22 (confirm), AC-24, AC-26, AC-39, AC-40, AC-41, AC-43, AC-44, AC-45, AC-46, AC-48, AC-51, AC-52, AC-58 (409), AC-61, AC-62, AC-67, AC-71, AC-74, AC-75, AC-86, AC-88, AC-89, AC-90, AC-91, D15 (`promote.skill_drift`)
- skills_applied: fastify-best-practices, onion-architecture, zod, security, drizzle-orm-patterns, typescript-expert
- acceptance checks:
  - `EvalService` with narrow deps (no `Container`) per plan §2.4 "Service".
  - The route table of §2.2 with `withTypeProvider<ZodTypeProvider>()`, `schema: { params, body, querystring, response }` and `getContext(container, req)`. Each handler is context → one service call → return.
  - `config.rateLimit` `{ max: 10, timeWindow: '1 minute' }` on POST eval-runs and POST case `/run`.
  - An encapsulated `setErrorHandler` maps `FST_ERR_CTP_BODY_TOO_LARGE` → 413 `payload_too_large` and rethrows everything else.
  - Wiring block per §2.4.
  - Register in `server/src/modules/index.ts`.
  - The `app.ts` boot reaper after `:81-86`.
  - `server/README.md` route list.
  - `test/helpers/eval.ts`: `waitForEvalRun(app, agentId, runId)` polls GET until the run is not `running`.
  - IT (`buildApp({ config, db, overrides: { llm: { [provider]: new ScriptedLLMProvider(...) } } })` after `seed(db)`, `app.inject`): every AC listed. In particular:
    - workspace isolation on every route with the provider uncalled;
    - 413 with nothing stored, while other errors keep the parent shape;
    - draft endpoint writes nothing;
    - 422/409 codes;
    - start → poll → completed with all AC-41 fields;
    - case edited after start does not change results;
    - single-case run on a draft stores `last_result`, keeps the dataset version and makes no `eval_runs` row;
    - single-case run during a run → 409;
    - compare orders old/new and sets `dataset_mismatch`/`skill_changes`/`promote.is_current_config`;
    - D15: after a run, edit a linked skill's body (version +1) and delete another skill, then compare → `promote.skill_drift` lists both (`current_version` = new version, and `null` for the deleted one); `[]` when nothing changed or the snapshot has `skills: null`;
    - promote → agent version N+1 via `GET /agents/:id/versions`, and 409 when already current;
    - `skills: null` snapshot (insert the row directly) → links unchanged and `skills_kept_current: true`;
    - summary `days` filter and deltas/regressions;
    - dashboard cards only for agents with cases, recent runs newest first;
    - boot reaping: insert a `running` row, build a second app on the same DB, the row is `failed` and a new start succeeds.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`.
- test files: `server/test/eval.it.test.ts`, `server/test/eval-runs.it.test.ts`, `server/test/helpers/eval.ts`
- insights refs: `server/INSIGHTS.md:11`, `server/INSIGHTS.md:21-23`, `server/INSIGHTS.md:42-43`, `server/INSIGHTS.md:61`, `server/INSIGHTS.md:79-80`, `server/INSIGHTS.md:88`
- depends on: T6, T8
- context:
  - Module registration `server/src/modules/index.ts:32-49`; route pattern and rate limit `server/src/modules/reviews/routes.ts:29`.
  - Background start `server/src/modules/reviews/service.ts:137`.
  - Reaper `server/src/app.ts:71-86`; error handler `:130-178`.
  - `container.skillsRepo.resolvedForAgent` (`server/src/modules/skills/repository.ts:247`) and `formatSkillBlock` (`server/src/modules/skills/helpers.ts`), imported only in the wiring block.
  - `parseUnifiedDiff` from `server/src/adapters/git/diff-parser.ts`, injected in the wiring block.
  - IT harness example `server/test/reviews.it.test.ts:104-126`.

#### T11: Agent Evals tab, metric cards, run button   (wave 4, owner: implementer-ui)
- owned globs: `client/src/app/agents/[id]/_components/AgentEditor/**`, `client/src/app/agents/[id]/page.tsx`, `client/src/components/eval-metrics/**`, `client/src/components/eval-run-button/**`, `client/messages/en/eval.json`
- covers: AC-18, AC-22 (list), AC-25 (UI), AC-37 (UI), AC-53, AC-54, AC-55, AC-56, AC-57, AC-58, AC-59, AC-79, AC-80, AC-81, AC-83, AC-84
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library
- acceptance checks:
  - Add tab `evals` to `VALID_TABS` (`client/src/app/agents/[id]/page.tsx:15,27`), `AgentEditor/constants.ts:11-15` and `AgentEditor.tsx:25-31`, after Context.
  - `EvalsTab` (design ref image 5):
    - "Eval metrics" + "View full dashboard →" (`/eval/<agentId>`);
    - `EvalMetricCards` showing recall, precision, citation accuracy and cases passed x/y from `summary.latest`, with deltas vs `previous`, an accessible delta label, and "n/a" for null;
    - "Eval cases x/y passing", "Run all evals" (`RunEvalButton`: `ConfirmDialog` with the confirmed count and estimated cost or "unknown", POST only after confirm, then progress "x/N" while `active_run`, disabled while running), and "New eval case" (opens `EvalCaseEditorModal` in `new` mode);
    - case rows with `EvalStatusBadge` (draft / never run / pass / fail / error + reason), name, "expected N findings, got M", the chip (severity · category of the first expectation or "empty []"), and run/edit/delete icon buttons with accessible names. Run is disabled while a run is active; delete goes through `ConfirmDialog`;
    - empty state when there are no cases;
    - Skeleton while loading;
    - ErrorState with retry.
  - `AgentEditor.test.tsx` provides a QueryClient, a fetch stub and `eval` messages for the new tab.
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; lockfile diff empty.
- test files: `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalsTab/EvalsTab.test.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.test.tsx`, `client/src/components/eval-metrics/EvalMetricCards.test.tsx`, `client/src/components/eval-run-button/RunEvalButton.test.tsx`
- insights refs: `client/INSIGHTS.md:23-30`, `client/INSIGHTS.md:56`, `client/INSIGHTS.md:76`, `client/INSIGHTS.md:104`
- depends on: T10
- context:
  - Vendored `MetricCard{label,value,delta,trend}`, `Sparkline` (NaN on a single point: guard by passing ≥2 points or none), `EmptyState`, `ErrorState`, `Skeleton`, `ProgressBar`.
  - Contract `EvalAgentSummary`, `EvalCaseList`.
  - Sibling tabs to copy the structure from: `AgentEditor/_components/ContextTab/`, `SkillsTab/`.

#### T12: Eval Dashboard, agent eval detail, Compare modal, nav entry   (wave 5, owner: implementer-ui)
- owned globs: `client/src/app/eval/**`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/nav-skills.test.ts`, `client/messages/en/eval.json`, `client/README.md`
- covers: AC-37 (UI), AC-60, AC-61, AC-62, AC-63, AC-64, AC-65, AC-66, AC-67, AC-68, AC-69 (banner), AC-70 (banner), AC-71, AC-72, AC-73, AC-74, AC-75 (UI), AC-76, AC-79, AC-80, AC-81, AC-82, AC-83, AC-84, AC-89, AC-90 (UI), AC-91 (UI), D15 (drift list in the Promote confirm)
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - `/eval` (design ref image 2) is a thin `page.tsx` rendering `EvalDashboardView`. It shows:
    - agent cards for agents with ≥1 case: name, model chip, "Last run vN · date · x/y pass" or "never run", and RECALL/PREC/CITE each with a `Sparkline` from `trend`;
    - a "Recent eval runs · all agents" table: agent, ran at, version, recall/precision/citation bars, pass x/y;
    - an empty state;
    - no "Run all agents" button.
    - A card links to `/eval/<agentId>`.
  - `/eval/[agentId]?days=` (design ref image 3) renders `AgentEvalView`:
    - back link "All agents", name + model chip, run count, agent selector (navigates), period 7/30/90 (default 30, kept in the URL), and Run eval (`RunEvalButton` from T11);
    - a regression banner from `summary.regressions` (names each metric and its drop);
    - `EvalMetricCards` (3 metrics) and a `LineChart` (pass `yMin={0}`) of the period runs;
    - a runs table (ran at, config vN, dataset version, recall, precision, citation, pass x/y, invalid citations, cost via `formatEvalCost`) with checkboxes. At most 2 can be selected, with "N selected", and Compare is enabled only at 2. Clicking a row shows the per-case results of that run (`useEvalRun`), with error reasons.
  - `CompareRunsModal` (design ref image 4, `FocusTrapModal`), titled "Compare runs · vOld → vNew":
    - four cards recall/precision/citation/cost old → new with ▲/▼ and a text delta;
    - the system prompt diff via `lineDiff`, as plain text, with a legend and scrollable;
    - model/provider shown when changed;
    - skill changes;
    - the "metrics are not directly comparable" warning;
    - Close;
    - one button `Promote v<new.config_version>`, disabled with "already the current configuration" when `promote.is_current_config`. It opens `ConfirmDialog`, POSTs only on confirm, and changes nothing on cancel. The dialog:
    - mentions the kept skills when `!skills_recorded`;
    - **lists `promote.skill_drift`** (D15), one line per skill: "<name>: run used v<run_version>, now v<current_version>" or "<name>: no longer exists" (strings in `eval.json` `promote.drift.*`, plain text), inside a scrollable area. With no drift, no drift section is shown.

    RTL covers drift present, a deleted skill, and no drift.
  - `nav.ts`: one SKILLS LAB item and one SHORTCUTS row exactly as plan §2.5, and nothing else in `vendor/ui`.
  - `nav-skills.test.ts` expects `["skills","agents","conventions","eval"]` and `g e`.
  - `client/README.md` route map.
  - `cd client && ./node_modules/.bin/tsc --noEmit` (ignore `^.next/types` for new routes) `&& ./node_modules/.bin/vitest run`; lockfile diff empty.
- test files: `client/src/app/eval/_components/EvalDashboardView/EvalDashboardView.test.tsx`, `client/src/app/eval/[agentId]/_components/AgentEvalView/AgentEvalView.test.tsx`, `client/src/app/eval/[agentId]/_components/CompareRunsModal/CompareRunsModal.test.tsx`, `client/src/components/app-shell/nav-skills.test.ts`
- insights refs: `client/INSIGHTS.md:49-53`, `client/INSIGHTS.md:56`, `client/INSIGHTS.md:69`, `client/INSIGHTS.md:76`, `client/INSIGHTS.md:98`
- depends on: T11
- context:
  - `nav.ts:21-37,59-70`; `FlaskConical` at `client/src/vendor/ui/icons.tsx:31`; `app-shell/helpers.ts:35` maps `/eval`.
  - Page pattern `client/src/app/agents/page.tsx`; crumbs, `AppShell`, `ErrorState`/`Skeleton` as in `client/src/app/agents/[id]/page.tsx`.
  - Next 15 `params` are async.
  - Contracts `EvalDashboard`, `EvalAgentSummary`, `EvalRunDetail`, `EvalRunComparison`, `EvalPromoteResult`.

#### T14: Hermetic sensitivity test and report template   (wave 5, owner: implementer-backend)
- owned globs: `server/test/eval-sensitivity.it.test.ts`, `server/docs/reports/2026-12-12-eval-sensitivity.md`, `server/docs/README.md`
- covers: AC-78
- skills_applied: onion-architecture, typescript-expert
- acceptance checks:
  - IT after `seed(db)`: look up the Security Reviewer and inject a `ScriptedLLMProvider` (T8 helper) for its provider. The script, keyed on the system prompt in `messages[0]`, works like this:
    - baseline returns findings exactly on each case's must_find lines;
    - the modified prompt adds one extra unexpected finding;
    - the bad prompt returns findings on must_not_flag lines and none on must_find lines.
  - Run three times via the API, changing the prompt with the existing agents update route between runs. All three runs share the same dataset version.
  - Assert: the bad run's recall < baseline recall **or** its precision < baseline precision; all runs `completed`; the dataset version is equal across runs.
  - Report template per plan §2.7 with `TBD (manual run)` cells, indexed under "Reports" in `server/docs/README.md`.
  - `cd server && pnpm exec vitest run eval-sensitivity`.
- test files: `server/test/eval-sensitivity.it.test.ts`
- insights refs: `server/INSIGHTS.md:79`, `server/INSIGHTS.md:88`
- depends on: T9, T13
- context:
  - D9: the real-model run is a manual post-implementation step (the user's key, about 3 runs × 10 calls). The main session fills in the report afterwards.
  - D16: the report template pre-fills provider `openrouter` and model `deepseek/deepseek-v4-flash` (the seed's `DEFAULT_PROVIDER`/`DEFAULT_MODEL`, `server/src/db/seed.ts:26-27`). The hermetic test injects the fake for the Security Reviewer's provider (`overrides.llm.openrouter`, `server/INSIGHTS.md:79`).
  - Server docs layout: `server/docs/README.md:9-12`.

| wave | tasks | status | check after the wave |
|---|---|---|---|
| 1 | T1, T2, T3, T5 | pending | `diff server/src/vendor/shared/contracts/eval.ts client/src/vendor/shared/contracts/eval.ts` empty; no `Eval(RunRecord\|OwnerKind\|PerTrace)` in either copy; server typecheck + unit + IT; client tsc; two new migrations present |
| 2 | T4, T6, T13, T7 | pending | server typecheck + unit + IT; client tsc + vitest; client lockfile diff empty |
| 3 | T8, T10 | pending | server typecheck + unit; client tsc + vitest |
| 4 | T9, T11 | pending | server typecheck + unit + full IT lane; client tsc + vitest |
| 5 | T12, T14 | pending | server full lanes; client tsc + vitest; lockfile diffs empty; `git diff --stat -- src/vendor/ui` touches only `nav.ts` |
| 6 | main session wrap-up | pending | the steps below |

**Wave 6 (main session):**
1. Diff the vendor copies again.
2. Lockfiles unchanged.
3. Run `plan-verifier`, then `architecture-reviewer` (up to 3 fix rounds), then `/pr-self-review`.
4. Manual AC-78 real-model run by the user (D16: Security Reviewer on `openrouter` / `deepseek/deepseek-v4-flash`, about 3 runs × 10 cases, after `pnpm db:seed` so the dev DB has the cases and the D14 link). Then fill in `server/docs/reports/2026-12-12-eval-sensitivity.md`. Also run `./scripts/e2e.sh` once to confirm that the D14 seed link breaks no flow.
5. Set SPEC-03 `Status: implemented`, and update the index lines in `server/specs/README.md:20` and `client/specs/README.md:21`.
6. Run `/engineering-insights` for server and client. Add an INSIGHTS entry for nav exception #4.
7. Conventional Commits per wave, e.g. `feat(shared): eval contracts`, `feat(db): eval tables`, `feat(eval): scoring core`, `feat(eval): routes and runner`, `feat(client): eval case editor`, `feat(client): eval dashboard`.
8. Push to `origin` and run `gh pr create --repo MaxDMT16/dev-digest`.

Next step for the executing session: Wave 1
