# Implementation Plan: Export to CI (GitHub Actions)

Status: approved
Spec: [SPEC-04 Export to CI](../../server/specs/2026-12-19-export-to-ci.md) (approved, commit 92bf83b). Branch: `MaxDMT16/ci-export`.

**Size:** medium+ — **Risk triggers:** DB schema/migration (`ci_installations`, `ci_runs`); shared Zod contracts (new `contracts/ci.ts` in both vendor copies, `trace.ts`, CI section removed from `eval-ci.ts`); new `GitHubClient` port methods (DI/adapters); secrets handling (scanner, token never exported); `reviewer-core` change (new pure modules, memory fencing, `wrapUntrusted` hardening; affects `server`); new package `agent-runner/` with a committed bundle; new routes (two modules), new screen `/ci-runs`, new agent tab and wizard, `vendor/ui/nav.ts` exception, new CI workflow, new e2e flow.
**Spec status:** exists at `server/specs/2026-12-19-export-to-ci.md` (client and reviewer-core indexes already link to it).

### Requirements review
**Verdict:** READY WITH ASSUMPTIONS

Findings (from the main-session digest, spot-checked where marked):
1. `agent_runs.pr_id` is already nullable and `source` already allows `'ci'` (`server/src/db/schema/runs.ts:15,27`, read). `createAgentRun` hard-codes `prId: string` and `source: 'local'` (`server/src/modules/reviews/repository/run.repo.ts:117-140`, read). CI runs therefore get their own insert inside the ci-runs repository transaction; `createAgentRun` stays untouched.
2. CI agent runs are stored with `pr_id = NULL`, always. Readers of `agent_runs` are `pulls/usage-total.ts`, `skills/repository.ts` (distinct PR counts filter `isNotNull(prId)`, `skills/repository.ts:289-296,317-327`, read) and `reviews/repository/run.repo.ts`. With `pr_id` null and no `run_skills` rows, CI runs never change PR cost totals, PR run history or skill stats. The link to a PR is `ci_runs.(repo_id, pr_number)`, resolved at read time for AC-81.
3. `ci_installations` / `ci_runs` exist but are unused scaffolding (`server/src/db/schema/ci.ts:4-26`, read). They lack a workspace, GitHub ids, a unique key and links (D-storage).
4. The old CI contracts (`CiTarget`, `CiFile`, `AgentManifest`, `CiExportInput`, `CiInstallation`, `CiExport`, `CiRunStatus`, `CiRun`, `CiResultArtifact`) live in `server/src/vendor/shared/contracts/eval-ci.ts:57-163` (read) and in the client copy. Nothing imports them: the only other hit is a comment in `reviewer-core/src/review/run.ts:26` (grep). They are replaced by a new byte-identical `contracts/ci.ts` in both copies.
5. `RunTrace.config.source` already accepts `'ci'` (`server/src/vendor/shared/contracts/trace.ts:76-93`, read). The CI-specific trace data (AC-73) goes into a new optional `RunTrace.ci` block.
6. reviewer-core renders memory as trusted and unfenced: `## Relevant memory` with `- item` lines (`reviewer-core/src/prompt.ts:115-116,161-163,188`, read). The server never passes memory (`server/src/modules/reviews/run-executor.ts:590` `memory: null`). AC-58 needs memory fenced. Fencing it leaves every studio prompt byte-identical. The PR description is already capped at 4000 chars and fenced (`prompt.ts:46,175-183`).
7. The GitHub port lacks repo info, ref-exists, create-new-branch-with-commit, workflow runs, run attempts, artifacts, artifact download and jobs (`server/src/vendor/shared/adapters.ts:151-184`). `commitFiles` swallows any `getRef` error and updates with `force: true` (`server/src/adapters/github/octokit.ts:331-397,382`). AC-44/45 get a **new** method that only creates a ref, so the existing `commitFiles` behaviour and its callers are left alone.
8. Repos store no GitHub numeric id, and `default_branch` is always `'main'` (`server/src/db/schema/repos.ts:15`, `repos/service.ts:98`). Both are fetched from GitHub at install time. A zip install with no token records `github_repo_id = NULL`, and the first successful sync fills it in.
9. Agents have no slug (decision 1: `slugify(name)`, fixed at install). `slugify` lives in `server/src/modules/skills/helpers.ts:19-26`. A cross-module import of module internals is a High onion finding, so it moves to `server/src/platform/slug.ts` and `skills/helpers.ts` re-exports it.
10. **Decision A1 (confirmed by the user):** the runner only receives `OPENROUTER_API_KEY` (AC-30, AC-37), while an agent's provider may be `openai` or `anthropic` (`Provider` enum, `knowledge.ts:272`). Seeded agents use `openrouter` (`server/src/db/seed.ts:27`). Only OpenRouter agents can be exported. For any other provider the Preview shows an error, Install is disabled, and the server returns 422 `ci_provider_unsupported`. This becomes a new AC in the wave-5 spec sync.
11. **Decision A2 (changed by the user): one workflow file per agent.** AC-11 names a single fixed path, `.github/workflows/devdigest-review.yml`. Instead each installation gets its own workflow at `.github/workflows/devdigest-review-<slug>.yml`, where `<slug>` is the installation's agent slug (decision 1). Several agents can therefore be installed in the same repository. Consequences:
    - **Unique keys:** `(workspace_id, repo_id, agent_id)` and `(workspace_id, repo_id, agent_slug)`.
    - **Same agent, same repo:** a second install is the **update path**. The server resolves the existing installation and rewrites it (new PR, AC-87). It never creates a second row.
    - **Slug collisions:** two different agents whose names slugify to the same slug cannot both be installed in one repo. The server returns 409 `ci_slug_taken` with `details: { agent_id, agent_name }` of the conflicting agent, and the Target step shows the conflict. A suffix is not used, because it would make the slug depend on install order and break the "slug = slugify(name)" rule. The user can rename the agent instead.
    - **Ingest (AC-72):** "run of the installed workflow file" means that installation's own file, `ciWorkflowPath(installation.agent_slug)`.
    - **Distinguishable required checks:** the workflow `name:` is `DevDigest review: <agent name>` and the job has `name: devdigest-<slug>`.
    - **Shared files:** the runner `.devdigest/runner/index.cjs` and the memory file `.devdigest/memory.jsonl` are shared by every agent in the repo (memory is repo-scoped). Manifests and skills are per agent (`.devdigest/agents/<slug>.yaml`, `.devdigest/skills/<skill-slug>.md`). Every install or update commits all of its files. If a shared file on the default branch differs, the PR updates it. If it is identical, git records no change for that path.
    - **Skill files:** they are shared by path. Two agents with the same skill slug write the same file. The content is the same, since skills are workspace-wide and unique by name. A version difference makes the PR update the file, which is the newer studio version.
    - **Runner compatibility:** the runner is shared across agents, so it must keep reading every manifest `schema_version` it has ever accepted. Manifest and artifact changes stay additive within `schema_version: 1`.
    - **Memory warning:** wizard memory edits replace the shared file for every agent in that repo. The Preview warns about this when other agents are installed in the repo.
    - **Spec amendments:** AC-11, AC-18 and AC-72 name the fixed path and change to the per-agent path in the wave-5 spec sync.
12. **Gap (assumption A3):** the install PR's own workflow run has no manifest on base (AC-55), so it has no artifact and would appear as a "missing" notice under AC-75. With decision 12, a pending installation checks only its PR state. Runs are listed only from `activated_at` (merge time for a PR install, install time for a zip install).
13. **Gap (assumption A4):** a failure to fetch the PR diff or to reach the provider in CI follows decision 10: exit 0 when Fail CI on is `never`, non-zero otherwise, with an artifact of status `failed`.
14. Spec conflicts created by decisions, flagged as **spec amendment needed after implementation** (do not edit the spec now): decision 10 changes AC-68 (`never` exits 0). Decision 9 adds a blocking workflow security policy. Decision 12 adds the pending/`pr_closed` installation state and a Remove action. A1 (now an AC), A2 (per-agent workflow path: AC-11, AC-18, AC-72), A3 and A4 above. The runner path is `.devdigest/runner/index.cjs` (CommonJS, because the target repo has no `package.json` with `"type": "module"`).
15. `AppError(code, message, status, details)` already carries `details` (`server/src/platform/errors.ts:7-12`, read), so every CI error with structured details (findings, branch, PR URL) uses it without changing `app.ts`.
16. Client: there is no YAML library in `client/` (adding one rewrites the lockfile, `client/INSIGHTS.md:5-11`). The server is therefore the **single** place for YAML parsing, the policy check and the secret scan. The client calls the Preview endpoint again (debounced) after each edit (AC-21, AC-23, decision 9).
17. AC-82 needs the text "unknown" for an unknown cost. `formatUsd` prints "—" (`client/INSIGHTS.md:28`), so CI tables use the i18n label `ci.runs.costUnknown` when `cost_usd === null` and `formatUsd` otherwise.
18. Every AC has a task and a test (section 6). AC-31 is satisfied by construction: the status is always "unknown", and the test asserts that "ready" never appears.

**Recommendations**
- Reuse: `reviewPullRequest`, `toReviewPayload`, `gateTriggered`, `countBlockers` and `OpenRouterProvider` from reviewer-core. `resolvedForAgent` ordering semantics from `server/src/modules/skills/repository.ts:247-268`. `fflate` `zipSync`/`unzipSync` with the size `filter` (`server/INSIGHTS.md:5`). `yaml` (server dep). `RateLimitError` (`errors.ts:44`). `FocusTrapModal` (`client/src/components/focus-trap`). `ExportWizardSteps` (presentational). `useUpdateAgent` (`client/src/lib/hooks/agents.ts:42-70`). EvalsTab as the tab template.
- Keep `commitFiles` untouched. Add `createBranchWithFiles`, which creates the ref with `git.createRef` and never calls `updateRef`.
- Two server modules instead of one large one: `ci-export` (generate, preview, install, zip, installations) and `ci-runs` (sync, ingest, runs list). Their file sets are disjoint, so they can run in parallel.
- Contract constants and the pure path helper (`ciWorkflowPath(slug)`, `CI_RESULT_FILE`, caps) live in `contracts/ci.ts`, so server, runner and client share one value and no module imports another module's constants.

Answers received (Interview result): D-mode multi-agent; D-tests (test-writer writes `*.it.test.ts` and e2e, implementers write unit tests); D-storage; D-sync; accepted defaults 1 to 16 (referred to as "decision N" below).

### Execution mode
multi-agent: the user's choice. It fits because the work splits into four packages with disjoint globs (server, reviewer-core, agent-runner, client). Contracts, schema and the pure engine pieces land first, and three large parallel streams follow.

### 1. Context & goals / non-goals
**Goal:** a user exports a tuned agent to one GitHub repository (4-step wizard: PR or zip). A committed, bundled runner reviews every PR in GitHub Actions with least privilege. The studio pulls results back (no inbound endpoint) and shows them on `/ci-runs` and on the agent's CI tab. The studio makes no model call.

**Non-goals** (spec): CircleCI, Jenkins, Generic CLI generators; a marketplace action; `pull_request_target`; a GitHub App or OIDC; any push channel; protection against people with write access; Memory, Multi-Agent and Performance nav items; filters on CI Runs; an ignore override for secret findings; redacting artifacts; pre-checking token permissions; auth model changes; locales other than English. Plan-level: no change to `commitFiles`, `createAgentRun`, MCP, or the studio review flow (except the memory fencing, which changes no current prompt byte).

### 2. Design

#### 2.1 Contracts: `contracts/ci.ts` (new, byte-identical in `server/src/vendor/shared` and `client/src/vendor/shared`)
Imports only `zod`, `./findings.js` (`Severity`, `FindingCategory`, `Verdict`) and `./knowledge.js` (`Provider`, `CiFailOn`, `MemoryKind`). These exist in both copies (`findings.ts:11,14,26`, `knowledge.ts:53,272/270,288/282`, grep). No `.default()` anywhere (`server/INSIGHTS.md:12`). `.nullish()` only where documented below. Barrel line `export * from './contracts/ci.js';` in both `index.ts`. Remove the "Export-to-CI + CI Runs" section from both `eval-ci.ts` copies, plus any imports that become unused.

```ts
// constants (shared by server, runner, client)
export const CI_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const ciWorkflowPath = (slug: string) => `.github/workflows/devdigest-review-${slug}.yml`; // A2: one workflow per agent
export const ciManifestPath = (slug: string) => `.devdigest/agents/${slug}.yaml`;
export const CI_MEMORY_PATH = '.devdigest/memory.jsonl';           // shared by all agents in the repo
export const CI_RUNNER_PATH = '.devdigest/runner/index.cjs';
export const CI_RESULT_FILE = 'devdigest-result.json';
export const CI_RESULT_ARTIFACT_PREFIX = 'devdigest-result-';      // + run_attempt
export const CI_MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;              // AC-72
export const CI_MAX_MEMORY_ENTRIES = 500;                          // AC-17
export const CI_MAX_MEMORY_BYTES = 256 * 1024;                     // AC-17
export const CI_MAX_PR_FILES = 20;                                 // AC-53
export const CI_PR_TITLE = 'Add DevDigest CI review';              // AC-43
export const CI_SYNC_INTERVAL_MS = 60_000;                         // AC-69

export const CiTarget = z.enum(['gha','circle','jenkins','cli']);  // UI cards
export const CiExportTarget = z.literal('gha');                    // AC-8: request schema
export const CiTrigger = z.enum(['opened','synchronize','reopened']);
export const CiPostAs = z.enum(['github_review','pr_comment','none']);
export const CiSkillRef = z.object({ slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), version: z.number().int().positive() });
export const AgentManifest = z.object({            // AC-12, AC-13 (runner validates with the same schema)
  schema_version: z.literal(1),
  name: z.string().min(1), slug: <slug regex>,
  provider: Provider, model: z.string().min(1), system_prompt: z.string(),
  strategy: z.enum(['auto','single-pass','map-reduce']),
  ci_fail_on: CiFailOn,
  manifest_version: z.number().int().positive(),   // agent configuration version
  skills: z.array(CiSkillRef),                     // ordered, enabled only
}).strict();
export const CiMemoryEntry = z.object({ kind: MemoryKind, content: z.string().min(1).max(4000), confidence: z.number().min(0).max(1) }).strict(); // AC-14
export const CiFileKind = z.enum(['manifest','skill','memory','workflow','runner']);
export const CiFile = z.object({ path: z.string(), kind: CiFileKind, contents: z.string(), editable: z.boolean(), skill_name: z.string().nullable() });
export const SecretKind = z.enum(['api_key_prefix','github_token','aws_access_key','private_key','slack_token','high_entropy_assignment']); // must equal reviewer-core SecretMatchKind
export const SecretFinding = z.object({ file: z.string(), line: z.number().int().positive(), kind: SecretKind }); // never a value (AC-24, AC-27)
export const WorkflowPolicyRule = z.enum(['pull_request_target','extra_trigger','permissions','unpinned_action','third_party_action','expression_in_run']);
export const WorkflowPolicyViolation = z.object({ rule: WorkflowPolicyRule, line: z.number().int().positive().nullable() });
export const YamlError = z.object({ message: z.string().max(300), line: z.number().int().positive().nullable() });
export const CiPreviewInput = z.object({
  repo_id: z.string().uuid(), triggers: z.array(CiTrigger).min(1), post_as: CiPostAs,
  installation_id: z.string().uuid().optional(),
  workflow: z.string().max(65_536).optional(),                     // edited text; omitted = generate
  memory: z.array(CiMemoryEntry).max(CI_MAX_MEMORY_ENTRIES).optional(), // edited entries; omitted = from studio
});
export const CiOpenPrBlock = z.enum(['no_token','too_many_files']);
export const CiPreview = z.object({
  agent_slug, manifest_version, workflow_template_version: z.number().int(),
  repo: z.object({ id, full_name }),
  files: z.array(CiFile),
  memory: z.object({ entries: z.array(CiMemoryEntry), total_count: int, omitted_count: int }),
  secret_findings: z.array(SecretFinding),
  policy_violations: z.array(WorkflowPolicyViolation),
  yaml_error: YamlError.nullable(),
  provider_supported: z.boolean(),                 // A1 (confirmed)
  open_pr_blocked: CiOpenPrBlock.nullable(),       // AC-52, AC-53
  existing_pr: z.object({ url: z.string(), number: int }).nullable(), // AC-46
  existing_installation_id: z.string().nullable(), // A2: same agent already installed in this repo → update path
  other_agents_in_repo: z.array(z.object({ agent_id: z.string(), agent_name: z.string(), agent_slug: z.string() })), // A2: shared memory warning
});
export const CiInstallInput = CiPreviewInput.extend({
  target: CiExportTarget, workflow: z.string().max(65_536), memory: z.array(CiMemoryEntry).max(CI_MAX_MEMORY_ENTRIES),
  confirm_new_pr: z.boolean().optional(),          // AC-46
});
export const CiInstallState = z.enum(['pending','active','pr_closed']);        // decision 12
export const CiCheckState = z.enum(['never','ok','no_token','no_access','rate_limited','github_unavailable']);
export const CiCheckStatus = z.object({ state: CiCheckState, last_success_at: z.string().nullable(), next_check_at: z.string().nullable() });
export const CiRunStatus = z.enum(['succeeded','failed','skipped']);
export const CiInstallation = z.object({
  id, agent_id, agent_name: z.string(), agent_slug, repo_id, repo_full_name, github_repo_id: z.number().int().nullable(),
  target: CiTarget, triggers: z.array(CiTrigger), post_as: CiPostAs,
  manifest_version: int, workflow_template_version: int,
  install_mode: z.enum(['pr','zip']), state: CiInstallState, pr_url: z.string().nullable(), branch: z.string().nullable(),
  workflow_path: z.string(),                                                          // A2: ciWorkflowPath(agent_slug)
  installed_at: z.string(), outdated: z.boolean(),                                    // AC-71
  latest_run: z.object({ status: CiRunStatus, ran_at: z.string() }).nullable(),        // AC-3
  check: CiCheckStatus,                                                                // AC-77, AC-78
});
export const CiInstallationList = z.object({ agent_slug: z.string(), items: z.array(CiInstallation) });
export const CiInstallResult = z.object({ installation: CiInstallation, pr_url: z.string(), branch: z.string(), files: z.array(z.string()) });
export const CiArtifactFinding = z.object({ file: z.string().max(500), start_line: int>=1, end_line: int>=1, severity: Severity, title: z.string().max(300), category: FindingCategory });
export const CiSeverityCounts = z.object({ CRITICAL: int>=0, WARNING: int>=0, SUGGESTION: int>=0 });
export const CiResultArtifact = z.object({        // AC-66, AC-98
  schema_version: z.literal(1),
  status: CiRunStatus, reason: z.string().max(500).nullable(),
  agent_slug, manifest_version: int.nullable(), workflow_template_version: int, runner_version: z.string(),
  model: z.string().nullable(), skills: z.array(CiSkillRef),
  repository_id: int, repository: z.string(), pr_number: int, head_sha: z.string().regex(/^[0-9a-f]{40}$/),
  workflow_ref: z.string(), workflow_run_id: int, run_attempt: int,
  verdict: Verdict.nullable(), counts: CiSeverityCounts, findings_count: int,
  findings: z.array(CiArtifactFinding).max(500),   // decision 7
  cost_usd: z.number().nonnegative().nullable(),   // null = unknown, never 0 stand-in
  tokens_in: int.nullable(), tokens_out: int.nullable(), duration_ms: int,
}).strict();
export const CiRejectReason = z.enum(['missing','too_large','schema','repository_mismatch','commit_mismatch','workflow_mismatch','agent_mismatch','credential']); // AC-75, AC-76
export const CiRun = z.object({ id, installation_id: nullable, agent: z.object({ id: nullable, name: nullable }),
  repo_id, repo_full_name, pr_number: int, pr_github_url: z.string(), studio_pr_id: z.string().nullable(),   // AC-81
  status: CiRunStatus, verdict: Verdict.nullable(), findings_count: int, counts: CiSeverityCounts,
  cost_usd: z.number().nullable(), duration_ms: int.nullable(), job_url: z.string().nullable(), run_url: z.string(),
  run_attempt: int, ran_at: z.string(), findings: z.array(CiArtifactFinding) });
export const CiRunNotice = z.object({ id, repo_full_name, run_url: z.string(), run_attempt: int, reason: CiRejectReason, ran_at: z.string() });
export const CiRunsQuery = z.object({ agent_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
export const CiRunsResponse = z.object({ runs: z.array(CiRun), notices: z.array(CiRunNotice), installations: z.array(CiInstallation) });
export const CiSyncInput = z.object({ force: z.boolean().optional() });   // Refresh = force (AC-70)
export const CiSyncResult = z.object({ checked: int, ingested: int, rejected: int, host: CiCheckStatus });
export const CiTraceInfo = z.object({ installation_id, repo: z.string(), pr_number: int, head_sha, manifest_version: int.nullable(), model: nullable,
  skills: z.array(CiSkillRef), runner_version, workflow_template_version: int, workflow_run_id: int, run_attempt: int, job_url: nullable });
```
`trace.ts` (both copies, same text): add `ci: CiTraceInfo.nullish()` to `RunTrace`. To avoid a barrel cycle, `CiTraceInfo` may be declared in `trace.ts` and re-exported from `ci.ts`; the implementer picks one and keeps both copies identical.

Server-only port additions (`server/src/vendor/shared/adapters.ts`, server copy only, domain types, no Octokit types):
```ts
getRepoInfo(repo: RepoRef): Promise<{ id: number; fullName: string; defaultBranch: string }>;
branchExists(repo: RepoRef, branch: string): Promise<boolean>;            // 404 → false, other errors throw
createBranchWithFiles(repo: RepoRef, i: { baseBranch: string; newBranch: string; message: string;
  files: { path: string; contents: string }[] }): Promise<{ branch: string; commitSha: string }>; // createRef only; 422 "already exists" → BranchExistsError; NEVER updateRef/force (AC-44)
listWorkflowRuns(repo: RepoRef, workflowFile: string, o: { createdFrom: Date; perPage: number }): Promise<WorkflowRunInfo[]>; // event=pull_request, status=completed
getWorkflowRunAttempt(repo: RepoRef, runId: number, attempt: number): Promise<WorkflowRunInfo>;
listRunArtifacts(repo: RepoRef, runId: number): Promise<{ id: number; name: string; sizeInBytes: number; expired: boolean }[]>;
downloadArtifactZip(repo: RepoRef, artifactId: number, maxBytes: number): Promise<Uint8Array>; // aborts above maxBytes
listRunAttemptJobs(repo: RepoRef, runId: number, attempt: number): Promise<{ id: number; name: string; htmlUrl: string }[]>;
// WorkflowRunInfo = { id, runAttempt, headSha, path, htmlUrl, conclusion, prNumbers: number[], createdAt: string }
```
Error mapping in the adapter, outside `withRetry`/`withTimeout` (`server/INSIGHTS.md:66`): 429, or 403 with `x-ratelimit-remaining: 0` → `RateLimitError(details: { reset_at })`. 401/403/404 on repo-level reads → new `GitHubAccessError` (code `github_no_access`, 403) in `platform/errors.ts`. 403/404 on writes → `GitHubPermissionError` (code `github_permission_denied`, 403, `details: { step: 'branch'|'commit'|'pr', missing_permission: 'contents'|'pull_requests'|'workflows'|null }`); `missing_permission` is derived from GitHub's message text when it names one (AC-50). Network → `ExternalServiceError`. Check whether the existing PR-open method and `getPullRequest` return `state`/`merged`. If they do not, extend their domain mapping additively.

#### 2.2 Data (single migration 0017, `pnpm db:generate --name ci_export`; two-step `ci_drop_scaffold` + `ci_export` if drizzle-kit prompts, `server/INSIGHTS.md:27`). Both tables are empty scaffolding.
- `ci_installations`: keep `id, agent_id (FK agents cascade), repo (full_name), target_type, installed_at`. Add `workspace_id` (FK workspaces cascade, not null), `repo_id` (FK repos cascade, not null), `github_repo_id bigint null`, `agent_slug text not null`, `triggers jsonb not null`, `post_as text enum not null`, `manifest_version int not null`, `workflow_template_version int not null`, `installed_config jsonb not null` (snapshot: provider, model, system_prompt sha256, strategy, ci_fail_on, skills [{id, slug, version}]; memory excluded, decision 11), `install_mode text enum('pr','zip')`, `state text enum('pending','active','pr_closed') not null`, `pr_url`, `pr_number int`, `branch`, `activated_at timestamptz null`, `last_checked_at`, `last_success_at`, `check_state text not null default 'never'`, `next_check_at`, `updated_at`. Unique `(workspace_id, repo_id, agent_id)` and unique `(workspace_id, repo_id, agent_slug)` (A2: several agents per repo, no slug collision). The workflow path is derived from `agent_slug` and not stored.
- `ci_runs`: keep `id, ci_installation_id (FK set null), pr_number, ran_at, status, findings_count, cost_usd, github_url (= run_url), source`. Add `workspace_id` (not null FK), `repo_id` (FK repos cascade), `repo_full_name`, `agent_id uuid null` (FK agents set null), `agent_run_id uuid null unique` (FK agent_runs set null), `github_run_id bigint not null`, `run_attempt int not null`, `head_sha text`, `verdict text null`, `reject_reason text null`, `counts jsonb`, `findings jsonb`, `duration_ms int`, `job_url text`, `created_at`. `status` values: `succeeded|failed|skipped|rejected`. Unique `(repo_id, github_run_id, run_attempt)` (AC-74). Index `(workspace_id, ran_at desc)`.
- `schema.ts` triple-edit rule only if a new file is added (`server/INSIGHTS.md:16`); `ci.ts` is already wired. `db/rows.ts` gets row types if the convention requires them.

#### 2.3 reviewer-core (pure)
- `src/secrets/scan.ts`: `scanSecrets(text: string, opts: { mode: 'full' | 'prefix_only' }): SecretMatch[]` with `{ line: number; kind: SecretMatchKind }`; no value is ever returned. `SecretMatchKind` holds exactly the six `SecretKind` values. Rules: PEM `-----BEGIN [A-Z ]*PRIVATE KEY-----`; `sk-` (incl. `sk-or-v1-`, `sk-ant-`) followed by ≥20 `[A-Za-z0-9_-]`; `gh[pousr]_[A-Za-z0-9]{36,}` and `github_pat_[A-Za-z0-9_]{22,}` → `github_token`; `AKIA[0-9A-Z]{16}`; `xox[abprs]-`. Full mode only: `high_entropy_assignment` = name matching `(secret|token|passw(or)?d|api[_-]?key|private[_-]?key|access[_-]?key|client[_-]?secret)` followed by `:`/`=`, then a value of ≥20 chars `[A-Za-z0-9+/=_\-.]` with Shannon entropy ≥ `ENTROPY_THRESHOLD` (3.5, exported constant). `${{ secrets.X }}` references and the literal placeholder words are excluded. `scanJsonSecrets(value: unknown): { path: string; kind }[]` walks the JSON and returns field paths (AC-67).
- `src/diff/parse-unified-diff.ts`: move `parseUnifiedDiff` from `server/src/adapters/git/diff-parser.ts:14-79` verbatim. Export it from the package index. `server/src/adapters/git/diff-parser.ts` becomes a re-export (`export { parseUnifiedDiff } from '@devdigest/reviewer-core'`) so existing callers (`reviews/diff-loader.ts`) are unchanged.
- `src/output/severity-counts.ts`: `countBySeverity(findings): Record<Severity, number>`.
- `prompt.ts`: memory block → `## Relevant memory\n${wrapUntrusted('memory', …)}`. With no memory the output is byte-identical (the existing `test/prompt.test.ts` baseline must still pass). `wrapUntrusted` neutralises `</untrusted>` case- and whitespace-insensitively (same rewrite as `renderProjectContextSection`, `reviewer-core/INSIGHTS.md:6`). Inputs without such variants stay byte-identical.

#### 2.4 Server module `modules/ci-export` (template: `modules/brief`, `modules/eval`)
- `types.ts`: ports `CiExportStore` (repository), `RunnerBundleSource { read(): Promise<string> }`, `GetGitHub = () => Promise<GitHubClient>`; domain types `ExportAgent`, `ExportSkill`, `InstalledConfig`.
- Pure files:
  - `generate.ts`: `buildManifest` (path `ciManifestPath(slug)`), `buildSkillFiles` (slug collision among this agent's skills → `-2`, `-3`; files under `.devdigest/skills/` are shared by path across agents, see A2), `buildMemoryFile` (shared `CI_MEMORY_PATH`) (JSONL with keys exactly `kind, content, confidence`), `applyMemoryCap(entries)` (sort confidence desc, then created_at desc; ≤500 entries and ≤256 KB of serialized lines; returns `{entries, omitted_count, total_count}`, decision 6), `buildFileSet(...)`, `exportedConfigOf(agent, skills)`, `isOutdated(snapshot, current)` (AC-71).
  - `workflow.ts`: `renderWorkflow({ slug, agentName, triggers, postAs, templateVersion })` for the file `ciWorkflowPath(slug)`. The agent name enters YAML only as a scalar serialized by `yaml` (quoted, newlines and control characters stripped, capped at 80 chars), never as raw text and never inside `run:`. It also returns constants `CHECKOUT_SHA`, `UPLOAD_ARTIFACT_SHA` (with `# vX.Y.Z` comments) and `WORKFLOW_TEMPLATE_VERSION = 1`.
  - `policy.ts`: `checkWorkflow(text) → { yaml_error, violations }` using `yaml` `parseDocument` with line positions (decision 9).
  - `pr-body.ts`: file list plus the `OPENROUTER_API_KEY` instruction (AC-47).
  - `branch.ts`: candidate names `devdigest/ci`, `devdigest/ci-2` … up to `-50` (AC-45).
  - `scan.ts`: runs `scanSecrets` per file (`prefix_only` for `kind === 'runner'`, decision 8) and maps to `SecretFinding` with the file path.
- Generated workflow (AC-35 to AC-41). This is the exact shape; the SHAs must be verified at implementation (see T6):
  ```yaml
  # Generated by DevDigest (workflow template v1). Agent: <slug>
  # File: .github/workflows/devdigest-review-<slug>.yml (one workflow per agent, A2)
  name: "DevDigest review: <agent name>"     # distinguishable in the checks list
  on:
    pull_request:
      types: [opened, synchronize]          # from Configure
  permissions:
    contents: read
    pull-requests: write
  jobs:
    review:
      name: devdigest-<slug>                 # check name used in branch protection
      runs-on: ubuntu-latest
      timeout-minutes: 20
      steps:
        - uses: actions/checkout@<40-hex>   # vX.Y.Z
          with:
            ref: ${{ github.event.pull_request.base.sha }}
            persist-credentials: false
        - name: DevDigest review
          env:
            OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
            GITHUB_TOKEN: ${{ github.token }}
            DEVDIGEST_AGENT: <slug>
            DEVDIGEST_POST_AS: github_review
            DEVDIGEST_WORKFLOW_TEMPLATE_VERSION: "1"
          run: node .devdigest/runner/index.cjs
        - uses: actions/upload-artifact@<40-hex>   # vX.Y.Z
          if: always()
          with:
            name: devdigest-result-${{ github.run_attempt }}
            path: devdigest-result.json
            if-no-files-found: ignore
  ```
  `run:` contains no `${{` at all. Event data reaches the runner only through `GITHUB_EVENT_PATH` and the API (AC-39). The artifact name needs no slug because artifacts are scoped to their own workflow run.
- File set for one install (A2):
  - per agent: `ciWorkflowPath(slug)`, `ciManifestPath(slug)`, the agent's `.devdigest/skills/<skill-slug>.md` files;
  - shared by all agents in the repo: `.devdigest/runner/index.cjs`, `.devdigest/memory.jsonl`.
  
  The install commit always carries the full set. A shared file that differs on the default branch is updated by the PR; an identical one produces no change. Another agent's workflow or manifest is never touched.
- Policy rules (decision 9). Each is a `violation` that blocks Install:
  - `on` contains `pull_request_target` → `pull_request_target`; any other trigger key → `extra_trigger`.
  - Top-level `permissions` missing, or any scope other than `contents: read` / `pull-requests: write` / `none`, or any job-level `permissions` → `permissions`.
  - Every `uses:` must be `actions/checkout@<40-hex>` or `actions/upload-artifact@<40-hex>`; a tag or branch gives `unpinned_action`, any other owner/action gives `third_party_action`.
  - Any `run:` containing `${{` → `expression_in_run`.
- `repository.ts`: reads agent (workspace-scoped, incl. version), enabled skills in `agent_skills.order` with versions (same rule as `skills/repository.ts:247-268`; own query, onion), repo-scoped memory `scope = 'repo'` for the repo (`schema/knowledge.ts:8-29`), repos of the workspace; installation upsert/get/delete/list-by-agent with latest run (join `ci_runs`, status ≠ rejected); `findInstallation(ws, repoId, agentId)` (update path); `findBySlug(ws, repoId, slug)` (collision check); `listOtherAgentsInRepo(ws, repoId, agentId)`. The insert maps the unique violation on `(workspace_id, repo_id, agent_slug)` to `ci_slug_taken` (race-safe), checking `constraint_name` (`server/INSIGHTS.md:25`).
- `service.ts` `CiExportService({ store, bundle, github: GetGitHub, clock })`. No LLM dep (AC-79).
  - Slug resolution (decision 1, A2): when this agent already has an installation in the repo, use the stored `agent_slug` and the update path (`existing_installation_id` is set, triggers/post_as default to the stored ones). Otherwise use `slugify(agent.name)` (fallback `agent`), validated by `CI_SLUG_RE`. If another agent's installation in the repo holds that slug → 409 `ci_slug_taken {agent_id, agent_name}`.
  - `preview(ws, agentId, input)`: agent + repo (404 if foreign) → slug resolution (409 on collision) → `provider_supported` (A1) → `other_agents_in_repo` → files (memory from input or studio + cap) → `AgentManifest.parse` of the generated manifest object (AC-13) → workflow from input or rendered → `checkWorkflow` → scan → `open_pr_blocked` (`no_token` when `github()` throws `ConfigError`, `too_many_files` when >20) → `existing_pr` (pending installation for this agent+repo whose PR `getPullRequest` reports open; GitHub errors → null).
  - `installPr(ws, agentId, input)`, in order:
    1. Re-run everything from preview server-side (AC-26). Errors: 422 `ci_secret_findings {findings}`, 422 `ci_workflow_policy {violations}`, 422 `ci_workflow_invalid_yaml {yaml_error}`, 422 `ci_provider_unsupported`, 422 `ci_too_many_files`.
    2. `github()`: `ConfigError` → 422 `ci_no_token`.
    3. `getRepoInfo`.
    4. AC-46: if `existing_pr` and `!confirm_new_pr` → 409 `ci_open_pr_exists {pr_url}`.
    5. First free branch (AC-45). On `BranchExistsError` race, retry the next name once.
    6. `createBranchWithFiles` from the default branch.
    7. Open PR `CI_PR_TITLE` against `defaultBranch` with `pr-body`. Failure after the branch exists → 502 `ci_pr_open_failed {branch, message}` and **no installation** (AC-51).
    8. Upsert the installation, keyed by `(workspace, repo, agent)`: state `pending`, snapshot, versions, `github_repo_id`, `pr_url/number`, `branch`, `install_mode 'pr'`. A second install of the same agent in the same repo (with or without `installation_id`) rewrites the same row (AC-87, A2). An `installation_id` that belongs to another agent or repo → 404.
  - `exportZip(ws, agentId, input)`: same validation (no file cap, no token needed) → `zipSync` → upsert the installation with state `active`, `activated_at = now`, `install_mode 'zip'`, `github_repo_id` from `getRepoInfo` when a token exists (errors ignored) → returns `{ bytes, filename: 'devdigest-ci-<slug>.zip' }`.
  - `listInstallations(ws, agentId)`: rows plus `outdated` (current `exportedConfigOf` vs snapshot) plus `latest_run` plus `check`.
  - `removeInstallation(ws, id)`: deletes the studio row only (decision 12).
- Logging: counts only, plus file and line for findings, never contents or values (AC-27).
- `routes.ts` (per-route `rateLimit`):
  - `GET /agents/:id/ci/installations` → `CiInstallationList`
  - `POST /agents/:id/ci/preview` → `CiPreview`
  - `POST /agents/:id/ci/install` → 201 `CiInstallResult`
  - `POST /agents/:id/ci/zip` → 200 `application/zip` with `content-disposition`
  - `DELETE /ci/installations/:id` → 204

  Body ≤ 1 MB fits the global limit (workflow 64 KB + memory ≤ 256 KB + JSON overhead); no per-route `bodyLimit` is needed. Wiring block: `new CiExportService({ store: new CiExportRepository(c.db), bundle: c.runnerBundle, github: () => c.github(), clock: () => new Date() })`.
- Runner bundle: new `src/adapters/runner-bundle/fs.ts` (`FsRunnerBundleSource(path)` reads `AGENT_RUNNER_BUNDLE_PATH`). Default: `<server root>/../agent-runner/dist/index.cjs`, resolved in `platform/config.ts`. A missing file gives `ConfigError('runner_bundle_missing')`. `Container.runnerBundle` is a memoized getter with `overrides.runnerBundle`.

#### 2.5 Server module `modules/ci-runs`
- Pure:
  - `validate.ts`: `validateArtifact({ rawJson, sizeBytes, run, installation }) → { ok: true, artifact } | { ok: false, reason: CiRejectReason }`, in this order: size → `scanSecrets(rawJson, 'full')` → JSON parse + `CiResultArtifact.safeParse` → workflow (`run.path === ciWorkflowPath(installation.agent_slug)` and `artifact.workflow_ref` contains that path; another agent's workflow in the same repo → `workflow_mismatch`) → repository id → `head_sha === run.headSha` → `agent_slug === installation.agent_slug` → run id and attempt.
  - `mapping.ts`: artifact → agent run values (`source: 'ci'`, `prId: null`, `status: 'done' | 'failed' | 'skipped'`, `costUsd` null stays null, `blockers` from counts vs manifest fail-on when known, else null) and `RunTrace` with `config.source = 'ci'`, `ci: CiTraceInfo`, empty prompt assembly/log; it must pass `RunTrace.parse`.
  - `backoff.ts`: `nextAllowed(now, state)`.
- `repository.ts`: list installations (workspace), update check columns, `existingRunKeys(repoId, runIds)`, `insertAccepted(…)` (**one transaction**: `agent_runs` + `run_traces` + `ci_runs`; on `23505` of the unique key → skip, using `isUniqueViolation`-style `err.cause.code` handling, `server/INSIGHTS.md:47`), `insertRejected(…)`, `listRuns(ws, {agentId, limit})` (join agents for the name, `pull_requests` on `(repo_id, number)` for `studio_pr_id`), `listNotices`.
- `service.ts` `CiRunsService({ store, github: GetGitHub, clock })`. In-memory `hostBackoffUntil` and a single-flight promise per workspace (cleared in `.finally`, `server/INSIGHTS.md:21`). No LLM dep (AC-79).
  - `sync(ws, { force })`:
    1. No installations → return without any GitHub call.
    2. `github()` `ConfigError` → every installation gets `check_state = no_token` (AC-78).
    3. Host backoff active → return the current status (AC-77).
    4. Group installations by repo (A2: a repo can hold several). All installations of a repo are checked together in one pass. Skip the repo when `!force && max(last_checked_at of its installations) + 60 s > now` (AC-69, per repository).
    5. `pending` → `getPullRequest(pr_number)`: merged → `active` with `activated_at = merged_at`; closed unmerged → `pr_closed`.
    6. `active` → backfill `github_repo_id` if null → `listWorkflowRuns(ciWorkflowPath(installation.agent_slug), createdFrom: activated_at)` (one call per installation, inside the repo's pass) → for each run, attempts `1..runAttempt` not yet stored (`getWorkflowRunAttempt` for earlier ones, decision 2) → artifact `devdigest-result-<attempt>` (missing or expired → reject `missing`; `sizeInBytes > CI_MAX_ARTIFACT_BYTES` → `too_large` without download) → `downloadArtifactZip` → `unzipSync` with a `filter` that admits only `CI_RESULT_FILE` with `originalSize ≤ 5 MB` → validate → `listRunAttemptJobs` (first job `htmlUrl`) → insert.
    7. Errors: `RateLimitError` → `hostBackoffUntil = reset_at`, `check_state = rate_limited`, `next_check_at = reset_at`, stop all further requests. `ExternalServiceError` → `github_unavailable` with `next_check_at = now + 60 s`. `GitHubAccessError` → `no_access` for that repo only. Success → `ok` and `last_success_at`.
  - `listRuns(ws, query)` → `CiRunsResponse`. The installations come from the same repository with `outdated` omitted (`false`); the CI tab uses `ci-export` for outdated.
- `routes.ts`: `POST /ci/sync` → `CiSyncResult`; `GET /ci/runs` → `CiRunsResponse`. Registration in `modules/index.ts` is done by T11 (wave 3) to keep wave-2 globs disjoint.
- Seed (`db/seed-ci.ts` data + `seed.ts` logic, outside `if (!pr)`, idempotent through the unique keys): one `active` zip installation of Security Reviewer on `acme/payments-api` (github_repo_id 1001, slug `security-reviewer`, workflow `.github/workflows/devdigest-review-security-reviewer.yml`). Two accepted runs on PR #482: attempt 1 `failed` with 2 CRITICAL findings and `$0.03`; then `succeeded` with cost null (AC-82 "unknown"). One rejected notice (`credential`). Runs use fixed `ran_at`; agent_runs `pr_id` null.

#### 2.6 Package `agent-runner/` (new, npm, Node 22, zod 3 = same major/minor as `reviewer-core/package.json`)
- Files: `package.json` (`@devdigest/agent-runner`, private, `"type": "module"` for sources), `package-lock.json`, `tsconfig.json` (paths `@devdigest/reviewer-core` → `../reviewer-core/src`, `@devdigest/shared` → `../server/src/vendor/shared`, as `reviewer-core/tsconfig.json:22-25`), `build.mjs` (esbuild pinned exact; `bundle`, `platform: 'node'`, `target: 'node22'`, `format: 'cjs'`, `minify: false`, `legalComments: 'none'`, `define RUNNER_VERSION` from package.json, `outfile: dist/index.cjs`). A resolve plugin forces `zod`, `openai` (incl. subpaths) and `yaml` to `agent-runner/node_modules`. A metafile check fails the build if any input resolves into `server/node_modules` or `reviewer-core/node_modules`. `vitest.config.ts`, `README.md`, `AGENTS.md` + `CLAUDE.md` (`@AGENTS.md`), `INSIGHTS.md`, `specs/README.md` (links SPEC-04), `docs/README.md`, `dist/index.cjs` (committed; `.gitignore` already un-ignores it, root `.gitignore:2-6`).
- Scripts: `typecheck`, `test`, `build`, `check:boundaries` (grep: no `server/src` import except `vendor/shared`; `process.env` only in `src/env.ts`; no `child_process`, `eval`, `new Function`), `check:bundle` (`npm run build && git diff --exit-code -- dist/`).
- `src/`:
  - `env.ts`: zod-parsed env and `GITHUB_EVENT_PATH` JSON: repo, repository id, PR number, head sha, base sha, title, body, run id, attempt, workflow ref, `DEVDIGEST_AGENT` (slug regex, no path traversal), `DEVDIGEST_POST_AS`, template version.
  - `inputs.ts`: reads its own manifest at `ciManifestPath(DEVDIGEST_AGENT)`, the manifest's skills and the shared `.devdigest/memory.jsonl` from cwd = base checkout (AC-40, AC-54). The agent is chosen only by the `DEVDIGEST_AGENT` env of its own workflow (A2). The runner never lists or reads other agents' manifests.
  - Shared-runner compatibility (A2): one runner file serves every agent in the repo. It accepts every manifest `schema_version` it has ever supported (today only `1`), and manifest/artifact changes stay additive. A test pins a v1 manifest fixture that must keep parsing.
  - `github.ts`: fetch-based, `GITHUB_TOKEN` never logged. Functions: get PR diff (`Accept: application/vnd.github.diff`), post review, post comment.
  - `review.ts`: `reviewPullRequest` with `OpenRouterProvider(key)`. Strategy, skills and memory come as strings. The PR title and the body (capped at 4000) go only through `prDescription` (fenced). Task = `Review pull request #<n>`. The system prompt gets one appended CI rule: refer to credentials by file and line, never reproduce a value (AC-96).
  - `result.ts`: builds the `CiResultArtifact`, `scanJsonSecrets`, `CiResultArtifact.parse` (AC-98), and writes or skips the file.
  - `post.ts`: `toReviewPayload`. Event forced to `REQUEST_CHANGES` when the gate triggers, else `COMMENT` (AC-62). A 422 on inline comments → one retry body-only. The body is scanned before posting; a match → do not post, and the artifact path fails (AC-96, AC-67).
  - `exit.ts`: pure `decideExit`.
  - `main.ts`: orchestration with injected deps (fs, fetch, provider factory, clock, logger) for tests.
- Outcome table (AC-55 to AC-68, decision 10, A4):

| Case | model call | post | artifact | exit |
|---|---|---|---|---|
| manifest missing on base | no | no | none | 0 (AC-55) |
| manifest invalid / skill file missing | no | no | failed + reason | 1 (AC-56) |
| `OPENROUTER_API_KEY` empty | no | no | skipped | 0 (AC-57) |
| model/provider or diff fetch failure | yes/no | no | failed + reason | 0 if `never`, else 1 (decision 10, A4) |
| success | 1 review | per post_as | succeeded | 1 iff a kept finding ≥ threshold (AC-61) |
| post fails | — | logged | written | unchanged (AC-65) |
| artifact secret scan hit | — | — | file deleted, locations logged | 1, status failed (AC-67) |

#### 2.7 Client
- `lib/api.ts`: `getCiInstallations(agentId)`, `previewCi(agentId, body)`, `installCi(agentId, body)`, `downloadCiZip(agentId, body)` via a new `apiFetchBlob` (same error parsing as `apiFetch`), `deleteCiInstallation(id)`, `getCiRuns(query)`, `syncCi(body)`.
- `lib/hooks/ci.ts` (registered in the `hooks/index.ts` barrel):
  - `useAgentCiInstallations(agentId)` → `["ci","installations",agentId]`
  - `useCiRuns(agentId?)` → `["ci","runs",agentId ?? "all"]`
  - `useCiPreview(agentId, input, enabled)` → `["ci","preview",agentId,input]`; keepPreviousData; `refetchOnWindowFocus: true` (AC-25 "returns to the wizard")
  - `useInstallCi`, `useDownloadCiZip`, `useDeleteCiInstallation` (invalidate `["ci"]`)
  - `useCiSync()` (mutation, Refresh)
  - `useCiAutoSync()` → `useQuery(["ci","sync"], () => api.syncCi({}), { refetchInterval: CI_SYNC_INTERVAL_MS })`; invalidates `["ci","runs"]` and `["ci","installations"]` when `ingested > 0` or a state changed (D-sync, decision 4)
- `lib/ci.ts` (pure): status/check-state/reject-reason → i18n keys; `costLabel`; `apiErrorText(t, err)` for CI error codes; `relativeTime` through `useFormatter` in components.
- `components/ci-auto-sync/CiAutoSync.tsx` (renders null) mounted once inside `QueryClientProvider` in `lib/providers.tsx`.
- `components/ci-runs-table/CiRunsTable.tsx` (shared by `/ci-runs` and the CI tab; prop `showAgent`): columns repository, PR (studio link `/repos/:repoId/pulls/:number` when `studio_pr_id`, else GitHub `pr_github_url`, `target="_blank" rel="noopener noreferrer"`), agent, status (text + colour, AC-93), verdict, findings, cost (`unknown` or `formatUsd`), duration, job link, attempt. A row expander lists `findings` as plain text.
- `app/ci-runs/page.tsx` (thin server page) + `_components/CiRunsView/`: Refresh, check-status banner per repo (`GitHub unavailable`, `rate limited, next check at <time>` + last success, `no token`, `no access`), notices list (repo, run link, reason), empty state (no installations → how to export, AC-84), "No CI runs yet" (AC-95), loading (`role="status"` wrapper), error + own Retry button (AC-92; `ErrorState`'s English Retry is not used).
- `vendor/ui/nav.ts` (approved exception, decision 16): new group `GLOBAL` with `{ key: "ci-runs", icon: <existing IconName, e.g. "Activity"/"PlayCircle" if present in icons.tsx>, href: "/ci-runs", gKey: "r" }` and a `g r` SHORTCUTS row. `nav-skills.test.ts` asserts the group and unique gKeys. `shell.json` `nav.ci-runs` = "CI Runs" and group label "Global".
- Agent editor:
  - Tab `ci` after `evals` (`AgentEditor/constants.ts:11-16`, `AgentEditor.tsx:17-28`).
  - `_components/CiTab/`: header "CI deployment", badge "Active in N repos" (ICU plural), Update CI config (disabled + hint when nothing is outdated, AC-88; picker when several are outdated, AC-87), Add to CI, Fail CI on segmented control (radio group with `role="radiogroup"`, `useUpdateAgent`, AC-86), installation rows (repo, "GitHub Actions" chip as a `span`, workflow file name `devdigest-review-<slug>.yml`, `v<manifest>·t<template>`, latest run status + relative time or "no runs yet", outdated text badge, state pending/PR closed with link, check reason, Remove with confirm), dashed "+ Add repository" row, empty state (AC-85), run history via `CiRunsTable showAgent={false}`, Refresh.
  - `_components/ExportCiWizard/` inside CiTab: `FocusTrapModal`, `ExportWizardSteps` plus a local `aria-current="step"` list (AC-90); a `useReducer` state machine in `hooks/useWizardState.ts` (step, repoId, triggers, postAs, workflowText|null (null = generated), workflowEdited, memoryEntries (with client ids, `client/INSIGHTS.md:88`), memoryEdited, installMode, confirmNewPr).
  - Steps: `TargetStep` (4 cards as `radio` buttons, 3 disabled with "soon"; repo select from `useRepos`; a repo where this agent is already installed shows "Installed: continuing updates it" (A2 update path); a `ci_slug_taken` 409 shows "Another agent (<name>) already uses the name <slug> in this repository; rename one agent"; a `ci_provider_unsupported` / `provider_supported: false` shows the OpenRouter-only error (A1)), `PreviewStep` (file list buttons, content pane; the workflow file is shown under its per-agent name with the "editable" badge; memory entry list with edit/remove; warnings, plus a shared-memory warning naming `other_agents_in_repo` when non-empty (A2); secret findings with where-to-fix; YAML error with line; policy violations), `ConfigureStep` (trigger toggles, ≥1 rule, Secrets expected table with status "unknown", Post results as radios, info box; changing an option after edits → confirm dialog, AC-20), `InstallStep` (two option cards, hints for no token / >20 files / permissions (AC-97), existing-PR prompt, Install, PR link or branch + error, zip download).
  - Close (X/Esc/Cancel) asks for confirmation when edited (AC-89).
  - Preview is debounced (400 ms) on edits.
  - `ConfigTab` re-syncs its local `ci_fail_on` when `agent.ci_fail_on` changes (fix at `ConfigTab.tsx:29-39`).
- i18n: `messages/en/ci.json` (extend `runs`, `exportWizard`, `ciTab`; add `errors`, `status`, `check`, `reject`, `secrets`, `policy`, `memory`, `failOn`, `zip`), `agents.json` `editor.tabs.ci` (exists).

### 3. Tasks

| id | owner | owned file globs | depends_on | covers (AC ids) | skills_applied | acceptance checks |
|---|---|---|---|---|---|---|
| T1 | backend | `server/src/vendor/shared/contracts/ci.ts`, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/index.ts`, `server/test/ci-contracts.test.ts` | — | AC-8, AC-11 (paths), AC-12, AC-13 (schema), AC-14 (schema), AC-66, AC-73 (trace), AC-98 (schema) | zod, typescript-expert, onion-architecture | §2.1 shapes; no `.default()`; old CI section removed; tests parse a valid manifest/artifact and reject: target `circle`, unknown key (strict), cost `-1`, bad sha, missing slug, slug `../x`; `ciWorkflowPath('security-reviewer') === '.github/workflows/devdigest-review-security-reviewer.yml'`; parity: server `ci.ts` byte-equals client `ci.ts` (skip with a message if the client file is absent, so the wave can land in any order). `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T2 | ui | `client/src/vendor/shared/contracts/ci.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/index.ts` | — | AC-8, AC-94 (types for UI) | zod, frontend-architecture | `ci.ts` text identical to §2.1 (main session diffs after wave 1); `RunTrace.ci` added identically; client CI section of `eval-ci.ts` removed. `cd client && ./node_modules/.bin/tsc --noEmit` (ignore `.next/types` noise) `&& ./node_modules/.bin/vitest run`; `git diff --stat -- pnpm-lock.yaml` empty |
| T3 | reviewer-core | `reviewer-core/src/secrets/**`, `reviewer-core/src/diff/**`, `reviewer-core/src/output/severity-counts.ts`, `reviewer-core/src/prompt.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/secrets-scan.test.ts`, `reviewer-core/test/parse-unified-diff.test.ts`, `reviewer-core/test/severity-counts.test.ts`, `reviewer-core/test/prompt.test.ts`, `reviewer-core/README.md`, `server/src/adapters/git/diff-parser.ts` | — | AC-23 (engine), AC-24 (no value), AC-27, AC-58 (memory fencing), AC-59, AC-61 (counts) | onion-architecture, typescript-expert, security, zod | Scanner: each rule positive/negative, line numbers, `prefix_only` ignores entropy, `${{ secrets.X }}` not flagged, results contain no matched substring (assert `JSON.stringify(result)` lacks the fake key); `scanJsonSecrets` returns paths. Diff parser tests moved/added; server re-export compiles. Prompt: baseline byte-identical without memory; memory fenced; `</UNTRUSTED >` neutralised. No I/O imports. `cd reviewer-core && npm run typecheck && npm test` then `cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T4 | backend | `server/src/db/schema/ci.ts`, `server/src/db/schema.ts`, `server/src/db/rows.ts`, `server/src/db/migrations/**` | — | AC-49 (storage), AC-73 (link), AC-74 (unique key), AC-75 (rejected rows) | drizzle-orm-patterns, postgresql-table-design | §2.2 columns, FKs, unique `(workspace_id, repo_id, agent_id)`, `(workspace_id, repo_id, agent_slug)` (A2) and `(repo_id, github_run_id, run_attempt)`; migration generated by `pnpm db:generate --name ci_export` (never hand-edited; two-step if prompted); `pnpm typecheck`; `pnpm db:migrate` against a scratch DB if available |
| T5 | backend | `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/**`, `server/src/adapters/mocks.ts`, `server/src/platform/errors.ts`, `server/test/github-ci-port.test.ts` | — | AC-43, AC-44, AC-45, AC-50, AC-72 (GitHub reads), AC-77, AC-78 | onion-architecture, typescript-expert, security, fastify-best-practices | Port methods of §2.1 in domain types; Octokit impl with `withRetry`/`withTimeout`; `createBranchWithFiles` uses `createRef` only (grep shows no `updateRef`/`force` in it); error mapping (RateLimitError with `reset_at`, GitHubAccessError, GitHubPermissionError with `step`/`missing_permission`); `downloadArtifactZip` enforces `maxBytes`; `MockGitHubClient` gets configurable fakes (repo info, branches set, runs, attempts, artifacts → bytes, jobs, injectable errors per method) and records calls. Unit test against the mock behaviour + (if the adapter accepts an injected Octokit) a test that `createBranchWithFiles` never calls `updateRef`. Existing `commitFiles` unchanged. Server typecheck + unit lane |
| T6 | backend | `server/src/modules/ci-export/**`, `server/src/modules/index.ts`, `server/src/adapters/runner-bundle/**`, `server/src/platform/slug.ts`, `server/src/platform/config.ts`, `server/src/platform/container.ts`, `server/src/modules/skills/helpers.ts`, `server/.env.example`, `server/test/ci-export-*.test.ts` | T1, T3, T4, T5 | AC-8, AC-9, AC-10, AC-11, AC-12, AC-13, AC-14, AC-17, AC-18, AC-21, AC-22, AC-23, AC-24, AC-25, AC-26, AC-27, AC-34, AC-35, AC-36, AC-37, AC-38, AC-39, AC-40, AC-41, AC-43, AC-44, AC-45, AC-46, AC-47, AC-48, AC-49, AC-50, AC-51, AC-52, AC-53, AC-71, AC-79, AC-87 (server), decisions 1, 6, 8, 9, 11, 12 (remove), A1, A2 | onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert | §2.4. Verify action SHAs: `git ls-remote --tags https://github.com/actions/checkout 'v7.0.1^{}'` and `…/upload-artifact 'v7.0.2^{}'` (if a tag is absent use the latest release tag; record tag + peeled commit SHA in `workflow.ts` comments). Unit tests (fakes, fixed clock): manifest fields & order; memory JSONL keys exactly 3; cap keeps highest confidence and reports omitted; skill slug collision; file list exact (AC-11) incl. no skill files when none; generated files contain neither fake provider key nor fake GitHub token present in a fake secrets store (AC-22); workflow: only `pull_request` + chosen types, permissions exactly two, SHAs 40-hex, `persist-credentials: false`, base-sha ref, no `${{` in `run:`; policy check flags each rule with line; YAML error line; scan uses prefix-only for runner; install: branch picking `-2`, PR body lists files + secret hint, existing PR → 409 unless confirmed, permission error → 403 with step, PR open failure → 502 with branch and no installation row, >20 files → 422, no token → 422 `ci_no_token` and preview `open_pr_blocked: no_token`, secret in memory → 422 with file+line and no value in body or logs (capture logger), A1 non-OpenRouter agent → preview `provider_supported: false` and install/zip 422 `ci_provider_unsupported`; A2: workflow path `devdigest-review-<slug>.yml`, `name:` contains the agent name (YAML-escaped: a name with `:`/`"`/newline still yields valid YAML and passes the policy check), job `name: devdigest-<slug>`; a second agent in the same repo gets its own workflow/manifest while runner and memory paths are shared; a second install of the same agent in the same repo updates the existing row (no new row, `existing_installation_id` set); slug collision with a different agent → 409 `ci_slug_taken` with that agent's id/name (incl. unique-violation race path); zip contains same paths; outdated true after model change and false after memory change; service deps contain no LLM. Server typecheck + unit lane. Register `ciExport` in `modules/index.ts` |
| T7 | backend | `server/src/modules/ci-runs/**`, `server/src/db/seed.ts`, `server/src/db/seed-ci.ts`, `server/test/ci-runs-*.test.ts` | T1, T3, T4, T5 | AC-69, AC-70, AC-72, AC-73, AC-74, AC-75, AC-76, AC-77, AC-78, AC-79, AC-80 (data), AC-81 (data), AC-82 (null kept), decisions 2, 3, 7, 12 (state), A3 | onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert | §2.5. Unit tests (MockGitHubClient + in-memory store fake + fixed clock): each reject reason incl. a run of another agent's workflow file in the same repo → `workflow_mismatch`; two installations in one repo → runs listed per workflow file, both checked in one pass, one 60 s interval per repo; credential in artifact → reject, no agent run, reason has no value; dedupe (second sync inserts nothing); attempts 1..n each stored; 60 s interval skip vs `force`; rate limit → no further mock calls until reset, status `rate_limited` with `next_check_at`; unreachable → `github_unavailable`; ConfigError → `no_token`, zero GitHub calls; 403 → `no_access` for that repo only; pending→active on merge, →`pr_closed` on close; runs before `activated_at` ignored; zip > 5 MB rejected before download; trace passes `RunTrace.parse`; cost null stays null; no LLM dep. Seed idempotent (documented in `seed.ts` header). Server typecheck + unit lane. Do NOT edit `modules/index.ts` (T11 registers) |
| T8 | backend (agent-runner) | `agent-runner/**` | T1, T3 | AC-13 (runner), AC-40 (runner), AC-54, AC-55, AC-56, AC-57, AC-58, AC-59, AC-60, AC-61, AC-62, AC-63, AC-64, AC-65, AC-66, AC-67, AC-68, AC-96, AC-98, AC-27 (runner logs), decision 10, decision 13, A4 | onion-architecture, typescript-expert, zod, security | §2.6. Unit tests with injected fakes (no network): every row of the outcome table incl. exit codes; manifest read from cwd only at `ciManifestPath(DEVDIGEST_AGENT)` (with two agents' manifests present, only its own is read); slug with `../` rejected; v1 manifest fixture still parses (shared-runner compatibility, A2); description capped at 4000 and title/body only inside the fenced block (assert via fake provider's received messages); memory fenced; event REQUEST_CHANGES vs COMMENT by threshold for each fail-on value (never → no fail); PR comment path; `none` → no GitHub write; post 422 → body-only retry; post failure keeps exit; artifact validates and has `cost_usd: null` when provider returns no cost; secret in finding text → no post, no artifact file, exit 1, log shows path not value; env values never appear in logs (capture). `npm ci && npm run typecheck && npm test && npm run check:boundaries && npm run build && git diff --exit-code -- dist/`; `node dist/index.cjs` in an empty temp dir prints the "not installed" message and exits 0 |
| T9 | ui | `client/src/lib/api.ts`, `client/src/lib/hooks/ci.ts`, `client/src/lib/hooks/ci.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/ci.ts`, `client/src/lib/ci.test.ts`, `client/src/lib/providers.tsx`, `client/src/components/ci-auto-sync/**`, `client/src/components/ci-runs-table/**`, `client/src/app/ci-runs/**`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/nav-skills.test.ts`, `client/messages/en/ci.json`, `client/messages/en/shell.json` | T2 | AC-69 (client poll), AC-70, AC-75, AC-76 (display), AC-77, AC-78, AC-80, AC-81, AC-82, AC-83, AC-84, AC-95, AC-91, AC-92, AC-93, AC-94 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | §2.7. RTL (`fireEvent`, messages `{ci, shell, runs}` as needed): table columns, studio vs GitHub PR link, `unknown` cost (never `$0.00`), status text present, notices with reason text, empty states (AC-84 vs AC-95), check banners incl. "rate limited, next check at", loading `role="status"`, error + Retry refetches; hooks: keys, `CiAutoSync` calls `POST /ci/sync` on mount and again after 60 s (fake timers), invalidates on `ingested > 0`; `apiFetchBlob` returns a Blob; nav test: GLOBAL group with `ci-runs`, unique gKeys, SHORTCUTS row. Full `ci.json` key set for T10 added now (conventions precedent). `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `./node_modules/.bin/next build` (runtime import of `@devdigest/shared` constants, `client/INSIGHTS.md:21`); lockfile diff empty |
| T10 | ui | `client/src/app/agents/[id]/_components/AgentEditor/constants.ts`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.test.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/_components/CiTab/**`, `client/src/app/agents/[id]/_components/AgentEditor/_components/ConfigTab/**`, `client/messages/en/ci.json`, `client/messages/en/agents.json` | T9, T6 (contract behaviour) | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-9, AC-10, AC-11 (display), AC-15, AC-16, AC-17 (display), AC-18, AC-19, AC-20, AC-21 (display), AC-23 (rescan on edit), AC-24 (display), AC-25, AC-28, AC-29, AC-30, AC-31, AC-32, AC-33, AC-34, AC-42, AC-46 (UI), AC-48 (UI), AC-50 (UI), AC-51 (UI), AC-52 (UI), AC-53 (UI), AC-71 (indicator), AC-85, AC-86, AC-87, AC-88, AC-89, AC-90, AC-91, AC-92, AC-93, AC-94, AC-97, decisions 5, 9 (UI block), 11 (warning), 12 (UI), A1, A2 (UI) | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | §2.7. RTL with mocked fetch + QueryClient (AgentEditor test needs `ci` messages, `client/INSIGHTS.md:80`): tab after Evals; header/badge plural; rows; empty state; Fail CI on change PATCHes the agent and ConfigTab shows the new value; Update disabled + hint; Add to CI opens modal with title/subtitle and step 1; disabled cards not selectable (click + keyboard); Continue disabled until repo; preview file list shows `.github/workflows/devdigest-review-<slug>.yml` + editable badge only on it; memory edit/remove + public warning + omitted count + shared-memory warning listing other agents in the repo (A2); repo where this agent is installed → "updates" hint; `ci_slug_taken` 409 → conflict message naming the other agent; non-OpenRouter agent → provider error, Continue/Install disabled (A1); secret finding shows file/line/kind, Install disabled, where-to-fix text for manifest/skill; YAML error line disables Continue/Install; policy violation blocks Install; triggers: none → Continue disabled + message; secrets status "unknown" and never "ready"; edit then change option → confirm, cancel keeps edits; edits kept across steps; install options; no token / >20 files disable PR option, zip still enabled; 409 existing PR → "Open it" link + "Create a new PR"; permission error names permission, keeps state, offers zip; PR-open failure shows branch; zip triggers download (`URL.createObjectURL` stub); close with edits asks to confirm; `aria-current="step"`; focus returns to trigger. Same client commands + `next build` + lockfile diff empty |
| T11 | backend | `server/src/modules/index.ts`, `.github/workflows/agent-runner.yml`, `.github/workflows/server-unit.yml`, `.github/workflows/server-integration.yml`, `AGENTS.md`, `server/README.md`, `server/test/ci-runner-bundle.test.ts` | T6, T7, T8 | AC-38 (bundle in repo), AC-69 (route live), decision 13 (bundle freshness CI), decision 8 | onion-architecture, security, fastify-best-practices | Register `ciRuns` plugin. New `agent-runner.yml` copied from `reviewer-core.yml` (actions pinned the same way as the repo's other workflows): paths `agent-runner/**`, `reviewer-core/**`, `server/src/vendor/shared/**`, itself; steps `npm ci` in reviewer-core and agent-runner, typecheck, test, check:boundaries, check:bundle. `server-unit.yml` (+ `server-integration.yml` if it filters paths) add `agent-runner/dist/**` and `client/src/vendor/shared/contracts/ci.ts`. Root `AGENTS.md`: layout row for `agent-runner/` (npm) + gotcha "a change in reviewer-core or server/src/vendor/shared needs `cd agent-runner && npm run build` and the rebuilt `dist/` committed". `server/README.md` route list. Unit test: real `FsRunnerBundleSource` reads `../agent-runner/dist/index.cjs`, it is non-empty and `scanSecrets(prefix_only)` finds nothing. Server typecheck + unit lane |
| T12 | test-writer | `server/test/ci-export.it.test.ts`, `server/test/ci-runs.it.test.ts`, `server/test/ci-schema.it.test.ts` | T11 | AC-8, AC-11, AC-26, AC-43, AC-46, AC-48, AC-49, AC-51, AC-52, AC-72, AC-73, AC-74, AC-75, AC-76, AC-78, AC-79, AC-81, A1, A2 | (test-writer) | `buildApp({ overrides: { github: MockGitHubClient, runnerBundle: fake } })` + `app.inject`: target `circle` → 400 and no row; non-OpenRouter agent → 422 `ci_provider_unsupported`, no row, no GitHub call (A1); two agents installed in the same repo → two rows, two workflow paths in the committed files, shared runner/memory paths; same agent installed twice → one row updated; a different agent with a colliding slug → 409 `ci_slug_taken`; DB rejects a duplicate `(workspace, repo, agent_slug)`; sync with runs of both workflows → each run linked to its own installation, a cross-workflow artifact → `workflow_mismatch`; foreign-workspace agent/repo → 404; install with secret in memory → 422 with file+line, nothing committed (mock calls empty); PR install records installation (pending, github id, versions); PR open failure → no row; zip → `application/zip`, unzip paths equal preview paths, row active; no token (`MockSecretsProvider({})`) → preview `open_pr_blocked: no_token`, zip OK; sync with mock runs: accepted → `agent_runs.source='ci'`, `pr_id` null, `run_traces.trace.ci` fields, `ci_runs` linked; second sync → same counts; rejected reasons rows; `GET /ci/runs` `studio_pr_id` set for seeded PR #482 and null otherwise; LLM override spy never called; DB unique violation on duplicate `(repo_id, run id, attempt)`. `cd server && pnpm exec vitest run .it.test` |
| T13 | test-writer | `e2e/specs/14-ci-export.flow.json`, `e2e/README.md` | T10, T11 | AC-1, AC-4, AC-6, AC-10, AC-11, AC-80, AC-82, AC-83 | (test-writer; `e2e/AGENTS.md` conventions) | Flow: open `/` → `find role link click --name "CI Runs"` → `wait --url /ci-runs` → `wait --text "acme/payments-api"`, `"#482"`, `"unknown"`, `"credential"` → open agents list → Security Reviewer → `find role button click --name CI --exact` → `wait --text "Active in 1 repo"` → click "Add to CI" → `wait --text "Export to CI"` → select repo → Continue → `wait --text ".github/workflows/devdigest-review-security-reviewer.yml"` (repo `acme/payments-api` already has this agent → update hint is fine) → Cancel. No Install click, no LLM. Validate JSON with python before the run; `../scripts/e2e.sh` (port overrides if 5433 busy) passes all 14 flows; `git status` / revert `client/pnpm-lock.yaml`. README coverage row |

### 4. Waves
- **Wave 1:** T1 ‖ T2 ‖ T3 ‖ T4 ‖ T5. These are contracts (both copies), the reviewer-core pure modules (+ the server diff-parser re-export), the schema + migration, and the GitHub port + adapter + mocks. Globs are disjoint (T1 `contracts/**` + `index.ts`, T5 `adapters.ts`; T3 owns `server/src/adapters/git/diff-parser.ts` only). After the wave the main session runs `diff server/src/vendor/shared/contracts/ci.ts client/src/vendor/shared/contracts/ci.ts` (must be empty) and the full server typecheck + unit lane.
- **Wave 2:** T6 ‖ T7 ‖ T8 ‖ T9. They are disjoint: T6 owns `modules/index.ts`, `platform/*`, `container.ts`; T7 owns `ci-runs/**` + seed; T8 `agent-runner/**`; T9 client foundation.
- **Wave 3:** T10 ‖ T11. T10 is client-only. T11 covers registration, workflows, root docs and the bundle test.
- **Wave 4:** T12 ‖ T13 (test-writer, `--with-tests`).
- **Wave 5 (main session, not a task):** see the steps in §5.

### 5. Risks / rollback
- **Bundle drift:** any change in `reviewer-core/src` or `server/src/vendor/shared` after T8 makes `dist/index.cjs` stale. T11 adds `check:bundle` in CI. The main session rebuilds and commits `dist/` as the last code step before the PR.
- **Two zod copies in the bundle** (server's zod via vendor/shared): the esbuild resolve plugin plus the metafile check in T8 fail the build instead of shipping a mixed bundle.
- **Action SHAs:** the digest values came from a summarizer. T6 must verify the peeled commit SHAs with `git ls-remote` and fall back to the latest real release tag.
- **Parallel typecheck in one tree:** wave-1 tasks may see each other's half-done files. Each task runs its own checks; the wave-level check by the main session is the gate.
- **Migration prompts:** use two-step generation with `--name` (`server/INSIGHTS.md:27`).
- **`test/` is not type-checked** (`server/INSIGHTS.md:100`): T5's MockGitHubClient changes can break test fakes only at runtime. Run the unit lane plus T12's IT tests.
- **GitHub API details** (artifact list per run vs per attempt, the 302 redirect on zip download, the run-attempt endpoint): T5 verifies them against the installed `@octokit/rest` types and docs. Unknown points degrade to `missing`/`github_unavailable` rather than crashing the sync.
- **Install-PR noise** (A3) is an assumption that needs a spec amendment.
- **Several agents per repo (A2):**
  - **Shared files:** two pending install PRs from different agents in one repo both touch the shared `.devdigest/runner/index.cjs` and `.devdigest/memory.jsonl`. If the contents differ, the second PR can conflict after the first is merged. The user resolves it on GitHub, or uses "Update CI config" to regenerate. Documented in the PR body.
  - **Runner compatibility:** an older runner on the default branch serves agents installed earlier. A newer install always ships the current runner, so the runner must stay backward-compatible with every manifest `schema_version` (T8 test).
  - **Shared memory:** a memory edit in one agent's wizard changes the shared memory for all agents in that repo (Preview warning).
  - **Workflow name:** the agent name in the workflow `name:` is user text and is YAML-escaped by the serializer (T6 test).
- **Auto-sync on every studio page** costs one cheap `POST /ci/sync` per 60 s per open tab. The server returns early with no installations or when inside the interval.
- **Seed:** CI rows have `pr_id` null and no `run_skills`, so flows 02/04/08 are unaffected. Flow 13 still has to pass (T13 runs all 14 flows).
- **Rollback:** additive except migration 0017 (tables were unused). Server: unregister both plugins. Client: remove the tab, the nav item and `CiAutoSync`. reviewer-core: the memory fencing affects only callers that pass memory (none in the studio). The `agent-runner/` package can be deleted.

Wave 5 steps (main session):
1. `diff` both `ci.ts` copies and the `RunTrace` block in both `trace.ts`.
2. Run all lanes: server typecheck + unit + IT; reviewer-core; agent-runner (`check:bundle`); client tsc + vitest + `next build`; `./scripts/e2e.sh`. Lockfile diffs must be empty.
3. `plan-verifier` → fixes → `architecture-reviewer` (≤3 iterations) → `/pr-self-review`.
4. **Spec sync via `spec-creator`:**
   - AC-68 per decision 10.
   - **AC-11, AC-18 (workflow file text) and AC-72 ("installed workflow file")**: replace the fixed `.github/workflows/devdigest-review.yml` with the per-agent `.github/workflows/devdigest-review-<slug>.yml`, plus any other AC naming that path.
   - Add the A2 behaviour: several agents per repo; the runner and `memory.jsonl` are shared; a second install of the same agent updates the existing installation; a slug collision with another agent → refusal naming that agent; the workflow name includes the agent name.
   - **A1 becomes an AC:** export only for OpenRouter agents; otherwise a Preview error and a validation refusal.
   - New ACs for decision 9 (blocking workflow policy), decision 12 (pending/`pr_closed` state, Remove), A3 (pending installs not polled for runs; runs from activation) and A4 (diff fetch failure).
   - Runner path `.cjs`.
   - Resolve the spec's Open questions with the decisions, then set Status `implemented`.
5. Add an index line to `e2e/docs/specs/README.md` for flow 14 → SPEC-04.
6. `/engineering-insights` for server, client, reviewer-core, e2e and agent-runner.
7. Conventional Commits per wave. Push to `origin`, then `gh pr create --repo MaxDMT16/dev-digest`.

Manual check (user, not a task): export to a real test repo by PR, merge it, open a PR, see the review and the run in `/ci-runs`. This confirms the token permissions assumption (AC-97).

### 6. Test plan
- **Unit:** reviewer-core (scanner, diff parser, counts, prompt fencing/baseline); server `ci-contracts`, `github-ci-port`, `ci-export-*` (generate, workflow, policy, service), `ci-runs-*` (validate, mapping, service, backoff), `ci-runner-bundle`; agent-runner (outcome table, posting, artifact, logs); client RTL (CiRunsTable, CiRunsView, hooks, nav, CiTab, wizard steps, ConfigTab).
- **Integration (test-writer):** `ci-export.it`, `ci-runs.it`, `ci-schema.it`.
- **e2e (test-writer):** flow 14.
- **Deliberately not covered:** real GitHub Actions execution and real GitHub API (mock only; manual check). Byte-identical model output (spec says configuration reproducibility only). jsdom cannot prove Enter/Space activation (`client/INSIGHTS.md:17`): keyboard ACs assert native buttons/radios, focusability and ARIA. The real OpenRouter call in the runner is faked.

AC coverage:

| AC | task(s) | test (level, file, what it asserts) |
|---|---|---|
| AC-1 | T10 | unit RTL `AgentEditor.test.tsx`: CI tab follows Evals; e2e flow 14 opens it |
| AC-2 | T10 | RTL `CiTab.test.tsx`: header, "Active in N repos", both buttons |
| AC-3 | T6, T10 | `ci-export-service.test.ts` latest_run/outdated; `CiTab.test.tsx` row fields + "no runs yet" + dashed row |
| AC-4 | T10 | `ExportCiWizard.test.tsx`: title, subtitle with agent name, 4 steps, starts at Target; e2e 14 |
| AC-5 | T10, T7 | `CiTab.test.tsx`: history newest first without agent column |
| AC-6 | T10 | `TargetStep.test.tsx`: 4 cards, GitHub Actions selected + labels |
| AC-7 | T10 | `TargetStep.test.tsx`: disabled + "soon", click/keyDown don't select |
| AC-8 | T1, T6 | `ci-contracts.test.ts` rejects `circle`; IT `ci-export.it.test.ts` 400 + no row (test-writer) |
| AC-9 | T10, T6 | `TargetStep.test.tsx` Continue disabled until repo; `ci-export-service.test.ts` foreign repo 404 |
| AC-10 | T10, T6 | `PreviewStep.test.tsx` list + content; e2e 14 |
| AC-11 (amended by A2) | T1, T6, T10, T12, T13 | `ci-export-generate.test.ts`: exact paths incl. no-skill case, per-agent `devdigest-review-<slug>.yml`, shared runner/memory paths; `ci-contracts.test.ts` `ciWorkflowPath`; IT two agents in one repo; e2e 14 sees the per-agent workflow name |
| AC-12 | T6, T1 | `ci-export-generate.test.ts` manifest fields/order/versions |
| AC-13 | T6, T8, T1 | `ci-export-service.test.ts` parse before preview; agent-runner `inputs.test.ts` same schema |
| AC-14 | T6 | `ci-export-generate.test.ts`: repo scope only, 3 keys per line |
| AC-15 | T10 | `PreviewStep.test.tsx`: edit/remove entry, sent in install body |
| AC-16 | T10 | `PreviewStep.test.tsx`: warning when memory selected and non-empty |
| AC-17 | T6, T10 | `ci-export-generate.test.ts` cap (count and bytes, confidence order); `PreviewStep.test.tsx` omitted count |
| AC-18 (path text amended by A2) | T10, T6 | `PreviewStep.test.tsx` badge only on the per-agent workflow, others read-only |
| AC-19 | T10 | `ExportCiWizard.test.tsx` edits survive step changes |
| AC-20 | T10 | `ConfigureStep.test.tsx` confirm dialog; cancel keeps edits |
| AC-21 | T6, T10 | `ci-export-workflow.test.ts` yaml_error line; `PreviewStep.test.tsx` shows line, disables Continue/Install |
| AC-22 | T6 | `ci-export-generate.test.ts`: fake key/token absent from all files |
| AC-23 | T3, T6, T10 | `secrets-scan.test.ts` rules; `ci-export-service.test.ts` scan per file; `PreviewStep.test.tsx` re-preview after edit (debounced) |
| AC-24 | T3, T6, T10 | scanner returns no value; `PreviewStep.test.tsx` file/line/kind, Install disabled |
| AC-25 | T10, T6 | `PreviewStep.test.tsx` where-to-fix text; hook refetch on focus in `ci.test.tsx` |
| AC-26 | T6, T12 | `ci-export-service.test.ts` 422 regardless of client; IT install with secret → 422, no GitHub calls |
| AC-27 | T3, T6, T7, T8 | log-capture assertions in `ci-export-service.test.ts`, `ci-runs-service.test.ts`, agent-runner `main.test.ts` |
| AC-28 | T10 | `ConfigureStep.test.tsx` defaults |
| AC-29 | T10 | `ConfigureStep.test.tsx` none checked → disabled + message |
| AC-30 | T10 | `ConfigureStep.test.tsx` secrets list + note |
| AC-31 | T10 | `ConfigureStep.test.tsx` "unknown", `queryByText("ready")` null |
| AC-32 | T10 | `ConfigureStep.test.tsx` three radios, default |
| AC-33 | T10 | `ConfigureStep.test.tsx` info box text |
| AC-34 | T10, T6 | `ConfigureStep.test.tsx` re-preview with new options; `ci-export-workflow.test.ts` types/post_as rendered |
| AC-35 | T6 | `ci-export-workflow.test.ts` only pull_request + types; policy flags `pull_request_target` |
| AC-36 | T6 | `ci-export-workflow.test.ts` permissions exactly two |
| AC-37 | T6 | `ci-export-workflow.test.ts` key only via secrets in runner step env |
| AC-38 | T6, T11 | `ci-export-workflow.test.ts` only two first-party actions, 40-hex SHAs; `ci-runner-bundle.test.ts` committed runner path |
| AC-39 | T6 | `ci-export-workflow.test.ts` no `${{` in run; policy flags it |
| AC-40 | T6, T8 | `ci-export-workflow.test.ts` checkout ref = base sha; agent-runner `inputs.test.ts` reads cwd only |
| AC-41 | T6 | `ci-export-workflow.test.ts` `persist-credentials: false` |
| AC-42 | T10 | `InstallStep.test.tsx` options, repo, title, file count, docs link, Back, Install |
| AC-43 | T6, T5, T12 | `ci-export-service.test.ts` one commit on new branch, PR to default branch; IT install |
| AC-44 | T5, T6 | `github-ci-port.test.ts` no updateRef/force; service never targets default branch |
| AC-45 | T6 | `ci-export-service.test.ts` `devdigest/ci-2`, `-3` |
| AC-46 | T6, T10, T12 | service 409 unless confirmed; `InstallStep.test.tsx` open-it link; IT |
| AC-47 | T6 | `ci-export-generate.test.ts` PR body |
| AC-48 | T6, T10, T12 | zip paths equal; `InstallStep.test.tsx` download; IT zip without token |
| AC-49 | T6, T4, T12 | service upsert fields; IT row content |
| AC-50 | T5, T6, T10 | mock permission error → 403 step; `InstallStep.test.tsx` names permission, state kept, zip offered |
| AC-51 | T6, T10, T12 | service 502 with branch, no row; `InstallStep.test.tsx` branch shown; IT |
| AC-52 | T6, T10, T12 | preview `no_token`; `InstallStep.test.tsx` PR option disabled + hint; IT |
| AC-53 | T6, T10 | service 422 / preview flag; `InstallStep.test.tsx` |
| AC-54 | T8 | agent-runner `inputs.test.ts` validate before any provider call |
| AC-55 | T8 | `main.test.ts` missing manifest: no call, no post, exit 0 |
| AC-56 | T8 | `main.test.ts` invalid manifest / missing skill: failed artifact, exit 1 |
| AC-57 | T8 | `main.test.ts` empty key: skipped artifact, exit 0 |
| AC-58 | T8, T3 | `review.test.ts` fenced title/body (4000 cap), memory fenced; `prompt.test.ts` |
| AC-59 | T8 | `review.test.ts` PR text never in system prompt/commands; injected instruction text ignored by orchestration |
| AC-60 | T8 | `main.test.ts` ungrounded finding dropped (engine grounding) |
| AC-61 | T8 | `exit.test.ts` table for never/critical/warning/any |
| AC-62 | T8 | `post.test.ts` REQUEST_CHANGES vs COMMENT |
| AC-63 | T8 | `post.test.ts` PR comment path |
| AC-64 | T8 | `post.test.ts` none → zero GitHub writes |
| AC-65 | T8 | `main.test.ts` post failure: artifact written, exit unchanged |
| AC-66 | T8, T1 | `result.test.ts` all fields, cost null when unknown |
| AC-67 | T8 | `main.test.ts` secret in result: no file, path logged without value, exit 1 |
| AC-68 | T8 | `main.test.ts` provider throws: failed artifact; exit 1 (0 for `never`, decision 10) |
| AC-69 | T7, T9 | `ci-runs-service.test.ts` 60 s interval; `ci.test.tsx` auto-sync timer |
| AC-70 | T7, T9, T10 | service `force`; Refresh buttons call sync in `CiRunsView.test.tsx`, `CiTab.test.tsx` |
| AC-71 | T6, T10 | `ci-export-service.test.ts` outdated on config change, not on memory; `CiTab.test.tsx` indicator text |
| AC-72 (workflow file amended by A2) | T7, T12 | `ci-runs-validate.test.ts` every check, incl. another agent's workflow in the same repo → `workflow_mismatch`; IT runs of two per-agent workflows each linked to their own installation |
| AC-73 | T7, T1, T12 | `ci-runs-service.test.ts` trace fields; IT `run_traces.trace.ci` |
| AC-74 | T4, T7, T12 | service dedupe; IT `ci-schema.it.test.ts` unique violation |
| AC-75 | T7, T9, T12 | validate reasons; `CiRunsView.test.tsx` notice; IT rejected rows |
| AC-76 | T7, T9, T12 | credential reject, no agent run; notice shows reason only |
| AC-77 | T7, T9 | service backoff, no calls until reset; `CiRunsView.test.tsx` banner texts + last success |
| AC-78 | T7, T9, T10, T12 | service `no_token`/`no_access`; banners/row reasons; IT no token |
| AC-79 | T6, T7, T12 | services have no LLM dep; IT LLM spy not called |
| AC-80 | T9, T7 | `CiRunsTable.test.tsx` columns, newest first; e2e 14 |
| AC-81 | T9, T7, T12 | `CiRunsTable.test.tsx` link targets; IT `studio_pr_id` |
| AC-82 | T9 | `CiRunsTable.test.tsx` "unknown", never "$0.00"; e2e 14 |
| AC-83 | T9 | `nav-skills.test.ts` GLOBAL group, gKey, SHORTCUTS; e2e 14 clicks it |
| AC-84 | T9 | `CiRunsView.test.tsx` no installations empty state |
| AC-95 | T9 | `CiRunsView.test.tsx` "No CI runs yet" |
| AC-85 | T10 | `CiTab.test.tsx` empty state with Add to CI |
| AC-86 | T10 | `CiTab.test.tsx` + `ConfigTab.test.tsx` shared value updates both |
| AC-87 | T10, T6 | `CiTab.test.tsx` opens at Preview with installation options, picker for several; service update rewrites row |
| AC-88 | T10 | `CiTab.test.tsx` disabled + hint |
| AC-89 | T10 | `ExportCiWizard.test.tsx` confirm on dirty close, nothing created |
| AC-90 | T10 | `ExportCiWizard.test.tsx` focus trap/return, `aria-current`, native buttons/radios |
| AC-91 | T9, T10 | loading `role="status"` in views/steps; Install disabled while pending |
| AC-92 | T9, T10 | error + Retry refetch in `CiRunsView.test.tsx`, `PreviewStep.test.tsx` |
| AC-93 | T9, T10 | status/outdated/secret/disabled labels present as text |
| AC-94 | T9, T10 | tests render with `ci` messages only; no hard-coded literals (review) |
| AC-96 | T8 | `main.test.ts` credential-quoting finding → no post, run fails; CI rule appended to system prompt |
| AC-97 | T10 | `InstallStep.test.tsx` permissions hint text |
| AC-98 | T8 | `result.test.ts` invalid artifact never written |
| A1 (new AC at spec sync) | T6, T10, T12 | `ci-export-service.test.ts` preview `provider_supported: false`, install/zip 422; `TargetStep`/`PreviewStep` test error + disabled; IT no row, no GitHub call |
| A2 (per-agent workflow; new ACs at spec sync) | T4, T6, T7, T8, T10, T12 | unique keys (IT `ci-schema.it.test.ts`); `ci-export-service.test.ts` update path, `ci_slug_taken`, YAML-escaped name; `ci-runs-service.test.ts` per-workflow listing, one interval per repo; agent-runner `inputs.test.ts` reads only its own manifest, v1 fixture; `PreviewStep.test.tsx` shared-memory warning |

### 7. Open questions
1. Closed: **A1** was confirmed by the user (OpenRouter-only export). **A2** was changed by the user to per-agent workflow files, with the runner and memory shared. Both go into the wave-5 spec sync.
2. **A3/A4** (pending installs are not polled for runs; a diff fetch failure follows decision 10). Confirm with the spec sync.
3. `implementer-backend`'s scope lists `server/`, `reviewer-core/` and `mcp/`, but not `agent-runner/`. The executing session passes T8's globs explicitly. Consider adding `agent-runner/` to that agent's definition (not a plan task).
4. Real action SHAs and tags must be verified in T6 (spec Open question).
5. The nav icon name for CI Runs must already exist in `client/src/vendor/ui/icons.tsx` (T9 picks one; no icon additions).
6. Whether `getPullRequest` and the existing PR-open method expose `state`/`merged`/`number` is verified in T5. If they do not, they are extended additively.

### 8. Execution manifest

#### T1: Shared CI contracts, server copy   (wave 1, owner: implementer-backend)
- owned globs: `server/src/vendor/shared/contracts/ci.ts`, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/index.ts`, `server/test/ci-contracts.test.ts`
- covers: AC-8, AC-11 (paths), AC-12, AC-13, AC-14, AC-66, AC-73, AC-98 (schema level)
- skills_applied: zod, typescript-expert, onion-architecture
- acceptance checks:
  - Write `ci.ts` exactly per plan §2.1: constants (`CI_SLUG_RE`, `ciWorkflowPath(slug)` → `.github/workflows/devdigest-review-<slug>.yml`, `ciManifestPath(slug)`, shared `CI_RUNNER_PATH` and `CI_MEMORY_PATH`), enums and schemas. No `.default()`. `.strict()` on manifest, memory entry and artifact. `CiPreview` carries `existing_installation_id` and `other_agents_in_repo`; `CiInstallation` carries `workflow_path` (A2). Its text must be identical to T2's client copy.
  - Add `ci: CiTraceInfo.nullish()` to `RunTrace`.
  - Delete the CI section (lines 53-163) of `eval-ci.ts` and unused imports.
  - Add `export * from './contracts/ci.js';` to `index.ts`.
  - Test: valid manifest/artifact parse; reject target `circle`, unknown keys, `cost_usd: -1`, short sha, slug `../x`; `ciWorkflowPath('security-reviewer')` returns the per-agent path. Parity: the server `ci.ts` file bytes equal the client copy (skip with a clear message if the client file is missing).
  - Run `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/ci-contracts.test.ts`
- insights refs: `server/INSIGHTS.md:12` (no `.default()`), `server/INSIGHTS.md:55`, `server/INSIGHTS.md:135` (eval-ci copies differ, barrel order differs: never diff barrels)
- depends on: none
- context: old CI shapes at `server/src/vendor/shared/contracts/eval-ci.ts:57-163` have no importers (grep; only a comment in `reviewer-core/src/review/run.ts:26`). `RunTrace` is at `contracts/trace.ts:76-93`. `Provider`, `CiFailOn` and `MemoryKind` are in `contracts/knowledge.ts`; `Severity`, `FindingCategory` and `Verdict` (`request_changes|approve|comment`) are in `contracts/findings.ts`.

#### T2: Shared CI contracts, client copy   (wave 1, owner: implementer-ui)
- owned globs: `client/src/vendor/shared/contracts/ci.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/index.ts`
- covers: AC-8, AC-94 (types)
- skills_applied: zod, frontend-architecture
- acceptance checks:
  - `ci.ts` is the same text as plan §2.1 / T1. `RunTrace.ci` is added with the same line. The CI section of the client `eval-ci.ts` is removed. The barrel line is added.
  - Run `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`.
  - `git diff --stat -- pnpm-lock.yaml` must be empty.
- test files: none new (parity is asserted by T1)
- insights refs: `client/INSIGHTS.md:5-11` (lockfile), `client/INSIGHTS.md:61` (fresh worktree install), `client/INSIGHTS.md:117`
- depends on: none
- context: the client copy of `eval-ci.ts` lacks `AgentManifest` and `post_as` today. The client `knowledge.ts` has `Provider`, `CiFailOn` and `MemoryKind`; `findings.ts` has `Severity`, `FindingCategory` and `Verdict`.

#### T3: reviewer-core pure modules + memory fencing   (wave 1, owner: implementer-backend)
- owned globs: `reviewer-core/src/secrets/**`, `reviewer-core/src/diff/**`, `reviewer-core/src/output/severity-counts.ts`, `reviewer-core/src/prompt.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/secrets-scan.test.ts`, `reviewer-core/test/parse-unified-diff.test.ts`, `reviewer-core/test/severity-counts.test.ts`, `reviewer-core/test/prompt.test.ts`, `reviewer-core/README.md`, `server/src/adapters/git/diff-parser.ts`
- covers: AC-23, AC-24, AC-27, AC-58, AC-59, AC-61 (engine parts)
- skills_applied: onion-architecture, typescript-expert, security, zod
- acceptance checks:
  - Scanner per plan §2.3: six kinds, `full` / `prefix_only` modes, `scanJsonSecrets` returns field paths, and results never contain the matched value (assert on `JSON.stringify`).
  - Move `parseUnifiedDiff` and make the server file a re-export.
  - `countBySeverity`.
  - Memory is fenced with `wrapUntrusted('memory', …)`. The prompt is byte-identical when memory is empty or absent. `wrapUntrusted` neutralises case and whitespace variants of `</untrusted>`.
  - No new I/O imports.
  - Run `cd reviewer-core && npm run typecheck && npm test && cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: the four `reviewer-core/test/*` files above
- insights refs: `reviewer-core/INSIGHTS.md:4` (byte-identical prompt baseline), `reviewer-core/INSIGHTS.md:6`, `reviewer-core/INSIGHTS.md:10`, `reviewer-core/INSIGHTS.md:14`, `server/INSIGHTS.md:101`
- depends on: none
- context:
  - Memory is rendered unfenced at `reviewer-core/src/prompt.ts:161-163,188`. The PR description is capped at 4000 and fenced at `prompt.ts:46,175-183`.
  - The server never passes memory (`server/src/modules/reviews/run-executor.ts:590`).
  - `parseUnifiedDiff` source is `server/src/adapters/git/diff-parser.ts:14-79`; it is pure and has only a type import.
  - `SecretMatchKind` values must equal the contract's `SecretKind`: `api_key_prefix`, `github_token`, `aws_access_key`, `private_key`, `slack_token`, `high_entropy_assignment`. Declare them locally, because T1 lands in parallel.

#### T4: CI tables + migration 0017   (wave 1, owner: implementer-backend)
- owned globs: `server/src/db/schema/ci.ts`, `server/src/db/schema.ts`, `server/src/db/rows.ts`, `server/src/db/migrations/**`
- covers: AC-49, AC-73, AC-74, AC-75 (storage)
- skills_applied: drizzle-orm-patterns, postgresql-table-design
- acceptance checks:
  - Columns, FKs, enums and indexes exactly per plan §2.2, including unique `(workspace_id, repo_id, agent_id)`, `(workspace_id, repo_id, agent_slug)` (A2: several agents per repo, no slug collision) and `(repo_id, github_run_id, run_attempt)`. Name the constraints explicitly so T6 can tell them apart by `constraint_name`. Use `bigint` (mode number) for GitHub ids.
  - Migration via `pnpm db:generate --name ci_export`. If drizzle-kit prompts, use two steps (`ci_drop_scaffold`, then `ci_export`). Never hand-edit.
  - `pnpm typecheck`.
- test files: none (IT by T12 `server/test/ci-schema.it.test.ts`)
- insights refs: `server/INSIGHTS.md:16`, `server/INSIGHTS.md:27`, `server/INSIGHTS.md:90`
- depends on: none
- context: the current scaffolding is at `server/src/db/schema/ci.ts:4-26` (empty tables). `agent_runs` needs no change: `pr_id` is nullable and `source` has `'ci'` (`schema/runs.ts:15,27`).

#### T5: GitHub port for CI + Octokit + mocks   (wave 1, owner: implementer-backend)
- owned globs: `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/**`, `server/src/adapters/mocks.ts`, `server/src/platform/errors.ts`, `server/test/github-ci-port.test.ts`
- covers: AC-43, AC-44, AC-45, AC-50, AC-72, AC-77, AC-78 (port level)
- skills_applied: onion-architecture, typescript-expert, security, fastify-best-practices
- acceptance checks:
  - Port methods and `WorkflowRunInfo` per plan §2.1, in domain types (server copy only).
  - The Octokit implementation uses `withRetry`/`withTimeout` with error mapping outside them: `RateLimitError` with `details.reset_at`, new `GitHubAccessError` (`github_no_access`, 403), and `GitHubPermissionError` (`github_permission_denied`, 403, details `{step, missing_permission}`).
  - `createBranchWithFiles` uses `createRef` only and throws `BranchExistsError` on 422 "Reference already exists".
  - `downloadArtifactZip` aborts above `maxBytes`.
  - `MockGitHubClient` gets configurable fakes and per-method error injection, and records calls.
  - Leave `commitFiles` unchanged.
  - Verify whether `getPullRequest` and the PR-open method return `state`/`merged`/`merged_at`/`number`; extend the mapping additively if not.
  - Run `pnpm typecheck` and the unit lane.
- test files: `server/test/github-ci-port.test.ts`
- insights refs: `server/INSIGHTS.md:66` (error mapping outside retry; `instanceof` only), `server/INSIGHTS.md:23` (test fakes not type-checked), `server/INSIGHTS.md:100`
- depends on: none
- context:
  - The port is at `server/src/vendor/shared/adapters.ts:151-184`.
  - `commitFiles` is at `adapters/github/octokit.ts:331-397`; it uses `force: true` at `:382` and must not be reused for install.
  - The mock is at `adapters/mocks.ts:136-259`.
  - `AppError(code, message, status, details)` is at `platform/errors.ts:7-12`.
  - Endpoints (verify against `@octokit/rest` types):
    - `GET /repos/{o}/{r}`
    - `GET /repos/{o}/{r}/git/ref/heads/{b}`
    - `POST /git/refs`
    - `GET actions/workflows/{file}/runs?event=pull_request&status=completed&created=>=…`
    - `GET actions/runs/{id}/attempts/{n}`
    - `GET actions/runs/{id}/artifacts`
    - `GET actions/artifacts/{id}/zip` (302 to a short-lived URL)
    - `GET actions/runs/{id}/attempts/{n}/jobs`

#### T6: `modules/ci-export`: generate, preview, install, zip, installations   (wave 2, owner: implementer-backend)
- owned globs: `server/src/modules/ci-export/**`, `server/src/modules/index.ts`, `server/src/adapters/runner-bundle/**`, `server/src/platform/slug.ts`, `server/src/platform/config.ts`, `server/src/platform/container.ts`, `server/src/modules/skills/helpers.ts`, `server/.env.example`, `server/test/ci-export-*.test.ts`
- covers: AC-8, AC-9, AC-10, AC-11, AC-12, AC-13, AC-14, AC-17, AC-18, AC-21, AC-22, AC-23, AC-24, AC-25, AC-26, AC-27, AC-34, AC-35 to AC-41, AC-43 to AC-53, AC-71, AC-79, AC-87; decisions 1, 6, 8, 9, 11, 12 (remove); A1, A2
- skills_applied: onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert
- acceptance checks:
  - Module layout and behaviour per plan §2.4. Routes:
    - `GET /agents/:id/ci/installations`
    - `POST /agents/:id/ci/preview`
    - `POST /agents/:id/ci/install` (201)
    - `POST /agents/:id/ci/zip` (application/zip)
    - `DELETE /ci/installations/:id` (204)
  - Zod contracts go in `schema:`, with per-route `rateLimit`.
  - The service takes narrow deps (`store`, `bundle`, `github: () => c.github()`, `clock`) with no `Container` and no LLM.
  - Move `slugify` to `platform/slug.ts`; `skills/helpers.ts` re-exports it.
  - A1 (confirmed): a non-OpenRouter agent gives preview `provider_supported: false` and install/zip 422 `ci_provider_unsupported`, before any GitHub call.
  - A2 (per-agent workflow), per plan §2.4:
    - The workflow file is `ciWorkflowPath(slug)`. Its `name:` is `DevDigest review: <agent name>` (YAML-escaped) and the job is `name: devdigest-<slug>`.
    - The runner `.devdigest/runner/index.cjs` and `.devdigest/memory.jsonl` are shared and always included in the commit.
    - Slug: the stored slug when this agent is already installed in the repo (update path, same row); otherwise `slugify(name)`. A collision with another agent's installation in the repo gives 409 `ci_slug_taken {agent_id, agent_name}`, also when it surfaces as a unique violation, told apart by `constraint_name`.
    - Preview returns `existing_installation_id` and `other_agents_in_repo`.
  - `FsRunnerBundleSource` + `AGENT_RUNNER_BUNDLE_PATH` (optional; default `../agent-runner/dist/index.cjs` resolved from the server root) + memoized `Container.runnerBundle` with `overrides.runnerBundle`.
  - Verify the action SHAs with `git ls-remote --tags https://github.com/actions/checkout` and `…/actions/upload-artifact` (peeled `^{}` commit of the newest release tag; the digest's v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1` and v7.0.2 `cf430e030ddbb5b0abf93d22962f4752f3646cd9` are unverified). Record tag + SHA in `workflow.ts`.
  - Unit tests listed in plan §3 T6. Register `ciExport` in `modules/index.ts`.
  - Run `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/ci-export-generate.test.ts`, `server/test/ci-export-workflow.test.ts`, `server/test/ci-export-service.test.ts`
- insights refs: `server/INSIGHTS.md:11` (cap strings before `.max` contracts), `server/INSIGHTS.md:21` (single-flight finally), `server/INSIGHTS.md:25` (several unique constraints: tell apart by `constraint_name`), `server/INSIGHTS.md:47` (unique violation via `err.cause.code`), `server/INSIGHTS.md:64` (own constants), `server/INSIGHTS.md:65` (service built once, logger as method arg), `server/INSIGHTS.md:69` (ConfigError → degrade), `server/INSIGHTS.md:83` (body-too-large mapping)
- depends on: T1, T3, T4, T5
- context:
  - Skills ordering rule: `server/src/modules/skills/repository.ts:247-268` (enabled on `agent_skills` and `skills`, ordered by `agent_skills.order`; write your own query).
  - Agent version bump: `agents/repository.ts:122-146`.
  - Memory table: `server/src/db/schema/knowledge.ts:8-29`.
  - `slugify`: `skills/helpers.ts:19-26`.
  - Module registration: `server/src/modules/index.ts:33-51`.
  - `container.github()` is lazy and throws `ConfigError` with no token (`platform/container.ts:206-213`).
  - `repos.default_branch` is unreliable (`repos/service.ts:98`); use `getRepoInfo`.
  - Use `fflate` `zipSync` and `yaml`, which are already server deps.

#### T7: `modules/ci-runs`: sync, ingest, runs list, seed   (wave 2, owner: implementer-backend)
- owned globs: `server/src/modules/ci-runs/**`, `server/src/db/seed.ts`, `server/src/db/seed-ci.ts`, `server/test/ci-runs-*.test.ts`
- covers: AC-69, AC-70, AC-72, AC-73, AC-74, AC-75, AC-76, AC-77, AC-78, AC-79, AC-80, AC-81, AC-82 (server data); decisions 2, 3, 7, 12 (state); A2 (ingest), A3
- skills_applied: onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert
- acceptance checks:
  - Per plan §2.5: `POST /ci/sync` (`CiSyncInput` → `CiSyncResult`) and `GET /ci/runs` (`CiRunsQuery` → `CiRunsResponse`).
  - `CiRunsService({store, github, clock})`: in-memory host backoff, single-flight per workspace cleared in `finally`, no LLM.
  - The accepted insert is ONE repository transaction (`agent_runs` with `source 'ci'`, `pr_id` null + `run_traces` + `ci_runs`) and is idempotent on the unique key.
  - `unzipSync` with a filter on `originalSize` and the file name.
  - Validation order per §2.5, then the unit tests listed in plan §3 T7.
  - A2: runs are listed per installation from that installation's own workflow file, `ciWorkflowPath(installation.agent_slug)`. Validation requires `run.path` to equal it; a run of another agent's workflow gives `workflow_mismatch`. Installations are grouped by repo, so the 60 s interval and the host backoff apply per repo.
  - Seed per §2.5, idempotent, outside `if (!pr)`; update the `seed.ts` header comment.
  - Do NOT touch `modules/index.ts`.
  - Run `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/ci-runs-validate.test.ts`, `server/test/ci-runs-mapping.test.ts`, `server/test/ci-runs-service.test.ts`
- insights refs: `server/INSIGHTS.md:5` (fflate filter before inflate), `server/INSIGHTS.md:10` (null cost), `server/INSIGHTS.md:21`, `server/INSIGHTS.md:37` (`RunStats.cost_usd` nullish), `server/INSIGHTS.md:47`, `server/INSIGHTS.md:66`, `server/INSIGHTS.md:69`, `server/INSIGHTS.md:84` (seed outside `if (!pr)`), `server/INSIGHTS.md:52-53` (seed must not touch skills)
- depends on: T1, T3, T4, T5
- context:
  - `agent_runs` is at `server/src/db/schema/runs.ts:9-34`. Do not use `createAgentRun` (`reviews/repository/run.repo.ts:117-140`, local-only); write the insert in this module's repository.
  - `RunTrace` must parse (`contracts/trace.ts:76-93`).
  - Readers that must stay unaffected: `pulls/usage-total.ts` and `skills/repository.ts:289-296,317-327`. Keep `pr_id` null and do not write `run_skills`.
  - Seeded repo `acme/payments-api`, PR #482, agent "Security Reviewer".

#### T8: `agent-runner/` package + committed bundle   (wave 2, owner: implementer-backend)
- owned globs: `agent-runner/**`
- covers: AC-13, AC-27, AC-40, AC-54 to AC-68, AC-96, AC-98; decisions 10, 13; A2 (own manifest by `DEVDIGEST_AGENT`, shared-runner compatibility); A4
- skills_applied: onion-architecture, typescript-expert, zod, security
- acceptance checks:
  - Package layout, build, scripts, source files and the outcome table exactly per plan §2.6.
  - Use the `mcp/` package as the npm template (`mcp/package.json`, `tsconfig.build.json`, `vitest.config.ts`, `check:boundaries`), but with zod **3** at the version `reviewer-core/package.json` pins, plus `openai` at reviewer-core's version, `yaml`, and an exact-pinned `esbuild`.
  - The esbuild resolve plugin forces `zod`/`openai`/`yaml` into `agent-runner/node_modules`, and a metafile check fails on any other resolution.
  - The build is deterministic: two consecutive builds give an identical `dist/`.
  - Unit tests listed in plan §3 T8.
  - Run `cd agent-runner && npm ci && npm run typecheck && npm test && npm run check:boundaries && npm run build && git diff --exit-code -- dist/`. Smoke: `node dist/index.cjs` in an empty temp dir exits 0 with the "not installed on the base branch yet" log.
  - Add the package docs set (README, AGENTS.md + CLAUDE.md `@AGENTS.md`, INSIGHTS.md, specs/README.md linking SPEC-04, docs/README.md).
- test files: `agent-runner/test/{env,inputs,review,post,result,exit,main}.test.ts`
- insights refs: `reviewer-core/INSIGHTS.md:10` (`npm ci` first), `server/INSIGHTS.md:22` (fake provider for unknown cost), `server/INSIGHTS.md:93` (uppercase severities)
- depends on: T1, T3
- context:
  - reviewer-core exports `reviewPullRequest` (`reviewer-core/src/review/run.ts:128`; inputs `systemPrompt, model, diff, llm, strategy, skills, memory, prDescription, task`; `costUsd` null when unknown), `toReviewPayload`, `gateTriggered`, `countBlockers` and `OpenRouterProvider(apiKey, opts)`, which reads no env.
  - `parseUnifiedDiff` and `scanSecrets`/`scanJsonSecrets`/`countBySeverity` come from T3.
  - `@devdigest/shared` resolves to `server/src/vendor/shared` (`reviewer-core/tsconfig.json:22-25`).
  - Root `.gitignore:2-6` already un-ignores `agent-runner/dist/**`.
  - GitHub endpoints:
    - PR diff: `GET /repos/{o}/{r}/pulls/{n}` with `Accept: application/vnd.github.diff`
    - review: `POST /repos/{o}/{r}/pulls/{n}/reviews` `{event, body, comments[{path,line,side}]}`
    - comment: `POST /repos/{o}/{r}/issues/{n}/comments`

#### T9: Client CI foundation: API, hooks, CI Runs page, nav, auto-sync   (wave 2, owner: implementer-ui)
- owned globs: `client/src/lib/api.ts`, `client/src/lib/hooks/ci.ts`, `client/src/lib/hooks/ci.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/ci.ts`, `client/src/lib/ci.test.ts`, `client/src/lib/providers.tsx`, `client/src/components/ci-auto-sync/**`, `client/src/components/ci-runs-table/**`, `client/src/app/ci-runs/**`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/nav-skills.test.ts`, `client/messages/en/ci.json`, `client/messages/en/shell.json`
- covers: AC-69, AC-70, AC-75, AC-76, AC-77, AC-78, AC-80, AC-81, AC-82, AC-83, AC-84, AC-95, AC-91, AC-92, AC-93, AC-94
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - API methods, `apiFetchBlob`, hooks and query keys exactly per plan §2.7 (T10 relies on them: `useAgentCiInstallations`, `useCiRuns`, `useCiPreview`, `useInstallCi`, `useDownloadCiZip`, `useDeleteCiInstallation`, `useCiSync`, `useCiAutoSync`).
  - `CiAutoSync` mounted in `providers.tsx`.
  - `CiRunsTable` with a `showAgent` prop. `/ci-runs` is a thin server `page.tsx` plus a `'use client'` `CiRunsView`.
  - nav GLOBAL group with `gKey: "r"` (check it is unused) and a SHORTCUTS row. Update the nav test.
  - Write the complete `ci.json` key set, including the wizard and tab keys T10 needs.
  - Cost null → "unknown". Errors use their own Retry button.
  - RTL and hook tests listed in plan §3 T9.
  - Run `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run && ./node_modules/.bin/next build`.
  - The lockfile diff must be empty.
- test files: `client/src/lib/hooks/ci.test.tsx`, `client/src/lib/ci.test.ts`, `client/src/components/ci-runs-table/CiRunsTable.test.tsx`, `client/src/app/ci-runs/_components/CiRunsView/CiRunsView.test.tsx`, `client/src/components/app-shell/nav-skills.test.ts`
- insights refs: `client/INSIGHTS.md:5-11`, `client/INSIGHTS.md:13`, `client/INSIGHTS.md:21`, `client/INSIGHTS.md:22`, `client/INSIGHTS.md:23`, `client/INSIGHTS.md:28-34`, `client/INSIGHTS.md:53-57`, `client/INSIGHTS.md:60`, `client/INSIGHTS.md:79`, `client/INSIGHTS.md:86`, `client/INSIGHTS.md:90`
- depends on: T2
- context:
  - nav groups are at `client/src/vendor/ui/nav.ts:21-38` and SHORTCUTS at `:54-72`. Used gKeys: s, a, c, x, e, p, ",".
  - `app-shell/helpers.ts:38` already maps `/ci-runs`. `shell.json` needs `nav.ci-runs`.
  - Polling precedent: `client/src/lib/hooks/core.ts:105-108`, `hooks/evals.ts:36`.
  - `QueryClientProvider` is in `client/src/lib/providers.tsx`.
  - `apiFetch` always parses JSON (`lib/api.ts`).
  - `formatUsd` prints "—" for null, so do not use it for unknown CI cost.

#### T10: Agent CI tab + Export to CI wizard + ConfigTab resync   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/agents/[id]/_components/AgentEditor/constants.ts`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.test.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/_components/CiTab/**`, `client/src/app/agents/[id]/_components/AgentEditor/_components/ConfigTab/**`, `client/messages/en/ci.json`, `client/messages/en/agents.json`
- covers: AC-1 to AC-7, AC-9, AC-10, AC-11 (display), AC-15 to AC-21, AC-23 to AC-25, AC-28 to AC-34, AC-42, AC-46, AC-48, AC-50 to AC-53, AC-71, AC-85 to AC-94, AC-97 (UI parts); decisions 5, 9, 11, 12; A1, A2 (UI)
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - UI per plan §2.7 and the mockups:
    - wizard Target step with 2x2 cards (screen 6)
    - CI tab (screen 7)
    - Preview with file list left, content right, "editable" badge (8)
    - Configure with trigger chips, Secrets expected table, Post results as radios, info box (9)
    - Install with two option cards, docs link, Install (10)
  - Ignore the mockup's `devdigest/review-action@v1` and `openai-key` (placeholders).
  - `FocusTrapModal`. A local `aria-current="step"` list next to the presentational `ExportWizardSteps`.
  - Cards and radios are native `button`/`input type="radio"`; disabled targets are not focusable-selectable. Do not use the vendored `Chip`.
  - Preview is debounced at 400 ms after edits.
  - Every server error code from plan §2.4 is mapped to `ci.json` text through `lib/ci.ts` `apiErrorText`.
  - ConfigTab resyncs `ci_fail_on` when `agent.ci_fail_on` changes.
  - RTL tests listed in plan §3 T10.
  - Run `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run && ./node_modules/.bin/next build`.
  - The lockfile diff must be empty.
- test files: `.../AgentEditor/AgentEditor.test.tsx`, `.../CiTab/CiTab.test.tsx`, `.../CiTab/_components/ExportCiWizard/ExportCiWizard.test.tsx`, `.../ExportCiWizard/_components/{TargetStep,PreviewStep,ConfigureStep,InstallStep}/*.test.tsx`, `.../ConfigTab/ConfigTab.test.tsx`
- insights refs: `client/INSIGHTS.md:13`, `client/INSIGHTS.md:16-17`, `client/INSIGHTS.md:22`, `client/INSIGHTS.md:23`, `client/INSIGHTS.md:60`, `client/INSIGHTS.md:66`, `client/INSIGHTS.md:80`, `client/INSIGHTS.md:81`, `client/INSIGHTS.md:87-90`, `client/INSIGHTS.md:116`
- depends on: T9 (hooks/messages), T6 (server behaviour/error codes)
- context:
  - Tabs registry: `AgentEditor/constants.ts:11-16`, `AgentEditor.tsx:17-28`. EvalsTab is the folder template.
  - `ConfigTab.tsx:29-39` resets its local copy only on `agent.id` change.
  - Use `useUpdateAgent` (`client/src/lib/hooks/agents.ts:42-70`).
  - `Textarea` (`vendor/ui/kit/Textarea.tsx`) is the only editor. There is no radio component.
  - Repos come from the existing repos hook. Several agents may share a repo, so no repo is disabled for having another agent (A2).
    - A repo where THIS agent is installed shows an "updates the existing installation" hint and continues on the update path.
    - `ci_slug_taken` (409, details `agent_name`) shows a message asking to rename one of the agents.
    - Preview shows the per-agent workflow file name, plus a shared-memory warning when `other_agents_in_repo` is non-empty.
    - Installation rows show the workflow file name.
  - A1: when `provider_supported` is false or the API returns `ci_provider_unsupported`, show the OpenRouter-only message and disable Continue/Install.

#### T11: Integration glue: register ci-runs, CI workflows, docs, bundle test   (wave 3, owner: implementer-backend)
- owned globs: `server/src/modules/index.ts`, `.github/workflows/agent-runner.yml`, `.github/workflows/server-unit.yml`, `.github/workflows/server-integration.yml`, `AGENTS.md`, `server/README.md`, `server/test/ci-runner-bundle.test.ts`
- covers: AC-38, AC-69 (routes live); decisions 8, 13
- skills_applied: onion-architecture, security, fastify-best-practices
- acceptance checks:
  - Register the `ciRuns` plugin.
  - New `agent-runner.yml` modelled on `reviewer-core.yml`. Pin actions the same way the existing workflows do. Paths: `agent-runner/**`, `reviewer-core/**`, `server/src/vendor/shared/**`, the workflow itself. Steps: `npm ci` (reviewer-core, agent-runner), typecheck, test, `check:boundaries`, `check:bundle`.
  - `server-unit.yml` (and `server-integration.yml` if it has `paths:`): add `agent-runner/dist/**` and `client/src/vendor/shared/contracts/ci.ts`, and keep `reviewer-core/**`.
  - Root `AGENTS.md`: layout row for `agent-runner/` (npm), the gotcha about rebuilding and committing `dist/`, and `agent-runner` in the cross-package list.
  - `server/README.md` route list.
  - `ci-runner-bundle.test.ts`: the real `FsRunnerBundleSource` default path reads a non-empty `index.cjs`, and `scanSecrets(…, {mode: 'prefix_only'})` finds nothing.
  - Run `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/ci-runner-bundle.test.ts`
- insights refs: `server/INSIGHTS.md:135` (paths filter for parity tests)
- depends on: T6, T7, T8
- context: current `server-unit.yml` paths are at lines 19-31 (`server/**`, `reviewer-core/**`, `client/src/vendor/shared/contracts/eval.ts`, `client/src/vendor/shared/index.ts`, itself). `modules/index.ts:33-51` registers plugins.

#### T12: Server integration tests for CI   (wave 4, owner: test-writer)
- owned globs: `server/test/ci-export.it.test.ts`, `server/test/ci-runs.it.test.ts`, `server/test/ci-schema.it.test.ts`
- covers: AC-8, AC-11, AC-26, AC-43, AC-46, AC-48, AC-49, AC-51, AC-52, AC-72, AC-73, AC-74, AC-75, AC-76, AC-78, AC-79, AC-81; A1; A2
- skills_applied: drizzle-orm-patterns, fastify-best-practices (test-writer loads as needed)
- acceptance checks: scenarios listed in plan §3 T12; `cd server && pnpm exec vitest run .it.test` (Docker) passes; no production file changed.
- test files: the three files above
- insights refs: `server/INSIGHTS.md:58`, `server/INSIGHTS.md:62`, `server/INSIGHTS.md:68`, `server/INSIGHTS.md:69`, `server/INSIGHTS.md:83`, `server/INSIGHTS.md:88-89`, `server/INSIGHTS.md:100`
- depends on: T11
- context:
  - Harness: `test/helpers/pg.ts` + `buildApp({ overrides })` (`overrides.github = new MockGitHubClient(...)`, `overrides.runnerBundle` fake, `overrides.secrets = new MockSecretsProvider({})` for no token).
  - Routes per plan §2.4 and §2.5.
  - A1/A2 scenarios (plan §3 T12):
    - non-OpenRouter agent → 422, no row;
    - two agents in one repo → two rows and two per-agent workflow files;
    - the same agent twice → one updated row;
    - slug collision → 409 `ci_slug_taken`;
    - DB rejects a duplicate `(workspace, repo, agent_slug)`;
    - runs of each per-agent workflow link to their own installation.
  - CI agent runs have `pr_id` null; `run_traces.trace.ci` holds manifest version, model, skills, runner version, template version and head sha.

#### T13: e2e flow 14: CI Runs + Export wizard   (wave 4, owner: test-writer)
- owned globs: `e2e/specs/14-ci-export.flow.json`, `e2e/README.md`
- covers: AC-1, AC-4, AC-6, AC-10, AC-11, AC-80, AC-82, AC-83
- skills_applied: e2e conventions (`e2e/AGENTS.md`)
- acceptance checks: the flow in plan §3 T13 (deterministic locators, `wait --text` before every click, no Install, no LLM); validate the JSON with python; `../scripts/e2e.sh` passes 14/14 (port overrides if 5433 is busy); `git status` clean apart from the flow and README (revert `client/pnpm-lock.yaml` if rewritten).
- test files: `e2e/specs/14-ci-export.flow.json`
- insights refs: `e2e/INSIGHTS.md:5-9`, `e2e/INSIGHTS.md:15`, `e2e/INSIGHTS.md:19`, `e2e/INSIGHTS.md:26`, `e2e/INSIGHTS.md:28`, `e2e/INSIGHTS.md:30`, `e2e/INSIGHTS.md:34`
- depends on: T10, T11
- context:
  - The Preview's workflow file for the seeded agent is `.github/workflows/devdigest-review-security-reviewer.yml` (A2).
  - The seed (T7) gives Security Reviewer one active installation on `acme/payments-api` and two runs on PR #482 (one with cost unknown) plus one `credential` notice.
  - The sidebar item "CI Runs" is a real `<a>` (`find role link click --name "CI Runs"`).
  - The CI tab button name is "CI" (use `--exact`).
  - Short CI viewport: click only above-the-fold elements.

| wave | tasks | status | check after the wave |
|---|---|---|---|
| 1 | T1, T2, T3, T4, T5 | pending | `diff` both `contracts/ci.ts` (empty); server `pnpm typecheck` + unit lane; reviewer-core `npm run typecheck && npm test`; client `tsc --noEmit`; migration file present and generated |
| 2 | T6, T7, T8, T9 | pending | server typecheck + unit lane; `cd agent-runner && npm run check:bundle`; client tsc + vitest + `next build`; lockfile diffs empty |
| 3 | T10, T11 | pending | all lanes above + `cd server && pnpm exec vitest run .it.test` (existing IT still green) |
| 4 | T12, T13 | pending | `cd server && pnpm exec vitest run .it.test`; `./scripts/e2e.sh` 14/14 |
| 5 | main session wrap-up (§5 steps 1-7, incl. spec sync via `spec-creator`) | pending | plan-verifier, architecture-reviewer, `/pr-self-review` verdict |

Next step for the executing session: Wave 1
