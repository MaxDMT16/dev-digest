# Implementation Plan: Export to CI (GitHub Actions)

Status: approved
Spec: [SPEC-04 Export to CI](../../server/specs/2026-12-19-export-to-ci.md) (approved, commit 92bf83b). Branch: `MaxDMT16/ci-export`, rebased onto `origin/main`, which includes 65611aa "feat(agent-runner): add CI runner package bundling reviewer-core (#23)". The plan was reconciled with that package and needs re-approval.

**Size:** medium+ — **Risk triggers:** DB schema/migration (`ci_installations`, `ci_runs`); shared Zod contracts (new `contracts/ci.ts` in both vendor copies, `trace.ts`, CI section removed from `eval-ci.ts`); new `GitHubClient` port methods (DI/adapters); secrets handling (scanner, token never exported); `reviewer-core` change (new pure modules, memory fencing, `wrapUntrusted` hardening; affects `server`); extension of the existing `agent-runner/` package (behaviour changes to a runner that ships into other repos; bundle built by dev/e2e scripts and CI, not committed); `scripts/dev.sh` / `scripts/e2e.sh` changes; root `.gitignore`; new routes (two modules), new screen `/ci-runs`, new agent tab and wizard, `vendor/ui/nav.ts` exception, new CI workflow, new e2e flow.
**Spec status:** exists at `server/specs/2026-12-19-export-to-ci.md` (client and reviewer-core indexes already link to it).

### Requirements review
**Verdict:** READY WITH ASSUMPTIONS

Findings (from the main-session digest, spot-checked where marked):
1. `agent_runs.pr_id` is already nullable and `source` already allows `'ci'` (`server/src/db/schema/runs.ts:15,27`, read). `createAgentRun` hard-codes `prId: string` and `source: 'local'` (`server/src/modules/reviews/repository/run.repo.ts:117-140`, read). CI runs therefore get their own insert inside the ci-runs repository transaction; `createAgentRun` stays untouched.
2. CI agent runs are stored with `pr_id = NULL`, always. Readers of `agent_runs` are `pulls/usage-total.ts`, `skills/repository.ts` (distinct PR counts filter `isNotNull(prId)`, `skills/repository.ts:289-296,317-327`, read) and `reviews/repository/run.repo.ts`. With `pr_id` null and no `run_skills` rows, CI runs never change PR cost totals, PR run history or skill stats. The link to a PR is `ci_runs.(repo_id, pr_number)`, resolved at read time for AC-81.
3. `ci_installations` / `ci_runs` exist but are unused scaffolding (`server/src/db/schema/ci.ts:4-26`, read). They lack a workspace, GitHub ids, a unique key and links (D-storage).
4. The old CI contracts (`CiTarget`, `CiFile`, `AgentManifest`, `CiExportInput`, `CiInstallation`, `CiExport`, `CiRunStatus`, `CiRun`, `CiResultArtifact`) live in `server/src/vendor/shared/contracts/eval-ci.ts:57-163` (read) and in the client copy. After the rebase, `agent-runner` imports `AgentManifest` (`agent-runner/src/manifest.ts:4`) and `CiResultArtifact` (`agent-runner/src/artifact.ts:2`, `run.ts:2`). Nothing in server or client imports them. They are replaced by a new byte-identical `contracts/ci.ts` in both copies, keeping the same export names with the new shapes. **Consequence:** `agent-runner` stops type-checking from the end of wave 1 until T8 (wave 2) adapts it. The wave-1 gate excludes the runner; the wave-2 gate includes it.
5. `RunTrace.config.source` already accepts `'ci'` (`server/src/vendor/shared/contracts/trace.ts:76-93`, read). The CI-specific trace data (AC-73) goes into a new optional `RunTrace.ci` block.
6. reviewer-core renders memory as trusted and unfenced: `## Relevant memory` with `- item` lines (`reviewer-core/src/prompt.ts:115-116,161-163,188`, read). The server never passes memory (`server/src/modules/reviews/run-executor.ts:590` `memory: null`). AC-58 needs memory fenced. Fencing it leaves every studio prompt byte-identical. The PR description is already capped at 4000 chars and fenced (`prompt.ts:46,175-183`).
7. The GitHub port lacks repo info, ref-exists, create-new-branch-with-commit, workflow runs, run attempts, artifacts, artifact download and jobs (`server/src/vendor/shared/adapters.ts:151-184`). `commitFiles` swallows any `getRef` error and updates with `force: true` (`server/src/adapters/github/octokit.ts:331-397,382`). AC-44/45 get a **new** method that only creates a ref, so the existing `commitFiles` behaviour and its callers are left alone.
8. Repos store no GitHub numeric id, and `default_branch` is always `'main'` (`server/src/db/schema/repos.ts:15`, `repos/service.ts:98`). Both are fetched from GitHub at install time. A zip install with no token records `github_repo_id = NULL`, and the first successful sync fills it in.
9. Agents have no slug (AC-134: derived from the name, fixed at install). `slugify` lives in `server/src/modules/skills/helpers.ts:19-26`. A cross-module import of module internals is a High onion finding, so it moves to `server/src/platform/slug.ts` and `skills/helpers.ts` re-exports it.
10. **Decision A1 (confirmed by the user):** the runner only receives `OPENROUTER_API_KEY` (AC-30, AC-37), while an agent's provider may be `openai` or `anthropic` (`Provider` enum, `knowledge.ts:272`). Seeded agents use `openrouter` (`server/src/db/seed.ts:27`). Only OpenRouter agents can be exported. For any other provider the Preview shows an error, Install is disabled, and the server returns 422 `ci_provider_unsupported`. It becomes a new AC in the up-front spec amendment (finding 14).
11. **Decision A2 (spec A2; AC-99, AC-100, AC-101, AC-110, AC-128 to AC-133): one workflow file per agent.** Struck AC-11 named a single fixed path; AC-99 replaces it. Each installation gets its own workflow at `.github/workflows/devdigest-review-<slug>.yml`, where `<slug>` is the installation's agent slug (AC-134). Several agents can therefore be installed in the same repository. Consequences:
    - **Unique keys:** `(workspace_id, repo_id, agent_id)` and `(workspace_id, repo_id, agent_slug)`.
    - **Same agent, same repo:** a second install is the **update path**. The server resolves the existing installation and rewrites it (new PR, AC-87). It never creates a second row.
    - **Slug collisions:** two different agents whose names slugify to the same slug cannot both be installed in one repo. The server returns 409 `ci_slug_taken` with `details: { agent_id, agent_name }` of the conflicting agent, and the Target step shows the conflict. A suffix is not used, because it would make the slug depend on install order and break the "slug = slugify(name)" rule. The user can rename the agent instead.
    - **Ingest (AC-110):** "run of the installed workflow file" means that installation's own file, `ciWorkflowPath(installation.agent_slug)`.
    - **Distinguishable required checks:** the workflow `name:` is `DevDigest review: <agent name>` and the job has `name: devdigest-<slug>`.
    - **Shared files:** the runner `.devdigest/runner/index.js` and the memory file `.devdigest/memory.jsonl` are shared by every agent in the repo (memory is repo-scoped). Manifests and skills are per agent (`.devdigest/agents/<slug>.yaml`, `.devdigest/skills/<skill-slug>.md`). Every install or update commits all of its files. If a shared file on the default branch differs, the PR updates it. If it is identical, git records no change for that path.
    - **Skill files:** they are shared by path. Two agents with the same skill slug write the same file. The content is the same, since skills are workspace-wide and unique by name. A version difference makes the PR update the file, which is the newer studio version.
    - **Runner compatibility:** the runner is shared across agents, so it must keep reading every manifest `schema_version` it has ever accepted. Manifest and artifact changes stay additive within `schema_version: 1`.
    - **Memory warning:** wizard memory edits replace the shared file for every agent in that repo. The Preview warns about this when other agents are installed in the repo.
    - **Spec:** AC-99, AC-100 and AC-110 already carry the per-agent path; struck AC-11, AC-18 and AC-72 did not.
12. **Pending installations (spec D12, AC-116, AC-117):** a pending installation checks only its PR state, and runs are listed only from `activated_at`, which is the merge time for a PR install and the install time for a zip install (AC-140). The install PR's own run therefore never becomes a notice.
13. **Diff fetch failure (spec E1, AC-103):** a hard failure: exit 1, nothing posted, no artifact.
14. **Spec amended (final, Status draft, approved together with this plan).**
    - SPEC-04 now has AC-99…AC-144, and the following ACs are struck: AC-2, 3, 5, 11, 17, 18, 55, 56, 57, 61, 65, 66, 67, 68, 69, 72, 75, 76, 80.
    - This plan cites only live AC IDs as requirements. Decision names (E1–E5, A1, A2, D9, D12) follow the spec's Decisions section and appear only as design rationale.
    - E5 (shared diff parser) has no AC by design. D-docs (package docs refresh) and D-storage (§2.2) are plan-level decisions.
    - The plan's earlier "decision 10" (exit 0 for `never`) is withdrawn by E1, and "decision 13" (commit the bundle) is reversed by E4.
    - The spec's remaining Open question (storage relationship) is answered by D-storage in §2.2.
    - Wave 5 keeps only a plan ↔ spec consistency check (§5).
20. **User decisions of 2026-12-19, after reviewing the plan against `agent-runner`:**
    - **E5 (confirmed):** one shared `parseUnifiedDiff` in reviewer-core, built from the runner's version (`agent-runner/src/diff.ts:63-135`, with the trailing-empty-line fix at `:73`), plus skipping `\ No newline at end of file`. The server re-exports it and the runner imports it. `stripIgnoredFiles` stays in the runner.
    - **E4 (reverses decision 13):**
      - The bundle is **not committed**. `agent-runner/.gitignore:2` keeps ignoring `dist/`.
      - The root `.gitignore:3-6` lines ("bundled dist/ MUST be committed … `!agent-runner/dist/**`") are removed. They describe a GitHub Action `action.yml` model that does not exist here and contradict the package; the nested rule already overrides them, so they only confuse.
      - The bundle is built by `scripts/dev.sh`, `scripts/e2e.sh` and the CI jobs that need the real file. The build needs `npm ci` in reviewer-core, plus `pnpm install` in server and agent-runner.
      - Unit tests use a fixture bundle and stay hermetic.
      - Missing bundle at export → 503 `ci_runner_bundle_missing`, naming `cd agent-runner && pnpm build`. Nothing is created.
      - There is no git-diff freshness check. `agent-runner.yml` typechecks, tests, builds and smoke-runs the bundle.
      - **Runner version** = `<package.json version>+<content hash>`, where the hash is a short SHA-256 of the bundle's `index.js`. It is recorded in the artifact and the trace.
    - **E1–E3 (keeps the package semantics, `agent-runner/README.md:105-112`, `run.ts:26-32`):**
      - **Runner:**
        - Success → exit 0 or 1 by the gate (Fail CI on).
        - Any hard failure → exit 1, nothing posted, no artifact, also when Fail CI on is `never`. Hard failures: invalid manifest, missing skill, `OPENROUTER_API_KEY` empty (checked **before** any model call), model/provider failure, diff fetch failure, context failure, credential found in the artifact.
        - A post failure after the artifact was written → exit 1, and the artifact stays on disk; the upload step runs with `if: always()`.
      - **Workflow guards (T6 template):**
        - Job-level `if: github.event.pull_request.head.repo.full_name == github.repository`, so fork PRs are skipped.
        - The review step runs a shell check that `.devdigest/runner/index.js` and `.devdigest/agents/<slug>.yaml` exist in the base checkout. If not, it logs "DevDigest is not installed on the base branch yet" and exits 0.
        - Without that guard the install PR fails with `MODULE_NOT_FOUND`, because the runner itself is absent on base. The earlier "runner exits 0 on missing manifest" could never run.
        - The workflow policy check (D9) treats a removed or changed fork guard as a violation.
      - **Ingest/UI:**
        - A completed run without an artifact → a CI Runs notice with the GitHub run conclusion and link, and no agent run.
        - Accepted runs show "gate not reached" or "gate reached".
        - The artifact has no status/reason fields; every artifact is a completed review.
    - **D-docs:** T8 refreshes `agent-runner/CLAUDE.md`, `README.md` and `insights/INSIGHTS.md`. Today they reference non-existent `server/src/modules/ci/*` files (`CLAUDE.md:87`, `index.ts:5`, `manifest.ts:10`, `context.ts:9`), AC-20…AC-36 of another spec, a missing `insights/gotchas.md` (`CLAUDE.md:88`), and advise `pnpm install` in reviewer-core (`insights/INSIGHTS.md:14`, should be `npm ci`). The update points them to SPEC-04 and the real module names. INSIGHTS gets appended entries; its history entries are not rewritten.
19. **The existing `agent-runner/` package (commit 65611aa)** is a pnpm package (`agent-runner/pnpm-lock.yaml`), `"type": "module"`, deps `yaml` + `zod ^3.24.1`, built with `@vercel/ncc ^0.38.3` (`ncc build src/index.ts -o dist`, `agent-runner/package.json:5-21`). It consumes reviewer-core and shared via tsconfig aliases (`agent-runner/tsconfig.json:21-26`). Sources: `index.ts` (CLI), `run.ts` (`runCi`, injected deps), `context.ts`, `manifest.ts`, `skills.ts`, `diff.ts`, `github.ts` (fetch-based), `artifact.ts`, `errors.ts`, with tests `diff`, `manifest` and `run`. The gaps against SPEC-04 as amended by E1–E3 (finding 20) are:
    - a. **Exit and failure semantics:** kept as the package has them (E1–E3). The one code gap is that an empty key still builds the provider and fails only at call time (`index.ts:39`); it must be checked before any model call.
    - b. **Manifest selection.** `findManifestPath` requires **exactly one** `*.yaml` in `.devdigest/agents/` (`manifest.ts:24-46`). That breaks A2 (several agents per repo). It must select `ciManifestPath(DEVDIGEST_AGENT)`.
    - c. **Module format.** The package is ESM. The entry guard is `import.meta.url === \`file://${process.argv[1]}\`` (`index.ts:65-68`). Whether ncc 0.38 emits ESM or CJS for a `"type": "module"` input, and whether that guard holds in the bundle, is unverified. The package INSIGHTS only shows `node dist/index.js` running inside `agent-runner/` (`agent-runner/insights/INSIGHTS.md:10`), where `package.json` declares `"type": "module"`. In an exported repo there is no such `package.json`. **Risk:** a guard that evaluates false makes the runner exit 0 silently and do nothing. T8 verifies the format and fixes it (§2.6).
    - d. **`dist/` stays uncommitted** (E4). `agent-runner/.gitignore:2` keeps ignoring `dist/`; the root `.gitignore:3-6` un-ignore lines are removed in T11.
    - e. **Diff parser** (E5, confirmed). `agent-runner/src/diff.ts:63-135` is the server parser (`server/src/adapters/git/diff-parser.ts:14-79`) plus the trailing-empty-line fix (`diff.ts:73`, `agent-runner/insights/INSIGHTS.md:26`); the server copy still has the phantom-line bug. T3 moves the runner's version, plus `\ No newline at end of file` skipping, into reviewer-core. The server re-exports it, and T8 makes the runner import it while keeping `stripIgnoredFiles` (`diff.ts:21-45`). The server's grounding becomes one line stricter at the end of a diff; this is a bug fix, covered by tests.
    - f. **Other gaps in the runner:**
      - no secret scanner (planned in reviewer-core, decision 14);
      - no memory loading;
      - the PR title goes into `task` **unfenced** (`run.ts:126`), against AC-58;
      - the artifact uses the OLD `CiResultArtifact` (counts, agent **name**, `version: '1'`, `artifact.ts:6,32-44`);
      - `DEVDIGEST_POST_AS` already exists (`index.ts:25-33`); it closes the package's own open question (`agent-runner/insights/INSIGHTS.md:38`) once T6 sets it in the workflow.
    - g. **Install command conflict.** The package INSIGHTS suggests `cd reviewer-core && pnpm install` (`agent-runner/insights/INSIGHTS.md:14`), but reviewer-core is an **npm** package (`reviewer-core/AGENTS.md`). Use `npm ci` there so no stray `pnpm-lock.yaml` is created.
    - h. **Missing files and stale docs (D-docs):**
      - `agent-runner/CLAUDE.md:88` refers to `insights/gotchas.md`, which does not exist.
      - Neither the root `AGENTS.md` nor `.claude/agents/implementer-backend.md` mentions `agent-runner/` (grep).
      - There is no CI workflow for the package (`.github/workflows/` has none).
      - `scripts/dev.sh` and `scripts/e2e.sh` do not build the runner.
15. `AppError(code, message, status, details)` already carries `details` (`server/src/platform/errors.ts:7-12`, read), so every CI error with structured details (findings, branch, PR URL) uses it without changing `app.ts`.
16. Client: there is no YAML library in `client/` (adding one rewrites the lockfile, `client/INSIGHTS.md:5-11`). The server is therefore the **single** place for YAML parsing, the policy check and the secret scan. The client calls the Preview endpoint again (debounced) after each edit (AC-21, AC-23, D9).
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
**Goal:** a user exports a tuned agent to one GitHub repository (4-step wizard: PR or zip). A bundled runner (built from `agent-runner/`, embedded into the exported files) reviews every PR in GitHub Actions with least privilege. The studio pulls results back (no inbound endpoint) and shows them on `/ci-runs` and on the agent's CI tab. The studio makes no model call.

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
export const CI_RUNNER_PATH = '.devdigest/runner/index.js';            // agent-runner's existing choice (README.md:7-9)
export const CI_RUNNER_PKG_PATH = '.devdigest/runner/package.json';     // pins the bundle's module format (finding 19c)
export const CI_RUNNER_VERSION_RE = /^\d+\.\d+\.\d+\+[0-9a-f]{12}$/;    // E4
export const CI_RESULT_FILE = 'devdigest-result.json';
export const CI_RESULT_ARTIFACT_PREFIX = 'devdigest-result-';      // + run_attempt
export const CI_MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;              // AC-110
export const CI_MAX_MEMORY_ENTRIES = 500;                          // AC-122
export const CI_MAX_MEMORY_BYTES = 256 * 1024;                     // AC-122
export const CI_MAX_PR_FILES = 20;                                 // AC-53
export const CI_PR_TITLE = 'Add DevDigest CI review';              // AC-43
export const CI_SYNC_INTERVAL_MS = 60_000;                         // AC-115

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
export const WorkflowPolicyRule = z.enum(['pull_request_target','extra_trigger','permissions','unpinned_action','third_party_action','expression_in_run','fork_guard']); // fork_guard: E1–E3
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
  other_agents_in_repo: z.array(z.object({ agent_id: z.string(), agent_name: z.string(), agent_slug: z.string() })), // AC-101: shared memory warning
  skill_conflicts: z.array(z.object({ agent_id: z.string(), agent_name: z.string(), skill_slug: z.string(),
    installed_version: int, exported_version: int })),  // AC-142: non-empty → Install disabled
});
export const CiInstallInput = CiPreviewInput.extend({
  target: CiExportTarget, workflow: z.string().max(65_536), memory: z.array(CiMemoryEntry).max(CI_MAX_MEMORY_ENTRIES),
  confirm_new_pr: z.boolean().optional(),          // AC-46
});
export const CiInstallState = z.enum(['pending','active','pr_closed']);        // D12
export const CiCheckState = z.enum(['never','ok','no_token','no_access','rate_limited','github_unavailable']);
export const CiCheckStatus = z.object({ state: CiCheckState, last_success_at: z.string().nullable(), next_check_at: z.string().nullable() });
export const CiRunOutcome = z.enum(['succeeded','gate_failed']);   // AC-113: accepted runs only; succeeded = threshold not reached, gate_failed = reached
export const CiInstallation = z.object({
  id, agent_id, agent_name: z.string(), agent_slug, repo_id, repo_full_name, github_repo_id: z.number().int().nullable(),
  target: CiTarget, triggers: z.array(CiTrigger), post_as: CiPostAs,
  manifest_version: int, workflow_template_version: int, runner_version: z.string(),   // E4
  install_mode: z.enum(['pr','zip']), state: CiInstallState, pr_url: z.string().nullable(), branch: z.string().nullable(),
  workflow_path: z.string(),                                                          // A2: ciWorkflowPath(agent_slug)
  installed_at: z.string(), outdated: z.boolean(),                                    // AC-71
  latest_run: z.object({ outcome: CiRunOutcome, ran_at: z.string() }).nullable(),      // AC-114 (accepted runs only)
  check: CiCheckStatus,                                                                // AC-77, AC-78
});
export const CiInstallationList = z.object({ agent_slug: z.string(), items: z.array(CiInstallation) });
export const CiInstallResult = z.object({ installation: CiInstallation, pr_url: z.string(), branch: z.string(), files: z.array(z.string()) });
export const CiArtifactFinding = z.object({ file: z.string().max(500), start_line: int>=1, end_line: int>=1, severity: Severity, title: z.string().max(300), category: FindingCategory });
export const CiSeverityCounts = z.object({ CRITICAL: int>=0, WARNING: int>=0, SUGGESTION: int>=0 });
export const CiResultArtifact = z.object({        // AC-108, AC-98; written only for a completed review (E1–E3: no status/reason)
  schema_version: z.literal(1),
  agent_slug, manifest_version: int, workflow_template_version: int,
  runner_version: z.string().regex(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/),   // E4: <package version>+<sha256(index.js) first 12 hex>
  model: z.string(), skills: z.array(CiSkillRef),
  ci_fail_on: CiFailOn, gate_triggered: z.boolean(),                   // AC-106/AC-113: outcome = gate_triggered ? gate_failed : succeeded
  repository_id: int, repository: z.string(), pr_number: int, head_sha: z.string().regex(/^[0-9a-f]{40}$/),
  workflow_ref: z.string(), workflow_run_id: int, run_attempt: int,
  verdict: Verdict.nullable(), counts: CiSeverityCounts, findings_count: int,
  findings: z.array(CiArtifactFinding).max(500),   // AC-108
  cost_usd: z.number().nonnegative().nullable(),   // null = unknown, never 0 stand-in
  tokens_in: int.nullable(), tokens_out: int.nullable(), duration_ms: int,
}).strict();
export const CiRejectReason = z.enum(['no_artifact','too_large','schema','repository_mismatch','commit_mismatch','workflow_mismatch','agent_mismatch','credential']); // AC-111, AC-144; no_artifact covers hard failures and skipped jobs (E1–E3)
export const CiRun = z.object({ id, installation_id: nullable, agent: z.object({ id: nullable, name: nullable }),
  repo_id, repo_full_name, pr_number: int, pr_github_url: z.string(), studio_pr_id: z.string().nullable(),   // AC-81
  outcome: CiRunOutcome, verdict: Verdict.nullable(), findings_count: int, counts: CiSeverityCounts,
  runner_version: z.string(),
  cost_usd: z.number().nullable(), duration_ms: int.nullable(), job_url: z.string().nullable(), run_url: z.string(),
  run_attempt: int, ran_at: z.string(), findings: z.array(CiArtifactFinding) });
export const CiRunNotice = z.object({ id, repo_full_name, agent_id: nullable, agent_name: nullable, pr_number: int.nullable(), run_url: z.string(), run_attempt: int,   // agent_id: CI tab notices (AC-143)
  reason: CiRejectReason, conclusion: z.string().nullable(),  // GitHub run conclusion (failure, success, cancelled, skipped…) shown for no_artifact (E1–E3)
  ran_at: z.string() });
export const CiRunsQuery = z.object({ agent_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
export const CiRunsResponse = z.object({ runs: z.array(CiRun), notices: z.array(CiRunNotice), installations: z.array(CiInstallation) });
export const CiSyncInput = z.object({ force: z.boolean().optional() });   // Refresh = force (AC-70)
export const CiSyncResult = z.object({ checked: int, ingested: int, rejected: int, host: CiCheckStatus });
export const CiTraceInfo = z.object({ installation_id, repo: z.string(), pr_number: int, head_sha, manifest_version: int, model: z.string(), gate_triggered: z.boolean(),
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
// WorkflowRunInfo = { id, runAttempt, headSha, headRepoFullName, path, htmlUrl, conclusion, prNumbers: number[], createdAt: string }
// headRepoFullName lets ingest ignore fork-PR runs (AC-112)
```
Error mapping in the adapter, outside `withRetry`/`withTimeout` (`server/INSIGHTS.md:66`): 429, or 403 with `x-ratelimit-remaining: 0` → `RateLimitError(details: { reset_at })`. 401/403/404 on repo-level reads → new `GitHubAccessError` (code `github_no_access`, 403) in `platform/errors.ts`. 403/404 on writes → `GitHubPermissionError` (code `github_permission_denied`, 403, `details: { step: 'branch'|'commit'|'pr', missing_permission: 'contents'|'pull_requests'|'workflows'|null }`); `missing_permission` is derived from GitHub's message text when it names one (AC-50). Network → `ExternalServiceError`. Check whether the existing PR-open method and `getPullRequest` return `state`/`merged`. If they do not, extend their domain mapping additively.

#### 2.2 Data (single migration 0017, `pnpm db:generate --name ci_export`; two-step `ci_drop_scaffold` + `ci_export` if drizzle-kit prompts, `server/INSIGHTS.md:27`). Both tables are empty scaffolding.
- `ci_installations`: keep `id, agent_id (FK agents cascade), repo (full_name), target_type, installed_at`. Add `workspace_id` (FK workspaces cascade, not null), `repo_id` (FK repos cascade, not null), `github_repo_id bigint null`, `agent_slug text not null`, `triggers jsonb not null`, `post_as text enum not null`, `manifest_version int not null`, `workflow_template_version int not null`, `runner_version text not null` (E4), `installed_config jsonb not null` (snapshot: provider, model, system_prompt sha256, strategy, ci_fail_on, skills [{id, slug, version}], which are also the exported skill versions used for the AC-142 conflict check; memory excluded, AC-71/AC-120), `install_mode text enum('pr','zip')`, `state text enum('pending','active','pr_closed') not null`, `pr_url`, `pr_number int`, `branch`, `activated_at timestamptz null`, `last_checked_at`, `last_success_at`, `check_state text not null default 'never'`, `next_check_at`, `updated_at`. Unique `(workspace_id, repo_id, agent_id)` and unique `(workspace_id, repo_id, agent_slug)` (A2: several agents per repo, no slug collision). The workflow path is derived from `agent_slug` and not stored.
- `ci_runs`: keep `id, ci_installation_id (FK set null), pr_number, ran_at, status, findings_count, cost_usd, github_url (= run_url), source`. Add `workspace_id` (not null FK), `repo_id` (FK repos cascade), `repo_full_name`, `agent_id uuid null` (FK agents set null), `agent_run_id uuid null unique` (FK agent_runs set null), `github_run_id bigint not null`, `run_attempt int not null`, `head_sha text`, `verdict text null`, `reject_reason text null`, `conclusion text null` (GitHub run conclusion, E1–E3), `runner_version text null` (E4), `counts jsonb`, `findings jsonb`, `duration_ms int`, `job_url text`, `created_at`. `status` values: `succeeded|gate_failed|rejected` (AC-113: accepted = succeeded/gate_failed by `gate_triggered`; `rejected` = an AC-111 notice, incl. `no_artifact`). Unique `(repo_id, github_run_id, run_attempt)` (AC-74). Index `(workspace_id, ran_at desc)`. `ci_installation_id` is `ON DELETE SET NULL` and the run keeps its own `agent_id`, `repo_id`, `repo_full_name`, so removing an installation keeps its runs (AC-141). No retention job or cascade from installations deletes runs (AC-138).
- **D-storage (resolves the spec's Open question "How do the existing CI installation and CI run storage relate to agent runs with source `ci`?"):** each accepted artifact gives exactly one `agent_runs` row (`source 'ci'`, `pr_id` NULL) + one `run_traces` row + one `ci_runs` row linked 1:1 through `ci_runs.agent_run_id`, written in one transaction. Notices (rejected / no artifact) are `ci_runs` rows only, with no agent run. `ci_installations` is the studio's installation record. The main session closes the spec's open question with this paragraph in wave 5.
- `schema.ts` triple-edit rule only if a new file is added (`server/INSIGHTS.md:16`); `ci.ts` is already wired. `db/rows.ts` gets row types if the convention requires them.

#### 2.3 reviewer-core (pure)
- `src/secrets/scan.ts`: `scanSecrets(text: string, opts: { mode: 'full' | 'prefix_only' }): SecretMatch[]` with `{ line: number; kind: SecretMatchKind }`; no value is ever returned. `SecretMatchKind` holds exactly the six `SecretKind` values. Rules: PEM `-----BEGIN [A-Z ]*PRIVATE KEY-----`; `sk-` (incl. `sk-or-v1-`, `sk-ant-`) followed by ≥20 `[A-Za-z0-9_-]`; `gh[pousr]_[A-Za-z0-9]{36,}` and `github_pat_[A-Za-z0-9_]{22,}` → `github_token`; `AKIA[0-9A-Z]{16}`; `xox[abprs]-`. Full mode only: `high_entropy_assignment` = name matching `(secret|token|passw(or)?d|api[_-]?key|private[_-]?key|access[_-]?key|client[_-]?secret)` followed by `:`/`=`, then a value of ≥20 chars `[A-Za-z0-9+/=_\-.]` with Shannon entropy ≥ `ENTROPY_THRESHOLD` (3.5, exported constant). `${{ secrets.X }}` references and the literal placeholder words are excluded. `scanJsonSecrets(value: unknown): { path: string; kind }[]` walks the JSON and returns field paths (AC-109).
- `src/diff/parse-unified-diff.ts` (recommended option, finding 19e; *to confirm by user*): the single shared parser. Base it on the runner's fixed version (`agent-runner/src/diff.ts:63-135`: drops the trailing empty element) rather than the server's (`server/src/adapters/git/diff-parser.ts:14-79`, which has the phantom-line bug), and also skip `\ No newline at end of file` lines. Port the runner's `diff.test.ts` parser cases into `reviewer-core/test/parse-unified-diff.test.ts` and add a server-format fixture. Export it from the package index. `server/src/adapters/git/diff-parser.ts` becomes a re-export (`export { parseUnifiedDiff } from '@devdigest/reviewer-core'`) so existing callers (`reviews/diff-loader.ts`) are unchanged. The runner's switch to the shared parser is done in T8 (wave 2), not here, to keep globs disjoint. `stripIgnoredFiles` stays in the runner. If the user picks "keep two parsers", T3 drops this bullet and T8 keeps `agent-runner/src/diff.ts`.
- `src/output/severity-counts.ts`: `countBySeverity(findings): Record<Severity, number>`.
- `prompt.ts`: memory block → `## Relevant memory\n${wrapUntrusted('memory', …)}`. With no memory the output is byte-identical (the existing `test/prompt.test.ts` baseline must still pass). `wrapUntrusted` neutralises `</untrusted>` case- and whitespace-insensitively (same rewrite as `renderProjectContextSection`, `reviewer-core/INSIGHTS.md:6`). Inputs without such variants stay byte-identical.

#### 2.4 Server module `modules/ci-export` (template: `modules/brief`, `modules/eval`)
- `types.ts`: ports `CiExportStore` (repository), `RunnerBundleSource { read(): Promise<{ indexJs: string; packageJson: string }> }`, `GetGitHub = () => Promise<GitHubClient>`; domain types `ExportAgent`, `ExportSkill`, `InstalledConfig`.
- Pure files:
  - `generate.ts`: `buildManifest` (path `ciManifestPath(slug)`), `buildSkillFiles` (slug collision among this agent's skills → `-2`, `-3`; files under `.devdigest/skills/` are shared by path across agents, see A2), `buildMemoryFile` (shared `CI_MEMORY_PATH`) (JSONL with keys exactly `kind, content, confidence`), `applyMemoryCap(entries)` (sort confidence desc, then created_at desc; ≤500 entries and ≤256 KB of serialized lines; returns `{entries, omitted_count, total_count}`, decision 6), `buildFileSet(...)`, `exportedConfigOf(agent, skills)`, `isOutdated(snapshot, current)` (AC-71).
  - `workflow.ts`: `renderWorkflow({ slug, agentName, triggers, postAs, templateVersion })` for the file `ciWorkflowPath(slug)`. The agent name enters YAML only as a scalar serialized by `yaml` (quoted, newlines and control characters stripped, capped at 80 chars), never as raw text and never inside `run:`. It also returns constants `CHECKOUT_SHA`, `UPLOAD_ARTIFACT_SHA` (with `# vX.Y.Z` comments) and `WORKFLOW_TEMPLATE_VERSION = 1`.
  - `policy.ts`: `checkWorkflow(text) → { yaml_error, violations }` using `yaml` `parseDocument` with line positions (D9).
  - `pr-body.ts`: file list plus the `OPENROUTER_API_KEY` instruction (AC-47).
  - `branch.ts`: candidate names `devdigest/ci`, `devdigest/ci-2` … up to `-50` (AC-45).
  - `scan.ts`: runs `scanSecrets` per file (`prefix_only` for `kind === 'runner'`, AC-123) and maps to `SecretFinding` with the file path.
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
      # E1–E3 fork guard: fork PRs get no secrets; skip the job instead of failing it
      if: github.event.pull_request.head.repo.full_name == github.repository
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
          # E1–E3 install guard: on the install PR the base branch has neither runner nor manifest yet
          run: |
            if [ ! -f .devdigest/runner/index.js ] || [ ! -f ".devdigest/agents/${DEVDIGEST_AGENT}.yaml" ]; then
              echo "DevDigest is not installed on the base branch yet"
              exit 0
            fi
            node .devdigest/runner/index.js
        - uses: actions/upload-artifact@<40-hex>   # vX.Y.Z
          if: always()
          with:
            name: devdigest-result-${{ github.run_attempt }}
            path: devdigest-result.json
            if-no-files-found: ignore
  ```
  - `run:` contains no `${{` at all; the slug is read from the step's own `env` (`$DEVDIGEST_AGENT`). Event data reaches the runner only through `GITHUB_EVENT_PATH` and the API (AC-39).
  - The artifact name needs no slug because artifacts are scoped to their own workflow run.
  - `upload-artifact` runs with `if: always()`, so an artifact already written before a failed post is still uploaded (E1–E3). After any other hard failure no file exists, and `if-no-files-found: ignore` keeps the step green.
  - The job's exit code is the runner's: 0 or 1 by gate, and 1 on any hard failure. A skipped fork job and the install guard both exit 0.
- File set for one install (A2):
  - per agent: `ciWorkflowPath(slug)`, `ciManifestPath(slug)`, the agent's `.devdigest/skills/<skill-slug>.md` files;
  - shared by all agents in the repo: `.devdigest/runner/index.js`, `.devdigest/runner/package.json` (copied from `agent-runner/dist/package.json`, written by T8's build; it pins `"type"` to the format ncc actually emitted, so `node .devdigest/runner/index.js` works the same on Node 20 and 22 without relying on module syntax detection), `.devdigest/memory.jsonl`.
  
  The install commit always carries the full set. A shared file that differs on the default branch is updated by the PR; an identical one produces no change. Another agent's workflow or manifest is never touched.
- Policy rules (D9). Each is a `violation` that blocks Install:
  - `on` contains `pull_request_target` → `pull_request_target`; any other trigger key → `extra_trigger`.
  - Top-level `permissions` missing, or any scope other than `contents: read` / `pull-requests: write` / `none`, or any job-level `permissions` → `permissions`.
  - Every `uses:` must be `actions/checkout@<40-hex>` or `actions/upload-artifact@<40-hex>`; a tag or branch gives `unpinned_action`, any other owner/action gives `third_party_action`.
  - Any `run:` containing `${{` → `expression_in_run`.
  - The `review` job's `if:` missing or not exactly `github.event.pull_request.head.repo.full_name == github.repository` (whitespace-normalized) → `fork_guard` (E1–E3).
- `repository.ts`: reads agent (workspace-scoped, incl. version), enabled skills in `agent_skills.order` with versions (same rule as `skills/repository.ts:247-268`; own query, onion), repo-scoped memory `scope = 'repo'` for the repo (`schema/knowledge.ts:8-29`), repos of the workspace; installation upsert/get/delete/list-by-agent with latest run (join `ci_runs`, status ≠ rejected); `findInstallation(ws, repoId, agentId)` (update path); `findBySlug(ws, repoId, slug)` (collision check); `listOtherAgentsInRepo(ws, repoId, agentId)`. The insert maps the unique violation on `(workspace_id, repo_id, agent_slug)` to `ci_slug_taken` (race-safe), checking `constraint_name` (`server/INSIGHTS.md:25`).
- `service.ts` `CiExportService({ store, bundle, github: GetGitHub, clock })`. No LLM dep (AC-79).
  - Slug resolution (AC-134, AC-131, AC-132):
    - When this agent already has an installation in the repo, use the stored `agent_slug` and the update path. `existing_installation_id` is set, and triggers/post_as default to the stored ones.
    - Otherwise use `slugify(agent.name)` (fallback `agent`), validated by `CI_SLUG_RE`.
    - If another agent's installation in the repo holds that slug → 409 `ci_slug_taken {agent_id, agent_name}`.
  - Shared skill versions (AC-142): for each other installation in the repo, compare its snapshot `installed_config.skills` with this export's skills by slug. The same slug with a different version is a conflict.
    - Preview returns the conflicts in `skill_conflicts`.
    - install/zip → 409 `ci_skill_version_conflict {agent_id, agent_name, skill_slug, installed_version, exported_version}`, raised before any GitHub write.
    - Skills exported by only one agent never conflict.
  - `preview(ws, agentId, input)`, in order:
    1. agent + repo (404 if foreign);
    2. runner bundle read (AC-135: 503 before anything else);
    3. slug resolution (409 on collision);
    4. `provider_supported` (AC-126);
    5. `other_agents_in_repo` (AC-101);
    6. `skill_conflicts` (AC-142);
    7. files (memory from input or studio + cap) → `AgentManifest.parse` of the generated manifest object (AC-13) → workflow from input or rendered → `checkWorkflow` → scan → `open_pr_blocked` (`no_token` when `github()` throws `ConfigError`, `too_many_files` when >20) → `existing_pr` (pending installation for this agent+repo whose PR `getPullRequest` reports open; GitHub errors → null).
  - `installPr(ws, agentId, input)`, in order:
    1. Re-run everything from preview server-side (AC-26). Errors:
       - 503 `ci_runner_bundle_missing` (AC-135);
       - 422 `ci_secret_findings {findings}` (AC-26, AC-123);
       - 422 `ci_workflow_policy {violations}` (AC-125);
       - 422 `ci_workflow_invalid_yaml {yaml_error}`;
       - 422 `ci_provider_unsupported` (AC-127);
       - 409 `ci_slug_taken` (AC-132);
       - 409 `ci_skill_version_conflict` (AC-142);
       - 422 `ci_too_many_files`.
    2. `github()`: `ConfigError` → 422 `ci_no_token`.
    3. `getRepoInfo`.
    4. AC-46: if `existing_pr` and `!confirm_new_pr` → 409 `ci_open_pr_exists {pr_url}`.
    5. First free branch (AC-45). On `BranchExistsError` race, retry the next name once.
    6. `createBranchWithFiles` from the default branch.
    7. Open PR `CI_PR_TITLE` against `defaultBranch` with `pr-body`. Failure after the branch exists → 502 `ci_pr_open_failed {branch, message}` and **no installation** (AC-51).
    8. Upsert the installation, keyed by `(workspace, repo, agent)`: state `pending`, snapshot, versions, `github_repo_id`, `pr_url/number`, `branch`, `install_mode 'pr'`. A second install of the same agent in the same repo (with or without `installation_id`) rewrites the same row (AC-87, A2). An `installation_id` that belongs to another agent or repo → 404.
  - `exportZip(ws, agentId, input)`: same validation (no file cap, no token needed) → `zipSync` → upsert the installation with state `active` immediately (AC-140), `activated_at = now`, `install_mode 'zip'`, `github_repo_id` from `getRepoInfo` when a token exists (errors ignored) → returns `{ bytes, filename: 'devdigest-ci-<slug>.zip' }`.
  - `listInstallations(ws, agentId)`: rows (with `state`, so the client counts only `active` for the AC-139 badge) plus `outdated` (current `exportedConfigOf` vs snapshot, AC-71) plus `latest_run` plus `check`.
  - `removeInstallation(ws, id)`: deletes the studio row only, with no GitHub call (AC-119). Its `ci_runs` keep their data through `ON DELETE SET NULL` (AC-141).
- Logging: counts only, plus file and line for findings, never contents or values (AC-27).
- `routes.ts` (per-route `rateLimit`):
  - `GET /agents/:id/ci/installations` → `CiInstallationList`
  - `POST /agents/:id/ci/preview` → `CiPreview`
  - `POST /agents/:id/ci/install` → 201 `CiInstallResult`
  - `POST /agents/:id/ci/zip` → 200 `application/zip` with `content-disposition`
  - `DELETE /ci/installations/:id` → 204

  Body ≤ 1 MB fits the global limit (workflow 64 KB + memory ≤ 256 KB + JSON overhead); no per-route `bodyLimit` is needed. Wiring block: `new CiExportService({ store: new CiExportRepository(c.db), bundle: c.runnerBundle, github: () => c.github(), clock: () => new Date() })`.
- Runner bundle:
  - New `src/adapters/runner-bundle/fs.ts`: `FsRunnerBundleSource(dir)` reads the directory `AGENT_RUNNER_DIST_DIR`. Default: `<server root>/../agent-runner/dist`, resolved in `platform/config.ts`.
  - `RunnerBundleSource.read()` returns `{ indexJs: string; packageJson: string }` from `dist/index.js` and `dist/package.json`, mapped to `CI_RUNNER_PATH` / `CI_RUNNER_PKG_PATH`.
  - It also returns `runnerVersion = <dist/package.json version>+<first 12 hex of sha256(index.js)>`. That is the same string the runner computes at runtime (E4), and it is stored on the installation as `runner_version`.
  - **Missing bundle (E4):** a missing or empty `index.js`/`package.json` throws a new `RunnerBundleMissingError` (`AppError` code `ci_runner_bundle_missing`, **503**). Its message is "Runner bundle not built: run `cd agent-runner && pnpm build`" (no file contents, path relative to the repo).
    - Preview, install and zip read the bundle **first**, before any GitHub call or DB write, so nothing is created.
    - The client shows the message with a Retry.
    - `Container.runnerBundle` is a memoized getter with `overrides.runnerBundle`. It must not cache a "missing" result, so a later build is picked up without a restart.
  - The bundle is built by the agent-runner package (pnpm + `@vercel/ncc`) and is **not committed** (E4). The server never builds it.
    - `scripts/dev.sh` and `scripts/e2e.sh` build it: `npm ci` in reviewer-core, then `pnpm install --frozen-lockfile` in server and agent-runner, then `pnpm build` in agent-runner.
    - Unit tests use a fixture `RunnerBundleSource`.
    - Only the IT lane and e2e read the real `dist/`, so those CI jobs build it first.

#### 2.5 Server module `modules/ci-runs`
- Pure:
  - `validate.ts`: `validateArtifact({ rawJson, sizeBytes, run, installation }) → { ok: true, artifact } | { ok: false, reason: CiRejectReason }`, in this order: size → `scanSecrets(rawJson, 'full')` → JSON parse + `CiResultArtifact.safeParse` → workflow (`run.path === ciWorkflowPath(installation.agent_slug)` and `artifact.workflow_ref` contains that path; another agent's workflow in the same repo → `workflow_mismatch`) → repository id → `head_sha === run.headSha` → `agent_slug === installation.agent_slug` → run id and attempt.
  - `mapping.ts`: artifact → agent run values (`source: 'ci'`, `prId: null`, `status: 'done'` (every artifact is a completed review, E1–E3), `costUsd` null stays null, `blockers` from counts vs `artifact.ci_fail_on`); `ci_runs.status = gate_triggered ? 'gate_failed' : 'succeeded'`; and `RunTrace` with `config.source = 'ci'`, `ci: CiTraceInfo`, empty prompt assembly/log; it must pass `RunTrace.parse`.
  - `backoff.ts`: `nextAllowed(now, state)`.
- `repository.ts`: list installations (workspace), update check columns, `existingRunKeys(repoId, runIds)`, `insertAccepted(…)` (**one transaction**: `agent_runs` + `run_traces` + `ci_runs`; on `23505` of the unique key → skip, using `isUniqueViolation`-style `err.cause.code` handling, `server/INSIGHTS.md:47`), `insertRejected(…)`, `listRuns(ws, {agentId, limit})` (join agents for the name, `pull_requests` on `(repo_id, number)` for `studio_pr_id`), `listNotices`.
- `service.ts` `CiRunsService({ store, github: GetGitHub, clock })`. In-memory `hostBackoffUntil` and a single-flight promise per workspace (cleared in `.finally`, `server/INSIGHTS.md:21`). No LLM dep (AC-79).
  - `sync(ws, { force })`:
    1. No `pending` or `active` installations → return without any GitHub call. `pr_closed` installations are never checked (AC-118).
    2. `github()` `ConfigError` → every installation gets `check_state = no_token` (AC-78).
    3. Host backoff active → return the current status (AC-77).
    4. Group installations by repo (A2: a repo can hold several). All installations of a repo are checked together in one pass. Skip the repo when `!force && max(last_checked_at of its installations) + 60 s > now` (AC-115, per repository).
    5. `pending` → `getPullRequest(pr_number)` only, with no run listing (AC-116): merged → `active` with `activated_at = merged_at` (AC-117); closed unmerged → `pr_closed` (AC-118).
    6. `active` (PR-merged, or zip-installed and active immediately, AC-140) → backfill `github_repo_id` if null → `listWorkflowRuns(ciWorkflowPath(installation.agent_slug), createdFrom: activated_at)`. Only runs created after activation are listed, so the install PR's own run never appears (AC-117). There is one call per installation, inside the repo's pass.
       - **Fork runs are skipped:** `headRepoFullName !== repo full name`, or `conclusion === 'skipped'`. No record and no notice (AC-112).
       - For every remaining run, check attempts `1..runAttempt` not yet stored (`getWorkflowRunAttempt` for earlier ones; each attempt is its own entry, AC-137).
       - Look for artifact `devdigest-result-<attempt>`:
         - missing or expired → notice `no_artifact` with the run's `conclusion` (failure, cancelled…), PR number and run link, and no agent run (AC-111). This is how hard failures (AC-103) and post failures without upload surface.
         - `sizeInBytes > CI_MAX_ARTIFACT_BYTES` → `too_large` without download; `sizeInBytes > CI_MAX_ARTIFACT_BYTES` → `too_large` without download) → `downloadArtifactZip` → `unzipSync` with a `filter` that admits only `CI_RESULT_FILE` with `originalSize ≤ 5 MB` → validate → `listRunAttemptJobs` (first job `htmlUrl`) → insert.
    7. Errors: `RateLimitError` → `hostBackoffUntil = reset_at`, `check_state = rate_limited`, `next_check_at = reset_at`, stop all further requests. `ExternalServiceError` → `github_unavailable` with `next_check_at = now + 60 s`. `GitHubAccessError` → `no_access` for that repo only. Success → `ok` and `last_success_at`.
  - `listRuns(ws, query)` → `CiRunsResponse`: accepted runs and notices, newest first, each attempt separate (AC-113, AC-137).
    - With `agent_id`, both runs and notices are filtered by `ci_runs.agent_id` (CI tab, AC-143).
    - Runs whose installation was removed are still returned: no join requires the installation (AC-141).
    - Nothing deletes runs (AC-138).
    - The installations come from the same repository with `outdated` omitted (`false`); the CI tab uses `ci-export` for outdated.
- `routes.ts`: `POST /ci/sync` → `CiSyncResult`; `GET /ci/runs` → `CiRunsResponse`. Registration in `modules/index.ts` is done by T11 (wave 3) to keep wave-2 globs disjoint.
- Seed (`db/seed-ci.ts` data + `seed.ts` logic, outside `if (!pr)`, idempotent through the unique keys): one `active` zip installation of Security Reviewer on `acme/payments-api` (github_repo_id 1001, slug `security-reviewer`, workflow `.github/workflows/devdigest-review-security-reviewer.yml`). Two accepted runs on PR #482: attempt 1 `blocked` (gate reached) with 2 CRITICAL findings and `$0.03`; then `passed` with cost null (AC-82 "unknown"). Two notices: `credential` and `no_artifact` with conclusion `failure`. Runs use fixed `ran_at`; agent_runs `pr_id` null.

#### 2.6 Extend the existing `agent-runner/` package (commit 65611aa) to meet SPEC-04
The package's own choices stay: **pnpm** (`pnpm-lock.yaml`; dependency changes only via `pnpm add/remove`), **`@vercel/ncc`** (`pnpm build` = `ncc build … -o dist`), ESM sources, `yaml` + `zod ^3`, tsconfig/vitest aliases to `reviewer-core/src` and `server/src/vendor/shared`, the fetch-based GitHub client, `runCi` with injected deps, and colocated `src/*.test.ts`. No esbuild, no npm, no new package scaffolding. `openai` keeps being resolved from `reviewer-core/node_modules` and `zod` for shared contracts from `server/node_modules`, which is how the package builds today (`agent-runner/insights/INSIGHTS.md:10,14`). Building therefore needs `npm ci` in reviewer-core and `pnpm install --frozen-lockfile` in server and agent-runner.

**Already satisfied under E1–E3, kept unchanged:**
- base-dir reading (`index.ts:31`);
- manifest validation before the model (`run.ts:93`);
- the hard-fail catch-all (no post, no artifact, exit 1; `run.ts:167-172`);
- grounding through `reviewPullRequest`;
- the gate exit `triggered ? 1 : 0` (`run.ts:161`);
- `toReviewPayload` + APPROVE→COMMENT downgrade + body-only retry on 422 (`github.ts:70,85-87`);
- `pr_comment`/`none` (`run.ts:152-157`);
- the artifact written before posting, so a post failure leaves it on disk and exits 1 (`run.ts:149-156`);
- `DEVDIGEST_POST_AS` (`index.ts:25-33`).

These only get regression tests where the spec references them.

What T8 adds:

| Requirement | Exists today (`agent-runner/src`) | T8 change |
|---|---|---|
| Manifest selection by `DEVDIGEST_AGENT` (AC-130, AC-54) | `findManifestPath` demands exactly one `agents/*.yaml` (`manifest.ts:24-46`) | Read `ciManifestPath(DEVDIGEST_AGENT)`. The slug is validated with `CI_SLUG_RE` (no traversal); an empty or invalid value is a hard failure. Never list other manifests. Switch to the new `AgentManifest` (T1) and `skills[].slug`. Test: with two manifests present, only its own is read |
| Empty-key pre-check (AC-105, AC-103) | Provider built with `''` and fails only at call time (`index.ts:39`) | Empty `OPENROUTER_API_KEY` → hard failure **before** building the provider or making any model call (log "OPENROUTER_API_KEY is not set", exit 1, no post, no artifact). Test: the provider factory is never called |
| AC-58 title fencing + memory | **Title in `task` unfenced** (`run.ts:126`); memory not read | The title goes inside `prDescription` only (fenced, with the engine's 4000-char cap); task = `Review pull request #<n>`. Read the shared `.devdigest/memory.jsonl` (`CiMemoryEntry` per line; a missing file means no memory; a bad line is a hard failure) → `memory` (fenced by T3). Test via the fake provider's received messages |
| Artifact schema with findings + versions (AC-108, AC-98, decision 7) | OLD schema: counts, agent **name**, `version: '1'` (`artifact.ts:6,32-44`) | New `CiResultArtifact` (T1): slug, manifest/template/runner version, model, skills with versions, `ci_fail_on`, `gate_triggered`, repository id/name, PR number, head SHA, workflow ref, run id + attempt, verdict, counts, `findings[]`, cost (null when unknown), tokens, duration. `.parse` before writing. Context comes from the event payload (head SHA) and `GITHUB_REPOSITORY_ID`, `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT`, `GITHUB_WORKFLOW_REF`, `DEVDIGEST_WORKFLOW_TEMPLATE_VERSION`; a missing value is a hard failure (context failure) |
| Artifact credential scan (AC-109) | none | `scanJsonSecrets` (T3) on the built artifact **before** writing. A hit → do not write (delete any existing file), do not post, log field paths only, exit 1 |
| Posted body never reproduces credentials (AC-96) | none | Append a fixed CI rule to the system prompt (refer to credentials by file:line, never the value). `scanSecrets` on the review/comment body before posting; a hit → hard failure (no post, no artifact, exit 1) |
| Runner version (AC-136) | `RUNNER_VERSION = '1'` (`artifact.ts:6`) | `runnerVersion()` = `package.json` version (bump to `1.0.0`; imported JSON, inlined by ncc) + `+` + the first 12 hex of sha256 of the runner's own bundle file, read at runtime from its own path. In tests (unbundled) the hash comes from an injected reader. Written to the artifact |
| Backward-compatible manifest (AC-133) | — | Accept every manifest `schema_version` it ever supported (today `1`); a pinned v1 manifest fixture must keep parsing |
| Shared diff parser (decision E5, no AC) | Own `parseUnifiedDiff` (`diff.ts:63-135`) | Import the parser from `@devdigest/reviewer-core` and delete the local one; keep `stripIgnoredFiles` (`diff.ts:21-45`) and its tests |
| Entry and module format (finding 19c) | `isDirectRun` guard on `import.meta.url` (`index.ts:65-68`) | Add `src/cli.ts`, which calls `main()` unconditionally, as the ncc entry; `index.ts` keeps exports for tests. The build writes `dist/package.json` `{ "type": <emitted format>, "version": <package version> }` (check for top-level `import`/`export` vs `__nccwpck_require__`/`module.exports`). **Smoke:** copy `dist/index.js` + `dist/package.json` into an empty temp dir and run `node index.js` with no env → it must print `[agent-runner] FAILED: …` and exit 1, proving it executes and is not a silent no-op |
| Docs (D-docs) | Stale refs to `server/src/modules/ci/*`, AC-20…AC-36 of another spec, missing `insights/gotchas.md`, `pnpm install` in reviewer-core | Update `CLAUDE.md`/`README.md` to SPEC-04, the real modules (`server/src/modules/ci-export`, `ci-runs`), the env table (`DEVDIGEST_AGENT`, template version), the shared-runner note, the "bundle not committed, built by dev/e2e scripts" note and `npm ci` for reviewer-core; drop the `gotchas.md` reference. Append to `insights/INSIGHTS.md` without rewriting older entries. Also fix the stale `server/src/modules/ci/*` comments in `index.ts:5`, `manifest.ts:10`, `context.ts:9` |

- Outcome table (AC-102 to AC-109, spec E1/E2):

| Case | model call | post | artifact | exit |
|---|---|---|---|---|
| fork PR | — (job skipped by the workflow `if:`) | no | none | job skipped |
| runner or manifest absent on base (install PR) | — (workflow guard) | no | none | 0 |
| invalid manifest / missing skill / bad memory line / context failure | no | no | none | 1 |
| `OPENROUTER_API_KEY` empty | no | no | none | 1 |
| diff fetch failure / model or provider failure (AC-103) | no / yes | no | none | 1 (also for `never`) |
| credential in artifact or post body | yes | no | none (deleted) | 1 |
| success | 1 review | per post_as | written | 1 iff the gate triggered (`never` → 0) |
| post fails after the artifact was written | yes | failed | on disk, uploaded (`if: always()`) | 1 |

The studio turns every row without an uploaded artifact into a `no_artifact` notice carrying the run's GitHub conclusion.

#### 2.7 Client
- `lib/api.ts`: `getCiInstallations(agentId)`, `previewCi(agentId, body)`, `installCi(agentId, body)`, `downloadCiZip(agentId, body)` via a new `apiFetchBlob` (same error parsing as `apiFetch`), `deleteCiInstallation(id)`, `getCiRuns(query)`, `syncCi(body)`.
- `lib/hooks/ci.ts` (registered in the `hooks/index.ts` barrel):
  - `useAgentCiInstallations(agentId)` → `["ci","installations",agentId]`
  - `useCiRuns(agentId?)` → `["ci","runs",agentId ?? "all"]`
  - `useCiPreview(agentId, input, enabled)` → `["ci","preview",agentId,input]`; keepPreviousData; `refetchOnWindowFocus: true` (AC-25 "returns to the wizard")
  - `useInstallCi`, `useDownloadCiZip`, `useDeleteCiInstallation` (invalidate `["ci"]`)
  - `useCiSync()` (mutation, Refresh)
  - `useCiAutoSync()` → `useQuery(["ci","sync"], () => api.syncCi({}), { refetchInterval: CI_SYNC_INTERVAL_MS })`; invalidates `["ci","runs"]` and `["ci","installations"]` when `ingested > 0` or a state changed (D-sync; AC-115, AC-116: the interval pauses when the tab is hidden)
- `lib/ci.ts` (pure): outcome/check-state/reject-reason/conclusion → i18n keys; `costLabel`; `apiErrorText(t, err)` for CI error codes, incl. `ci_runner_bundle_missing` (E4: "The CI runner is not built yet. Run `cd agent-runner && pnpm build` and retry."); `relativeTime` through `useFormatter` in components.
- `components/ci-auto-sync/CiAutoSync.tsx` (renders null) mounted once inside `QueryClientProvider` in `lib/providers.tsx`.
- `components/ci-runs-table/CiRunsTable.tsx` (shared by `/ci-runs` and the CI tab; prop `showAgent`): columns repository, PR (studio link `/repos/:repoId/pulls/:number` when `studio_pr_id`, else GitHub `pr_github_url`, `target="_blank" rel="noopener noreferrer"`), agent, status (AC-113: "succeeded" / "gate failed", text + colour, AC-93), verdict, findings, cost (`unknown` or `formatUsd`), duration, job link, attempt label "attempt N" (AC-137). Notices of AC-111 are interleaved by time and labelled with their GitHub run conclusion. A row expander lists `findings` as plain text.
- `app/ci-runs/page.tsx` (thin server page) + `_components/CiRunsView/`: Refresh, check-status banner per repo (`GitHub unavailable`, `rate limited, next check at <time>` + last success, `no token`, `no access`), notices list (repo, agent, PR, run link, reason; for `no_artifact` also the GitHub conclusion, e.g. "No result: run failure" / "skipped", E1–E3), empty state (no installations → how to export, AC-84), "No CI runs yet" (AC-95), loading (`role="status"` wrapper), error + own Retry button (AC-92; `ErrorState`'s English Retry is not used).
- `vendor/ui/nav.ts` (approved exception, spec Assumptions; AC-83): new group `GLOBAL` with `{ key: "ci-runs", icon: <existing IconName, e.g. "Activity"/"PlayCircle" if present in icons.tsx>, href: "/ci-runs", gKey: "r" }` and a `g r` SHORTCUTS row. `nav-skills.test.ts` asserts the group and unique gKeys. `shell.json` `nav.ci-runs` = "CI Runs" and group label "Global".
- Agent editor:
  - Tab `ci` after `evals` (`AgentEditor/constants.ts:11-16`, `AgentEditor.tsx:17-28`).
  - `_components/CiTab/`: header "CI deployment", badge "Active in N repos" (ICU plural; N counts only `state === 'active'`, so pending and "PR closed" are excluded, AC-139), Update CI config (disabled + hint when nothing is outdated, AC-88; picker when several are outdated, AC-87), Add to CI, Fail CI on segmented control (radio group with `role="radiogroup"`, `useUpdateAgent`, AC-86), installation rows (repo, "GitHub Actions" chip as a `span`, workflow file name `devdigest-review-<slug>.yml`, `v<manifest>·t<template>` and runner version, latest run status (succeeded / gate failed) + relative time or "no runs yet", outdated text badge, state pending/PR closed with link, check reason, Remove with confirm), dashed "+ Add repository" row, empty state (AC-85), run history via `CiRunsTable showAgent={false}` including this agent's notices (AC-143), Refresh. Opening the wizard from a row or from Update prefills the repository (AC-121); Update shows the "manual workflow edits from the previous install are lost" warning on Preview (AC-120).
  - `_components/ExportCiWizard/` inside CiTab: `FocusTrapModal`, `ExportWizardSteps` plus a local `aria-current="step"` list (AC-90); a `useReducer` state machine in `hooks/useWizardState.ts` (step, repoId, triggers, postAs, workflowText|null (null = generated), workflowEdited, memoryEntries (with client ids, `client/INSIGHTS.md:88`), memoryEdited, installMode, confirmNewPr).
  - Steps: `TargetStep` (4 cards as `radio` buttons, 3 disabled with "soon"; repo select from `useRepos`; a repo where this agent is already installed shows "Installed: continuing updates it" (A2 update path); a `ci_slug_taken` 409 shows "Another agent (<name>) already uses the name <slug> in this repository; rename one agent"; a `ci_provider_unsupported` / `provider_supported: false` shows the OpenRouter-only error (A1)), `PreviewStep` (file list buttons, content pane; the workflow file is shown under its per-agent name with the "editable" badge; memory entry list with edit/remove; warnings, plus a shared-memory warning naming `other_agents_in_repo` when non-empty (AC-101); `skill_conflicts` listed with the other agent and skill, Install disabled (AC-142); secret findings with where-to-fix; YAML error with line; policy violations), `ConfigureStep` (trigger toggles, ≥1 rule, Secrets expected table with status "unknown", Post results as radios, info box; changing an option after edits → confirm dialog, AC-20), `InstallStep` (two option cards, hints for no token / >20 files / permissions (AC-97), existing-PR prompt, Install, PR link or branch + error, zip download).
  - Close (X/Esc/Cancel) asks for confirmation when edited (AC-89).
  - Preview is debounced (400 ms) on edits.
  - `ConfigTab` re-syncs its local `ci_fail_on` when `agent.ci_fail_on` changes (fix at `ConfigTab.tsx:29-39`).
- i18n: `messages/en/ci.json` (extend `runs`, `exportWizard`, `ciTab`; add `errors`, `status`, `check`, `reject`, `secrets`, `policy`, `memory`, `failOn`, `zip`), `agents.json` `editor.tabs.ci` (exists).

### 3. Tasks

| id | owner | owned file globs | depends_on | covers (AC ids) | skills_applied | acceptance checks |
|---|---|---|---|---|---|---|
| T1 | backend | `server/src/vendor/shared/contracts/ci.ts`, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/index.ts`, `server/test/ci-contracts.test.ts` | — | AC-8, AC-12, AC-13, AC-14, AC-73, AC-98, AC-99 (paths), AC-108, AC-136 (schema level) | zod, typescript-expert, onion-architecture | §2.1 shapes; no `.default()`; old CI section removed; tests parse a valid manifest/artifact and reject: target `circle`, unknown key (strict; incl. a legacy `status`/`reason` key, E1–E3), cost `-1`, bad sha, missing slug, slug `../x`, `runner_version` without `+<12 hex>` (E4); `ciWorkflowPath('security-reviewer') === '.github/workflows/devdigest-review-security-reviewer.yml'`; parity: server `ci.ts` byte-equals client `ci.ts` (skip with a message if the client file is absent, so the wave can land in any order). `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T2 | ui | `client/src/vendor/shared/contracts/ci.ts`, `client/src/vendor/shared/contracts/eval-ci.ts`, `client/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/index.ts` | — | AC-8, AC-94 (types for UI) | zod, frontend-architecture | `ci.ts` text identical to §2.1 (main session diffs after wave 1); `RunTrace.ci` added identically; client CI section of `eval-ci.ts` removed. `cd client && ./node_modules/.bin/tsc --noEmit` (ignore `.next/types` noise) `&& ./node_modules/.bin/vitest run`; `git diff --stat -- pnpm-lock.yaml` empty |
| T3 | reviewer-core | `reviewer-core/src/secrets/**`, `reviewer-core/src/diff/**`, `reviewer-core/src/output/severity-counts.ts`, `reviewer-core/src/prompt.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/secrets-scan.test.ts`, `reviewer-core/test/parse-unified-diff.test.ts`, `reviewer-core/test/severity-counts.test.ts`, `reviewer-core/test/prompt.test.ts`, `reviewer-core/README.md`, `server/src/adapters/git/diff-parser.ts` | — | AC-23, AC-24, AC-27, AC-58 (memory fencing), AC-106 (counts), AC-123 (prefix-only mode); decision E5 (shared parser, no AC by design) | onion-architecture, typescript-expert, security, zod | Scanner: each rule positive/negative, line numbers, `prefix_only` ignores entropy, `${{ secrets.X }}` not flagged, results contain no matched substring (assert `JSON.stringify(result)` lacks the fake key); `scanJsonSecrets` returns paths. E5 (confirmed): shared parser from the runner's version; trailing newline adds no phantom line; `\ No newline at end of file` not counted; runner parser cases ported; server re-export compiles and existing server tests still pass. Prompt: baseline byte-identical without memory; memory fenced; `</UNTRUSTED >` neutralised. No I/O imports. `cd reviewer-core && npm run typecheck && npm test` then `cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T4 | backend | `server/src/db/schema/ci.ts`, `server/src/db/schema.ts`, `server/src/db/rows.ts`, `server/src/db/migrations/**` | — | AC-49, AC-73, AC-74, AC-111, AC-131, AC-132, AC-138, AC-141 (storage level) | drizzle-orm-patterns, postgresql-table-design | §2.2 columns, FKs, unique `(workspace_id, repo_id, agent_id)`, `(workspace_id, repo_id, agent_slug)` (A2) and `(repo_id, github_run_id, run_attempt)`; migration generated by `pnpm db:generate --name ci_export` (never hand-edited; two-step if prompted); `pnpm typecheck`; `pnpm db:migrate` against a scratch DB if available |
| T5 | backend | `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/**`, `server/src/adapters/mocks.ts`, `server/src/platform/errors.ts`, `server/test/github-ci-port.test.ts` | — | AC-43, AC-44, AC-45, AC-50, AC-77, AC-78, AC-110, AC-112 (port level: `headRepoFullName`, `conclusion`) | onion-architecture, typescript-expert, security, fastify-best-practices | Port methods of §2.1 in domain types; Octokit impl with `withRetry`/`withTimeout`; `createBranchWithFiles` uses `createRef` only (grep shows no `updateRef`/`force` in it); error mapping (RateLimitError with `reset_at`, GitHubAccessError, GitHubPermissionError with `step`/`missing_permission`); `downloadArtifactZip` enforces `maxBytes`; `MockGitHubClient` gets configurable fakes (repo info, branches set, runs, attempts, artifacts → bytes, jobs, injectable errors per method) and records calls. Unit test against the mock behaviour + (if the adapter accepts an injected Octokit) a test that `createBranchWithFiles` never calls `updateRef`. Existing `commitFiles` unchanged. Server typecheck + unit lane |
| T6 | backend | `server/src/modules/ci-export/**`, `server/src/modules/index.ts`, `server/src/adapters/runner-bundle/**`, `server/src/platform/slug.ts`, `server/src/platform/config.ts`, `server/src/platform/container.ts`, `server/src/modules/skills/helpers.ts`, `server/.env.example`, `server/test/ci-export-*.test.ts` | T1, T3, T4, T5 | AC-8, AC-9, AC-10, AC-12, AC-13, AC-14, AC-21, AC-22, AC-23, AC-24, AC-25, AC-26, AC-27, AC-34 to AC-53, AC-71, AC-79, AC-87, AC-99, AC-100, AC-101, AC-102, AC-104, AC-107 (upload `if: always()`), AC-114 (state data), AC-119, AC-122, AC-123, AC-124, AC-125, AC-126, AC-127, AC-128, AC-129, AC-131, AC-132, AC-134, AC-135, AC-136 (server-side version), AC-139 (state data), AC-140, AC-141 (removal keeps runs), AC-142 | onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert | §2.4. Verify action SHAs: `git ls-remote --tags https://github.com/actions/checkout 'v7.0.1^{}'` and `…/upload-artifact 'v7.0.2^{}'` (if a tag is absent use the latest release tag; record tag + peeled commit SHA in `workflow.ts` comments). Unit tests (fakes, fixed clock): manifest fields & order; memory JSONL keys exactly 3; cap keeps highest confidence and reports omitted; skill slug collision; file list exact (AC-99) incl. no skill files when none; generated files contain neither fake provider key nor fake GitHub token present in a fake secrets store (AC-22); workflow: only `pull_request` + chosen types, permissions exactly two, SHAs 40-hex, `persist-credentials: false`, base-sha ref, no `${{` in `run:`, job `if:` fork guard present, run script exits 0 with "not installed" when runner or own manifest is missing on base and otherwise runs `node .devdigest/runner/index.js`, upload step `if: always()` (E1–E3); policy check flags each rule with line incl. `fork_guard` when the `if:` is removed or altered; YAML error line; the step sets `DEVDIGEST_AGENT`, `DEVDIGEST_POST_AS`, `DEVDIGEST_WORKFLOW_TEMPLATE_VERSION`; file set includes `.devdigest/runner/index.js` + `.devdigest/runner/package.json` from the injected bundle source (fake in unit tests); scan uses prefix-only for both runner files; missing bundle (E4) → preview/install/zip 503 `ci_runner_bundle_missing` naming `cd agent-runner && pnpm build`, zero GitHub calls, zero DB writes; `FsRunnerBundleSource` against a temp dir (present → files + `runner_version` `<version>+<12 hex>`; missing → error; not cached as missing); installation stores `runner_version`; install: branch picking `-2`, PR body lists files + secret hint, existing PR → 409 unless confirmed, permission error → 403 with step, PR open failure → 502 with branch and no installation row, >20 files → 422, no token → 422 `ci_no_token` and preview `open_pr_blocked: no_token`, secret in memory → 422 with file+line and no value in body or logs (capture logger), A1 non-OpenRouter agent → preview `provider_supported: false` and install/zip 422 `ci_provider_unsupported`; A2: workflow path `devdigest-review-<slug>.yml`, `name:` contains the agent name (YAML-escaped: a name with `:`/`"`/newline still yields valid YAML and passes the policy check), job `name: devdigest-<slug>`; a second agent in the same repo gets its own workflow/manifest while runner and memory paths are shared; a second install of the same agent in the same repo updates the existing row (no new row, `existing_installation_id` set); slug collision with a different agent → 409 `ci_slug_taken` with that agent's id/name (incl. unique-violation race path); zip contains same paths and the installation is `active` with `activated_at` set immediately (AC-140); outdated true after model change and false after memory change; skill conflict: other agent's snapshot has `test-coverage-nudge` v2 while this export has v3 → preview lists it, install/zip 409 `ci_skill_version_conflict` naming the agent and skill with zero GitHub calls; same version → no conflict (AC-142); remove deletes only the row, makes no GitHub call, and leaves `ci_runs` rows (AC-119, AC-141); slug stays the stored one after an agent rename (AC-134); service deps contain no LLM. Server typecheck + unit lane. Register `ciExport` in `modules/index.ts` |
| T7 | backend | `server/src/modules/ci-runs/**`, `server/src/db/seed.ts`, `server/src/db/seed-ci.ts`, `server/test/ci-runs-*.test.ts` | T1, T3, T4, T5 | AC-70, AC-73, AC-74, AC-77, AC-78, AC-79, AC-81 (data), AC-82 (null kept), AC-110, AC-111, AC-112, AC-113 (data), AC-115, AC-116, AC-117, AC-118, AC-136 (stored), AC-137, AC-138, AC-140 (checked as active), AC-141, AC-143 (agent filter), AC-144 | onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert | §2.5. Unit tests (MockGitHubClient + in-memory store fake + fixed clock): completed run without artifact → `no_artifact` notice with the GitHub `conclusion` and PR number, no agent run (AC-111); fork run (`headRepoFullName` ≠ repo) or `conclusion: skipped` → no record, no notice (AC-112); pending installation → only `getPullRequest` called, never `listWorkflowRuns` (AC-116); `pr_closed` → no call at all (AC-118); zip-installed (`active`) installation is listed for runs (AC-140); `listRuns({agent_id})` returns that agent's runs and notices (AC-143) and still returns runs whose installation row was deleted (AC-141); sync never deletes rows (AC-138); three attempts of one run → three entries (AC-137); accepted artifact → `succeeded` / `gate_failed` by `gate_triggered` (AC-113), `runner_version` stored in `ci_runs` and trace; each reject reason incl. a run of another agent's workflow file in the same repo → `workflow_mismatch`; two installations in one repo → runs listed per workflow file, both checked in one pass, one 60 s interval per repo; credential in artifact → reject, no agent run, reason has no value; dedupe (second sync inserts nothing); attempts 1..n each stored; 60 s interval skip vs `force`; rate limit → no further mock calls until reset, status `rate_limited` with `next_check_at`; unreachable → `github_unavailable`; ConfigError → `no_token`, zero GitHub calls; 403 → `no_access` for that repo only; pending→active on merge, →`pr_closed` on close; runs before `activated_at` ignored; zip > 5 MB rejected before download; trace passes `RunTrace.parse`; cost null stays null; no LLM dep. Seed idempotent (documented in `seed.ts` header). Server typecheck + unit lane. Do NOT edit `modules/index.ts` (T11 registers) |
| T8 | backend (agent-runner) | `agent-runner/**` (existing package; extend, do not re-scaffold; `dist/` stays git-ignored) | T1, T3 | AC-13 (runner), AC-27 (runner logs), AC-40 (runner), AC-54, AC-58, AC-59, AC-60, AC-62, AC-63, AC-64, AC-96, AC-98, AC-103, AC-105, AC-106, AC-107, AC-108, AC-109, AC-130, AC-133, AC-136; decision E5 (runner side); plan decision D-docs | onion-architecture, typescript-expert, zod, security, unit-testing | **Extend** `agent-runner/` per the §2.6 "What T8 adds" table (pnpm + ncc kept; keep the package's exit semantics). Update existing tests (`src/{diff,manifest,run}.test.ts`) where behaviour changes (single-manifest rule → `DEVDIGEST_AGENT`; old artifact shape); keep the hard-fail tests. Unit tests with injected fakes (no network), one per outcome-table row: empty key → provider factory never called, exit 1, no artifact; invalid manifest / missing skill / bad memory line → exit 1, nothing posted, no artifact; diff fetch failure and provider failure → exit 1 also with `ci_fail_on: never`; success → exit by gate (`never` → 0); post failure after write → artifact on disk, exit 1; credential in artifact → file absent, no post, exit 1, log has field paths only; credential in post body → no post, no artifact, exit 1. Plus: own manifest by `DEVDIGEST_AGENT` with two manifests present; slug `../x` rejected; v1 manifest fixture parses; title only inside the fenced block and task without title (fake provider messages); memory read + fenced; REQUEST_CHANGES vs COMMENT by threshold; artifact `.parse`s with `cost_usd: null` when unknown; `runnerVersion()` = package version + 12-hex hash from the injected reader; env values never in logs. Commands: `cd reviewer-core && npm ci`, `cd server && pnpm install --frozen-lockfile`, `cd agent-runner && pnpm install --frozen-lockfile && pnpm typecheck && pnpm test && pnpm build`; `git status --porcelain agent-runner/dist` empty (still ignored). Smoke: copy `dist/index.js` + `dist/package.json` into an empty temp dir, `node index.js` with no env → `[agent-runner] FAILED: …`, exit 1 (it executes; no silent no-op). `git diff --stat -- agent-runner/pnpm-lock.yaml` empty unless a dependency was added with `pnpm add` |
| T9 | ui | `client/src/lib/api.ts`, `client/src/lib/hooks/ci.ts`, `client/src/lib/hooks/ci.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/ci.ts`, `client/src/lib/ci.test.ts`, `client/src/lib/providers.tsx`, `client/src/components/ci-auto-sync/**`, `client/src/components/ci-runs-table/**`, `client/src/app/ci-runs/**`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/nav-skills.test.ts`, `client/messages/en/ci.json`, `client/messages/en/shell.json` | T2 | AC-70, AC-77, AC-78, AC-81, AC-82, AC-83, AC-84, AC-91, AC-92, AC-93, AC-94, AC-95, AC-111, AC-113, AC-115 (client poll, tab open only), AC-137, AC-144 (display) | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | §2.7. RTL (`fireEvent`, messages `{ci, shell, runs}` as needed): table columns, studio vs GitHub PR link, `unknown` cost (never `$0.00`), status text "succeeded"/"gate failed" present (AC-113), attempt label "attempt 2" (AC-137), notices with repo, PR, reason text and the GitHub conclusion + run link (AC-111, AC-144), `ci_runner_bundle_missing` error text names the build command (E4), empty states (AC-84 vs AC-95), check banners incl. "rate limited, next check at", loading `role="status"`, error + Retry refetches; hooks: keys, `CiAutoSync` calls `POST /ci/sync` on mount and again after 60 s (fake timers), invalidates on `ingested > 0`; `apiFetchBlob` returns a Blob; nav test: GLOBAL group with `ci-runs`, unique gKeys, SHORTCUTS row. Full `ci.json` key set for T10 added now (conventions precedent). `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `./node_modules/.bin/next build` (runtime import of `@devdigest/shared` constants, `client/INSIGHTS.md:21`); lockfile diff empty |
| T10 | ui | `client/src/app/agents/[id]/_components/AgentEditor/constants.ts`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.test.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/_components/CiTab/**`, `client/src/app/agents/[id]/_components/AgentEditor/_components/ConfigTab/**`, `client/messages/en/ci.json`, `client/messages/en/agents.json` | T9, T6 (contract behaviour) | AC-1, AC-4, AC-6, AC-7, AC-9, AC-10, AC-15, AC-16, AC-19, AC-20, AC-21 (display), AC-23 (rescan on edit), AC-24 (display), AC-25, AC-28 to AC-34, AC-42, AC-46 (UI), AC-48 (UI), AC-50 to AC-53 (UI), AC-70 (Refresh), AC-71 (indicator), AC-78 (row reason), AC-85 to AC-94, AC-97, AC-100, AC-101, AC-114, AC-119 (UI), AC-120, AC-121, AC-122 (display), AC-124 (display), AC-126, AC-132 (message), AC-135 (message), AC-139, AC-142 (display), AC-143 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | §2.7. RTL with mocked fetch + QueryClient (AgentEditor test needs `ci` messages, `client/INSIGHTS.md:80`): tab after Evals; header + badge counts only active installations (1 active + 1 pending + 1 PR closed → "Active in 1 repo", AC-139); rows show state (pending / active / "PR closed"), versions, latest run, outdated and Remove (AC-114); Remove asks to confirm and calls `DELETE` only (AC-119); history includes this agent's notices with conclusion (AC-143); opening from a row or Update prefills the repo (AC-121) and Update shows the "manual edits lost" warning (AC-120); `skill_conflicts` → message naming agent + skill, Install disabled, 409 `ci_skill_version_conflict` handled (AC-142); 503 `ci_runner_bundle_missing` → message with build command + Retry (AC-135); empty state; Fail CI on change PATCHes the agent and ConfigTab shows the new value; Update disabled + hint; Add to CI opens modal with title/subtitle and step 1; disabled cards not selectable (click + keyboard); Continue disabled until repo; preview file list shows `.github/workflows/devdigest-review-<slug>.yml` + editable badge only on it; memory edit/remove + public warning + omitted count + shared-memory warning listing other agents in the repo (AC-101); repo where this agent is installed → "updates" hint (AC-131); `ci_slug_taken` 409 → conflict message naming the other agent (AC-132); non-OpenRouter agent → provider error, Install disabled (AC-126); secret finding shows file/line/kind, Install disabled, where-to-fix text for manifest/skill; YAML error line disables Continue/Install; policy violation blocks Install; triggers: none → Continue disabled + message; secrets status "unknown" and never "ready"; edit then change option → confirm, cancel keeps edits; edits kept across steps; install options; no token / >20 files disable PR option, zip still enabled; 409 existing PR → "Open it" link + "Create a new PR"; permission error names permission, keeps state, offers zip; PR-open failure shows branch; zip triggers download (`URL.createObjectURL` stub); close with edits asks to confirm; `aria-current="step"`; focus returns to trigger. Same client commands + `next build` + lockfile diff empty |
| T11 | backend | `server/src/modules/index.ts`, `.github/workflows/agent-runner.yml`, `.github/workflows/server-unit.yml`, `.github/workflows/server-integration.yml`, `.github/workflows/e2e-web.yml`, `scripts/dev.sh`, `scripts/e2e.sh`, `.gitignore`, `AGENTS.md`, `server/README.md` | T6, T7, T8 | AC-38 (runner available to exports), AC-115 (route live), AC-135 (build wiring: the bundle exists after dev/e2e/CI builds) | onion-architecture, security, fastify-best-practices | Register the `ciRuns` plugin. **E4 wiring:** (1) `scripts/dev.sh` (after the installs at `:79-83`) and `scripts/e2e.sh` (after `:113-117`): ensure `reviewer-core` `npm ci`, `pnpm install` in `agent-runner` (same `install_if_needed` helper), then `(cd agent-runner && pnpm build)` before the API starts; a build failure aborts with a clear log line. (2) `e2e-web.yml`: add the same install + build steps before the API starts (it does not call `e2e.sh`). (3) New `agent-runner.yml` (none exists), triggers like `reviewer-core.yml`, pnpm setup like `server-unit.yml`, actions pinned the same way; paths `agent-runner/**`, `reviewer-core/**`, `server/src/vendor/shared/**`, `server/package.json`, `server/pnpm-lock.yaml`, itself; steps `npm ci` (reviewer-core), `pnpm install --frozen-lockfile` (server, agent-runner), `pnpm typecheck`, `pnpm test`, `pnpm build`, smoke (copy `dist/index.js` + `dist/package.json` to `$RUNNER_TEMP/x`, `node index.js` must exit 1 with `[agent-runner] FAILED`), and a size/prefix check with no git-diff freshness check. (4) `server-unit.yml` / `server-integration.yml`: add `client/src/vendor/shared/contracts/ci.ts` (parity test) and `agent-runner/src/**` is NOT needed because server tests use a fixture bundle; no runner build in these jobs. (5) Root `.gitignore`: delete lines 3-6 (`# agent-runner ships as a JS GitHub Action…`, `!agent-runner/dist/`, `!agent-runner/dist/**`); they contradict `agent-runner/.gitignore:2` and the not-committed decision. (6) Root `AGENTS.md`: layout row for `agent-runner/` (**pnpm**, `@vercel/ncc`, bundle built by dev/e2e scripts, not committed) + gotcha "export needs `cd agent-runner && pnpm build`; otherwise 503 `ci_runner_bundle_missing`". `server/README.md` route list. Checks: `bash -n scripts/dev.sh scripts/e2e.sh`; `./scripts/dev.sh --no-client` builds `agent-runner/dist/index.js`; `git check-ignore agent-runner/dist/index.js` succeeds; server typecheck + unit lane |
| T12 | test-writer | `server/test/ci-export.it.test.ts`, `server/test/ci-runs.it.test.ts`, `server/test/ci-schema.it.test.ts` | T11 | AC-8, AC-26, AC-43, AC-46, AC-48, AC-49, AC-51, AC-52, AC-73, AC-74, AC-78, AC-79, AC-81, AC-99, AC-110, AC-111, AC-117, AC-125, AC-127, AC-129, AC-131, AC-132, AC-135, AC-138, AC-140, AC-141, AC-142, AC-144 | (test-writer) | `buildApp({ overrides: { github: MockGitHubClient, runnerBundle: fake } })` + `app.inject`: target `circle` → 400 and no row; non-OpenRouter agent → 422 `ci_provider_unsupported`, no row, no GitHub call (A1); two agents installed in the same repo → two rows, two workflow paths in the committed files, shared runner/memory paths; same agent installed twice → one row updated; a different agent with a colliding slug → 409 `ci_slug_taken`; DB rejects a duplicate `(workspace, repo, agent_slug)`; sync with runs of both workflows → each run linked to its own installation, a cross-workflow artifact → `workflow_mismatch`; foreign-workspace agent/repo → 404; install with secret in memory → 422 with file+line, nothing committed (mock calls empty); PR install records installation (pending, github id, versions); PR open failure → no row; zip → `application/zip`, unzip paths equal preview paths, row active; no token (`MockSecretsProvider({})`) → preview `open_pr_blocked: no_token`, zip OK; missing bundle (`overrides.runnerBundle` that throws) → 503 `ci_runner_bundle_missing`, no row, no GitHub call (E4); generated workflow contains the fork guard and install guard (E1–E3); sync with mock runs: accepted → `agent_runs.source='ci'`, `pr_id` null, `run_traces.trace.ci` fields incl. `runner_version`, `ci_runs` linked with `passed`/`blocked`; a completed run with no artifact → notice `no_artifact` with conclusion, no agent run (E1–E3); second sync → same counts; rejected reasons rows; `GET /ci/runs` `studio_pr_id` set for seeded PR #482 and null otherwise; LLM override spy never called; DB unique violation on duplicate `(repo_id, run id, attempt)`; AC-117: a pending PR install whose PR is merged (mock) → active, its pre-merge run not listed; AC-140: zip install row is `active` and the next sync lists its runs; AC-141: `DELETE /ci/installations/:id` → `GET /ci/runs` still returns its runs with agent and repo; AC-138: repeated syncs never reduce row counts; AC-142: agent B's install with a different version of a skill already exported by agent A in the same repo → 409 `ci_skill_version_conflict` naming A and the skill, no GitHub write; D-storage: one `agent_runs` + `run_traces` + `ci_runs` per accepted artifact, notices without agent run. `cd server && pnpm exec vitest run .it.test` |
| T13 | test-writer | `e2e/specs/14-ci-export.flow.json`, `e2e/README.md` | T10, T11 | AC-1, AC-4, AC-6, AC-10, AC-82, AC-83, AC-99, AC-113 | (test-writer; `e2e/AGENTS.md` conventions) | Flow: open `/` → `find role link click --name "CI Runs"` → `wait --url /ci-runs` → `wait --text "acme/payments-api"`, `"#482"`, `"unknown"`, `"gate failed"`, `"credential"` → open agents list → Security Reviewer → `find role button click --name CI --exact` → `wait --text "Active in 1 repo"` → click "Add to CI" → `wait --text "Export to CI"` → select repo → Continue → `wait --text ".github/workflows/devdigest-review-security-reviewer.yml"` (repo `acme/payments-api` already has this agent → update hint is fine) → Cancel. No Install click, no LLM. Validate JSON with python before the run; `../scripts/e2e.sh` (port overrides if 5433 busy) passes all 14 flows; `git status` / revert `client/pnpm-lock.yaml`. README coverage row |

### 4. Waves
- **Wave 1:** T1 ‖ T2 ‖ T3 ‖ T4 ‖ T5. These are contracts (both copies), the reviewer-core pure modules (+ the server diff-parser re-export), the schema + migration, and the GitHub port + adapter + mocks. Globs are disjoint (T1 `contracts/**` + `index.ts`, T5 `adapters.ts`; T3 owns `server/src/adapters/git/diff-parser.ts` only). After the wave the main session runs `diff server/src/vendor/shared/contracts/ci.ts client/src/vendor/shared/contracts/ci.ts` (must be empty) and the full server typecheck + unit lane. `agent-runner` is **expected to fail typecheck** after this wave: T1 reshapes `AgentManifest`/`CiResultArtifact`, which it imports. Do not fix it in wave 1.
- **Wave 2:** T6 ‖ T7 ‖ T8 ‖ T9. They are disjoint: T6 owns `modules/index.ts`, `platform/*`, `container.ts`; T7 owns `ci-runs/**` + seed; T8 `agent-runner/**`; T9 client foundation. T8 is still a wave-2 task with the same ID. It is now an extension of the existing package rather than a new one, so its scaffolding work is gone, but it gains doc rewrites and test updates.
- **Wave 3:** T10 ‖ T11. T10 is client-only. T11 covers registration, workflows, root docs and the bundle test.
- **Wave 4:** T12 ‖ T13 (test-writer, `--with-tests`).
- **Wave 5 (main session, not a task):** see the steps in §5.

### 5. Risks / rollback
- **Uncommitted bundle (E4):**
  - A fresh checkout cannot export until `agent-runner` is built. `dev.sh`/`e2e.sh` build it.
  - A bare `pnpm dev` in `server/` without a build gets 503 `ci_runner_bundle_missing` with the command, and nothing is created.
  - A stale local `dist/` (built before a reviewer-core change) is exported as-is. The `runner_version` hash makes that visible in installations, artifacts and traces. Rebuilding is the fix.
  - There is no freshness gate by design.
- **Fork PRs (E1–E3):** the job is skipped, not failed. A required status check then shows "skipped" for fork PRs; how branch protection treats it is GitHub's behaviour, verified in the manual check.
- **Hard failures are opaque in the studio (E1–E3):** they surface only as a `no_artifact` notice with the GitHub conclusion. The reason is in the job log behind the run link.
- **Bundle inputs span three lockfiles** (ncc inlines `zod` from `server/node_modules` for shared contracts and `openai`/`zod` from `reviewer-core/node_modules`, exactly as the package builds today). The bundle is reproducible only with frozen installs of all three; `agent-runner.yml` installs them that way. Mixing zod copies across shared schemas and reviewer-core already works the same way in the server.
- **Runner module format** (finding 19c): an unverified ESM/CJS output plus the `import.meta.url` entry guard could make the shipped runner a silent no-op. T8's `src/cli.ts` entry, the `dist/package.json` `"type"` pin and the empty-dir smoke test close this.
- **Existing runner behaviour changes:** the exit semantics are unchanged (E1–E3). The manifest selection, artifact shape and diff parser change. No installs exist through this studio yet, because there was no export flow before this change.
- **Wave-1 contract change breaks `agent-runner` typecheck until T8** (finding 4). Expected; the wave-1 gate excludes the runner.
- **Action SHAs:** the digest values came from a summarizer. T6 must verify the peeled commit SHAs with `git ls-remote` and fall back to the latest real release tag.
- **Parallel typecheck in one tree:** wave-1 tasks may see each other's half-done files. Each task runs its own checks; the wave-level check by the main session is the gate.
- **Migration prompts:** use two-step generation with `--name` (`server/INSIGHTS.md:27`).
- **`test/` is not type-checked** (`server/INSIGHTS.md:100`): T5's MockGitHubClient changes can break test fakes only at runtime. Run the unit lane plus T12's IT tests.
- **GitHub API details** (artifact list per run vs per attempt, the 302 redirect on zip download, the run-attempt endpoint): T5 verifies them against the installed `@octokit/rest` types and docs. Unknown points degrade to `no_artifact`/`github_unavailable` rather than crashing the sync.
- **Several agents per repo (A2):**
  - **Shared files:** two pending install PRs from different agents in one repo both touch the shared `.devdigest/runner/index.js` and `.devdigest/memory.jsonl`. If the contents differ, the second PR can conflict after the first is merged. The user resolves it on GitHub, or uses "Update CI config" to regenerate. Documented in the PR body.
  - **Runner compatibility:** an older runner on the default branch serves agents installed earlier. A newer install always ships the current runner, so the runner must stay backward-compatible with every manifest `schema_version` (T8 test).
  - **Shared memory:** a memory edit in one agent's wizard changes the shared memory for all agents in that repo (Preview warning).
  - **Workflow name:** the agent name in the workflow `name:` is user text and is YAML-escaped by the serializer (T6 test).
- **Auto-sync on every studio page** costs one cheap `POST /ci/sync` per 60 s per open tab. The server returns early with no installations or when inside the interval.
- **Seed:** CI rows have `pr_id` null and no `run_skills`, so flows 02/04/08 are unaffected. Flow 13 still has to pass (T13 runs all 14 flows).
- **Rollback:** additive except migration 0017 (tables were unused). Server: unregister both plugins. Client: remove the tab, the nav item and `CiAutoSync`. reviewer-core: the memory fencing affects only callers that pass memory (none in the studio), and the shared parser change is the trailing-line fix. `agent-runner/`: revert T8. Scripts: drop the runner build steps.

Wave 5 steps (main session):
1. `diff` both `ci.ts` copies and the `RunTrace` block in both `trace.ts`.
2. Run all lanes: server typecheck + unit + IT; reviewer-core; agent-runner (`pnpm typecheck && pnpm test && pnpm build` + empty-dir smoke); client tsc + vitest + `next build`; `./scripts/e2e.sh`. Lockfile diffs must be empty; `agent-runner/dist` must stay untracked.
3. `plan-verifier` → fixes → `architecture-reviewer` (≤3 iterations) → `/pr-self-review`.
4. **Plan ↔ spec consistency check** (the spec was amended up-front, finding 14). Re-read SPEC-04 and confirm:
   - every live AC (125) is implemented and has the test named in the §6 coverage table (`plan-verifier` input);
   - **no code or test implements a struck AC.** For example: no "status failed/skipped" artifact fields, no exit 0 on a model failure with `never`, no runner-side "not installed" exit, no single fixed `devdigest-review.yml`, no committed `agent-runner/dist`;
   - the Decisions section (E1–E5, A1, A2, D9, D12 and the accepted recommendations) matches what was built.
   
   Then have `spec-creator` close the spec's Open question with a pointer to D-storage (plan §2.2) and set Status `implemented`. If anything disagrees, raise it with the user first.
5. Add an index line to `e2e/docs/specs/README.md` for flow 14 → SPEC-04.
6. `/engineering-insights` for server, client, reviewer-core, e2e and agent-runner.
7. Conventional Commits per wave. Push to `origin`, then `gh pr create --repo MaxDMT16/dev-digest`.

Manual check (user, not a task): export to a real test repo by PR, merge it, open a PR, see the review and the run in `/ci-runs`. This confirms the token permissions assumption (AC-97).

### 6. Test plan
- **Unit:** reviewer-core (scanner, diff parser, counts, prompt fencing/baseline); server `ci-contracts`, `github-ci-port`, `ci-export-*` (generate, workflow, policy, service), `ci-runs-*` (validate, mapping, service, backoff); `ci-export-runner-bundle` (fixture dir; hermetic, E4); agent-runner (outcome table under E1–E3, posting, artifact, version, logs) + bundle smoke in `agent-runner.yml`; client RTL (CiRunsTable, CiRunsView, hooks, nav, CiTab, wizard steps, ConfigTab).
- **Integration (test-writer):** `ci-export.it`, `ci-runs.it`, `ci-schema.it`.
- **e2e (test-writer):** flow 14.
- **Deliberately not covered:** real GitHub Actions execution and real GitHub API (mock only; manual check). Byte-identical model output (spec says configuration reproducibility only). jsdom cannot prove Enter/Space activation (`client/INSIGHTS.md:17`): keyboard ACs assert native buttons/radios, focusability and ARIA. The real OpenRouter call in the runner is faked.

AC coverage:

| AC | task(s) | test (level, file, what it asserts) |
|---|---|---|
| AC-1 | T10 | unit RTL `AgentEditor.test.tsx`: CI tab follows Evals; e2e flow 14 opens it |
| AC-4 | T10, T13 | `ExportCiWizard.test.tsx`: title, subtitle with agent name, 4 steps, starts at Target; e2e 14 |
| AC-6 | T10 | `TargetStep.test.tsx`: 4 cards, GitHub Actions selected + labels |
| AC-7 | T10 | `TargetStep.test.tsx`: disabled + "soon", click/keyDown don't select |
| AC-8 | T1, T6, T12 | `ci-contracts.test.ts` rejects `circle`; IT `ci-export.it.test.ts` 400 + no row (test-writer) |
| AC-9 | T10, T6 | `TargetStep.test.tsx` Continue disabled until repo; `ci-export-service.test.ts` foreign repo 404 |
| AC-10 | T10, T6 | `PreviewStep.test.tsx` list + content; e2e 14 |
| AC-99 | T1, T6, T10, T12, T13 | `ci-export-generate.test.ts`: exact paths incl. no-skill case, per-agent `devdigest-review-<slug>.yml`, shared runner/memory paths; `ci-contracts.test.ts` `ciWorkflowPath`; IT two agents in one repo; e2e 14 sees the per-agent workflow name |
| AC-12 | T6, T1 | `ci-export-generate.test.ts` manifest fields/order/versions |
| AC-13 | T6, T8, T1 | `ci-export-service.test.ts` parse before preview; `agent-runner/src/manifest.test.ts` same schema |
| AC-14 | T6 | `ci-export-generate.test.ts`: repo scope only, 3 keys per line |
| AC-15 | T10 | `PreviewStep.test.tsx`: edit/remove entry, sent in install body |
| AC-16 | T10 | `PreviewStep.test.tsx`: warning when memory selected and non-empty |
| AC-122 | T6, T10 | `ci-export-generate.test.ts` cap keeps the highest-confidence entries (count and bytes); `PreviewStep.test.tsx` omitted count |
| AC-100 | T10, T6 | `PreviewStep.test.tsx` badge only on the per-agent workflow, others read-only |
| AC-19 | T10 | `ExportCiWizard.test.tsx` edits survive step changes |
| AC-20 | T10 | `ConfigureStep.test.tsx` confirm dialog; cancel keeps edits |
| AC-21 | T6, T10 | `ci-export-workflow.test.ts` yaml_error line; `PreviewStep.test.tsx` shows line, disables Continue/Install |
| AC-22 | T6 | `ci-export-generate.test.ts`: fake key/token absent from all files |
| AC-23 | T3, T6, T10 | `secrets-scan.test.ts` rules; `ci-export-service.test.ts` scan per file; `PreviewStep.test.tsx` re-preview after edit (debounced) |
| AC-24 | T3, T6, T10 | scanner returns no value; `PreviewStep.test.tsx` file/line/kind, Install disabled |
| AC-25 | T10, T6 | `PreviewStep.test.tsx` where-to-fix text; hook refetch on focus in `ci.test.tsx` |
| AC-26 | T6, T12 | `ci-export-service.test.ts` 422 regardless of client; IT install with secret → 422, no GitHub calls |
| AC-27 | T3, T6, T7, T8 | log-capture assertions in `ci-export-service.test.ts`, `ci-runs-service.test.ts`, `agent-runner/src/run.test.ts` |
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
| AC-38 | T6, T11 | `ci-export-workflow.test.ts` only two first-party actions, 40-hex SHAs, runs the `.devdigest/runner/index.js` committed into the target repo by the install; `ci-export-runner-bundle.test.ts` reads the bundle into the file set; `agent-runner.yml` smoke |
| AC-39 | T6 | `ci-export-workflow.test.ts` no `${{` in run; policy flags it |
| AC-40 | T6, T8 | `ci-export-workflow.test.ts` checkout ref = base sha; `agent-runner/src/manifest.test.ts` reads cwd only |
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
| AC-54 | T8 | `agent-runner/src/manifest.test.ts` validate before any provider call |
| AC-102 | T6 | `ci-export-workflow.test.ts` run script exits 0 with "DevDigest is not installed on the base branch yet" when the runner or its own manifest is absent (asserted on the rendered script text; also executed with `bash` in a temp dir with and without the files) |
| AC-103 | T8 | `agent-runner/src/run.test.ts` each hard failure (invalid manifest, missing skill, bad memory line, empty key, provider throws, diff fetch fails, context unresolvable): clear log, nothing posted, no artifact, exit 1, also with `ci_fail_on: never` |
| AC-104 | T6 | `ci-export-workflow.test.ts` job `if:` fork guard present; policy reports `fork_guard` when it is removed or altered |
| AC-105 | T8 | `agent-runner/src/run.test.ts` empty `OPENROUTER_API_KEY` → provider factory never called |
| AC-58 | T8, T3 | `agent-runner/src/run.test.ts` fenced title/body (4000 cap), memory fenced; `prompt.test.ts` |
| AC-59 | T8 | `agent-runner/src/run.test.ts` PR text never in system prompt/commands; injected instruction text ignored by orchestration |
| AC-60 | T8 | `agent-runner/src/run.test.ts` ungrounded finding dropped (engine grounding) |
| AC-106 | T8 | `agent-runner/src/run.test.ts` gate exit for never/critical/warning/any (regression on existing behaviour) |
| AC-62 | T8 | `agent-runner/src/post.test.ts` REQUEST_CHANGES vs COMMENT |
| AC-63 | T8 | `agent-runner/src/post.test.ts` PR comment path |
| AC-64 | T8 | `agent-runner/src/post.test.ts` none → zero GitHub writes |
| AC-107 | T6, T8 | `agent-runner/src/run.test.ts` post failure after write: artifact on disk, exit 1; `ci-export-workflow.test.ts` upload step `if: always()` |
| AC-108 | T8, T1 | `agent-runner/src/artifact.test.ts` all fields incl. `gate_triggered`, `runner_version`, findings; cost null when unknown |
| AC-109 | T8 | `agent-runner/src/run.test.ts` credential in artifact: no file, no post, field paths logged without value, exit 1 |
| AC-115 | T7, T9, T11 | `ci-runs-service.test.ts` 60 s interval per repo, active installations only; `ci.test.tsx` auto-sync timer pauses when the tab is hidden (`refetchIntervalInBackground: false`) |
| AC-116 | T7 | `ci-runs-service.test.ts` pending installation → only `getPullRequest`, never `listWorkflowRuns`; 60 s interval applies |
| AC-117 | T7, T12 | `ci-runs-service.test.ts` merge → active with `activated_at = merged_at`, runs created before it ignored; IT install PR run not shown |
| AC-118 | T7 | `ci-runs-service.test.ts` closed unmerged → `pr_closed`, later syncs make no call for it |
| AC-70 | T7, T9, T10 | service `force`; Refresh buttons call sync in `CiRunsView.test.tsx`, `CiTab.test.tsx` |
| AC-71 | T6, T10 | `ci-export-service.test.ts` outdated on config change, not on memory; `CiTab.test.tsx` indicator text |
| AC-110 | T5, T7, T12 | `ci-runs-validate.test.ts` every check, incl. another agent's workflow in the same repo → `workflow_mismatch`; IT runs of two per-agent workflows each linked to their own installation |
| AC-73 | T7, T1, T12 | `ci-runs-service.test.ts` trace fields; IT `run_traces.trace.ci` |
| AC-74 | T4, T7, T12 | service dedupe; IT `ci-schema.it.test.ts` unique violation |
| AC-111 | T7, T9, T12 | `ci-runs-validate.test.ts` reasons + service `no_artifact` with conclusion and PR number, no agent run; `CiRunsView.test.tsx` notice with repo, PR, conclusion, run link, reason; IT rejected rows |
| AC-112 | T5, T7 | `ci-runs-service.test.ts` fork run (head repo ≠ repo) and `conclusion: skipped` → no row, no notice |
| AC-144 | T7, T9, T12 | `ci-runs-validate.test.ts` credential → `credential` reject, no agent run; `CiRunsView.test.tsx` notice shows the reason, no value; IT |
| AC-77 | T7, T9 | service backoff, no calls until reset; `CiRunsView.test.tsx` banner texts + last success |
| AC-78 | T7, T9, T10, T12 | service `no_token`/`no_access`; banners/row reasons; IT no token |
| AC-79 | T6, T7, T12 | services have no LLM dep; IT LLM spy not called |
| AC-113 | T9, T7, T13 | `CiRunsTable.test.tsx` columns, newest first, "succeeded"/"gate failed", notices interleaved with conclusion; `ci-runs-mapping.test.ts` status from `gate_triggered`; e2e 14 |
| AC-81 | T9, T7, T12 | `CiRunsTable.test.tsx` link targets; IT `studio_pr_id` |
| AC-82 | T9, T7, T13 | `CiRunsTable.test.tsx` "unknown", never "$0.00"; mapping keeps null cost; e2e 14 |
| AC-83 | T9, T13 | `nav-skills.test.ts` GLOBAL group, gKey, SHORTCUTS; e2e 14 clicks it |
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
| AC-96 | T8 | `agent-runner/src/run.test.ts` credential-quoting finding → no post, run fails; CI rule appended to system prompt |
| AC-97 | T10 | `InstallStep.test.tsx` permissions hint text |
| AC-98 | T8 | `agent-runner/src/artifact.test.ts` invalid artifact never written |
| AC-101 | T6, T10 | `ci-export-service.test.ts` `other_agents_in_repo` filled; `PreviewStep.test.tsx` shared-memory warning names them |
| AC-114 | T10, T6 | `CiTab.test.tsx` row shows repo, chip, state pending/active/"PR closed", versions, latest run + time / "no runs yet", outdated, Remove, dashed row; `ci-export-service.test.ts` list returns `state`, `latest_run` |
| AC-119 | T6, T10 | `ci-export-service.test.ts` remove deletes only the row, zero GitHub calls; `CiTab.test.tsx` confirm → `DELETE /ci/installations/:id` |
| AC-120 | T10 | `PreviewStep.test.tsx` opened via Update shows the "manual workflow edits from a previous install are lost" warning |
| AC-121 | T10 | `ExportCiWizard.test.tsx` opened from a row or Update → repo preselected |
| AC-123 | T3, T6 | `secrets-scan.test.ts` `prefix_only` ignores entropy, still finds prefixes/PEM; `ci-export-service.test.ts` runner files scanned prefix-only, a hit → 422 with file+line |
| AC-124 | T6, T10 | `ci-export-workflow.test.ts` policy reports each rule with its line (incl. `fork_guard`); `PreviewStep.test.tsx` violations listed, Install disabled |
| AC-125 | T6, T12 | `ci-export-service.test.ts` install with a violating workflow → 422 `ci_workflow_policy` regardless of client; IT |
| AC-126 | T6, T10 | `ci-export-service.test.ts` preview `provider_supported: false`; `PreviewStep.test.tsx` error, Install disabled |
| AC-127 | T6, T12 | `ci-export-service.test.ts` install/zip/update 422 `ci_provider_unsupported`, no writes; IT no row, no GitHub call |
| AC-128 | T6 | `ci-export-workflow.test.ts` `name: "DevDigest review: <agent name>"` (YAML-escaped, hostile names still valid YAML), job `name: devdigest-<slug>` |
| AC-129 | T6, T12 | `ci-export-generate.test.ts` second agent → own manifest + workflow, shared runner + memory paths; IT two rows in one repo |
| AC-130 | T8 | `agent-runner/src/manifest.test.ts` with two manifests present only `DEVDIGEST_AGENT`'s is read; `../x` rejected |
| AC-131 | T6, T12 | `ci-export-service.test.ts` second install of the same agent updates the row; IT one row |
| AC-132 | T6, T10, T12 | `ci-export-service.test.ts` 409 `ci_slug_taken` naming the other agent (incl. unique-violation race); `TargetStep.test.tsx` message; IT + DB unique key |
| AC-133 | T8 | `agent-runner/src/manifest.test.ts` pinned v1 manifest fixture still parses |
| AC-134 | T6 | `ci-export-generate.test.ts` slug rules (lower case, runs → one hyphen); `ci-export-service.test.ts` stored slug kept after an agent rename |
| AC-135 | T6, T10, T11, T12 | `ci-export-service.test.ts` + `ci-export-runner-bundle.test.ts` missing bundle → 503 naming `pnpm build`, no writes, no GitHub call; `PreviewStep.test.tsx` message + Retry; IT; T11 `./scripts/dev.sh --no-client` builds `dist/index.js` and `git check-ignore` passes |
| AC-136 | T8, T1, T6, T7 | `agent-runner/src/version.test.ts` package version + 12-hex hash; `ci-contracts.test.ts` format; `ci-export-runner-bundle.test.ts` same string computed server-side; `ci-runs-service.test.ts` stored in `ci_runs` and trace |
| AC-137 | T7, T9 | `ci-runs-service.test.ts` attempts 1..3 → three entries; `CiRunsTable.test.tsx` "attempt N" label |
| AC-138 | T7, T4, T12 | `ci-runs-service.test.ts` sync never deletes; IT rows survive repeated syncs (no retention job exists) |
| AC-139 | T10 | `CiTab.test.tsx` 1 active + 1 pending + 1 PR closed → "Active in 1 repo" |
| AC-140 | T6, T7, T12 | `ci-export-service.test.ts` zip install → `active`, `activated_at` set; `ci-runs-service.test.ts` zip installation listed for runs; IT |
| AC-141 | T7, T4, T6, T12 | `ci-runs-service.test.ts` runs of a deleted installation still returned; IT delete installation → `ci_runs` rows remain with agent/repo |
| AC-142 | T6, T10, T12 | `ci-export-service.test.ts` same skill slug, different version in another installation's snapshot → preview `skill_conflicts`, install 409 `ci_skill_version_conflict` naming agent + skill, no GitHub call; `PreviewStep.test.tsx` message, Install disabled; IT |
| AC-143 | T10, T7 | `CiTab.test.tsx` history newest first, no agent column, this agent's notices included; `ci-runs-service.test.ts` `agent_id` filter applies to notices |

Decisions without an AC (kept as decisions, not requirements):

| Decision | task(s) | test |
|---|---|---|
| E5 shared diff parser (spec Decisions; no AC by design) | T3, T8 | `reviewer-core/test/parse-unified-diff.test.ts` (no phantom line after a trailing newline, `\ No newline` skipped); server unit lane green with the re-export; `agent-runner/src/diff.test.ts` keeps `stripIgnoredFiles` cases |
| D-docs (plan-level: package docs refresh) | T8 | T8 acceptance grep: `agent-runner/{CLAUDE,README}.md` reference SPEC-04 and `modules/ci-export`/`ci-runs`, no `server/src/modules/ci/`, no `gotchas.md`, `npm ci` for reviewer-core |
| D-storage (plan §2.2; answers the spec's Open question) | T4, T7, T12 | IT `ci-runs.it.test.ts`: one `agent_runs` + `run_traces` + `ci_runs` per accepted artifact, linked 1:1; notices have no agent run |

Counts: 125 non-struck ACs (AC-1…AC-98 minus 19 struck, plus AC-99…AC-144), each listed once above; struck ACs (AC-2, 3, 5, 11, 17, 18, 55, 56, 57, 61, 65, 66, 67, 68, 69, 72, 75, 76, 80) appear nowhere as requirements.

### 7. Open questions
1. Closed: all user decisions are in the amended SPEC-04 (E1–E5, A1, A2, D9, D12 and the accepted recommendations), and the plan cites their AC IDs. The spec's Open question (storage) is answered by D-storage (§2.2) and closed in wave 5.
2. AC-142 compares against the **studio's** record of what each other installation last exported (`installed_config.skills`), not the files actually on the repository's default branch. A manual edit of a skill file in the repository, or a pending update PR of another agent, is not seen. This is accepted as a known limit; reading the repository would need a GitHub call per preview.
3. `.claude/agents/implementer-backend.md` still does not mention `agent-runner/` (grep, after the rebase). The executing session must pass T8's files explicitly. Consider adding `agent-runner/` to that agent's definition (not a plan task).
7. Runner module format (finding 19c): verified at implementation, not now. The plan covers both outcomes with the `dist/package.json` `"type"` pin. If ncc cannot be made to produce a runnable single file, T8 stops and reports back instead of switching bundlers.
8. The spec assumes GitHub reports a fork-skipped job as successful for required checks (AC-104, Assumptions). This is GitHub behaviour, confirmed in the manual check, not in tests. AC-112 ignores fork runs by `head_repository`, so it does not depend on the run's conclusion value.
4. Real action SHAs and tags must be verified in T6 (spec Open question).
5. The nav icon name for CI Runs must already exist in `client/src/vendor/ui/icons.tsx` (T9 picks one; no icon additions).
6. Whether `getPullRequest` and the existing PR-open method expose `state`/`merged`/`number` is verified in T5. If they do not, they are extended additively.

### 8. Execution manifest

#### T1: Shared CI contracts, server copy   (wave 1, owner: implementer-backend)
- owned globs: `server/src/vendor/shared/contracts/ci.ts`, `server/src/vendor/shared/contracts/eval-ci.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/index.ts`, `server/test/ci-contracts.test.ts`
- covers: AC-8, AC-12, AC-13, AC-14, AC-73, AC-98, AC-99 (paths), AC-108, AC-136 (schema level)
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
- covers: AC-23, AC-24, AC-27, AC-58 (memory fencing), AC-106 (counts), AC-123 (prefix-only mode); decision E5 (shared parser, no AC by design)
- skills_applied: onion-architecture, typescript-expert, security, zod
- acceptance checks:
  - Scanner per plan §2.3: six kinds, `full` / `prefix_only` modes, `scanJsonSecrets` returns field paths, and results never contain the matched value (assert on `JSON.stringify`).
  - E5 (confirmed): create the single shared `parseUnifiedDiff` from the runner's fixed version, also skipping `\ No newline at end of file` lines. Port its parser tests, add a fixture whose trailing newline must not add a phantom line, and make the server file a re-export. Do not touch `agent-runner/` (T8 switches it over).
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
  - Parser sources: `agent-runner/src/diff.ts:63-135` (fixed: `:73` drops the trailing empty element) and `server/src/adapters/git/diff-parser.ts:14-79` (same code without that fix). Both are pure, with only a type import. Runner tests to port: `agent-runner/src/diff.test.ts` (parser cases only).
  - `SecretMatchKind` values must equal the contract's `SecretKind`: `api_key_prefix`, `github_token`, `aws_access_key`, `private_key`, `slack_token`, `high_entropy_assignment`. Declare them locally, because T1 lands in parallel.

#### T4: CI tables + migration 0017   (wave 1, owner: implementer-backend)
- owned globs: `server/src/db/schema/ci.ts`, `server/src/db/schema.ts`, `server/src/db/rows.ts`, `server/src/db/migrations/**`
- covers: AC-49, AC-73, AC-74, AC-111, AC-131, AC-132, AC-138, AC-141 (storage level); D-storage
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
- covers: AC-43, AC-44, AC-45, AC-50, AC-77, AC-78, AC-110, AC-112 (port level: `WorkflowRunInfo.headRepoFullName` and `conclusion`)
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
- covers: AC-8, AC-9, AC-10, AC-12, AC-13, AC-14, AC-21 to AC-27, AC-34 to AC-53, AC-71, AC-79, AC-87, AC-99, AC-100, AC-101, AC-102, AC-104, AC-107 (upload `if: always()`), AC-114 (state data), AC-119, AC-122, AC-123, AC-124, AC-125, AC-126, AC-127, AC-128, AC-129, AC-131, AC-132, AC-134, AC-135, AC-136 (server-side version), AC-139 (state data), AC-140, AC-141, AC-142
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
    - The runner `.devdigest/runner/index.js` and `.devdigest/memory.jsonl` are shared and always included in the commit.
    - Slug: the stored slug when this agent is already installed in the repo (update path, same row); otherwise `slugify(name)`. A collision with another agent's installation in the repo gives 409 `ci_slug_taken {agent_id, agent_name}`, also when it surfaces as a unique violation, told apart by `constraint_name`.
    - Preview returns `existing_installation_id` and `other_agents_in_repo` (AC-101).
  - AC-142: compare this export's skills with every other installation's `installed_config.skills` in the repo. Report conflicts in preview `skill_conflicts`; install/zip → 409 `ci_skill_version_conflict` before any GitHub write.
  - AC-140: a zip install is `active` immediately. AC-119/AC-141: remove deletes only the row (no GitHub call), and its `ci_runs` survive through `ON DELETE SET NULL`. AC-139: `listInstallations` returns `state` for the badge count.
  - E1–E3 workflow template (plan §2.4):
    - job-level fork guard `if: github.event.pull_request.head.repo.full_name == github.repository`;
    - a `run:` script that exits 0 with "DevDigest is not installed on the base branch yet" unless both `.devdigest/runner/index.js` and `.devdigest/agents/${DEVDIGEST_AGENT}.yaml` exist, then `node .devdigest/runner/index.js`;
    - upload step `if: always()` + `if-no-files-found: ignore`;
    - policy rule `fork_guard`.
  - E4, server side:
    - `FsRunnerBundleSource` + `AGENT_RUNNER_DIST_DIR` (optional; default `../agent-runner/dist` resolved from the server root). It reads `index.js` and `package.json` into `CI_RUNNER_PATH` / `CI_RUNNER_PKG_PATH` and computes `runner_version` = `<package.json version>+<first 12 hex of sha256(index.js)>`.
    - Missing or empty files → `RunnerBundleMissingError` (503 `ci_runner_bundle_missing`, message names `cd agent-runner && pnpm build`). It is raised **before** any GitHub call or DB write in preview/install/zip, and is never cached as missing.
    - Memoized `Container.runnerBundle` with `overrides.runnerBundle`.
    - Tests are hermetic: a fixture source in service tests and a temp-dir fixture for `FsRunnerBundleSource`. Never read the real `agent-runner/dist`, which is git-ignored and absent in CI unit/IT jobs.
    - Store `runner_version` on the installation.
  - Verify the action SHAs with `git ls-remote --tags https://github.com/actions/checkout` and `…/actions/upload-artifact` (peeled `^{}` commit of the newest release tag; the digest's v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1` and v7.0.2 `cf430e030ddbb5b0abf93d22962f4752f3646cd9` are unverified). Record tag + SHA in `workflow.ts`.
  - Unit tests listed in plan §3 T6. Register `ciExport` in `modules/index.ts`.
  - Run `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: `server/test/ci-export-generate.test.ts`, `server/test/ci-export-workflow.test.ts`, `server/test/ci-export-service.test.ts`, `server/test/ci-export-runner-bundle.test.ts`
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
- covers: AC-70, AC-73, AC-74, AC-77, AC-78, AC-79, AC-81, AC-82, AC-110, AC-111, AC-112, AC-113, AC-115, AC-116, AC-117, AC-118, AC-136 (stored), AC-137, AC-138, AC-140, AC-141, AC-143 (agent filter), AC-144; D-storage
- skills_applied: onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security, typescript-expert
- acceptance checks:
  - Per plan §2.5: `POST /ci/sync` (`CiSyncInput` → `CiSyncResult`) and `GET /ci/runs` (`CiRunsQuery` → `CiRunsResponse`).
  - `CiRunsService({store, github, clock})`: in-memory host backoff, single-flight per workspace cleared in `finally`, no LLM.
  - The accepted insert is ONE repository transaction (`agent_runs` with `source 'ci'`, `pr_id` null + `run_traces` + `ci_runs`) and is idempotent on the unique key.
  - `unzipSync` with a filter on `originalSize` and the file name.
  - Validation order per §2.5, then the unit tests listed in plan §3 T7.
  - A2: runs are listed per installation from that installation's own workflow file, `ciWorkflowPath(installation.agent_slug)`. Validation requires `run.path` to equal it; a run of another agent's workflow gives `workflow_mismatch`. Installations are grouped by repo, so the 60 s interval and the host backoff apply per repo.
  - AC-111: a completed run with no `devdigest-result-<attempt>` artifact (hard failure, cancelled, expired) becomes a `ci_runs` row with status `rejected`, `reject_reason = no_artifact`, the GitHub `conclusion` and the PR number, and no agent run.
  - AC-112: a fork run (`headRepoFullName` differs from the repo) or `conclusion === 'skipped'` gets no row and no notice.
  - AC-113: accepted artifacts get `succeeded`/`gate_failed` from `gate_triggered`.
  - AC-136: `runner_version` is stored in `ci_runs` and the trace.
  - Installation states: pending → PR state only (AC-116); merge → active, runs after the merge only (AC-117); `pr_closed` is never checked (AC-118); zip installs are active (AC-140).
  - `listRuns`: the `agent_id` filter covers notices (AC-143); runs of removed installations stay (AC-141); nothing is ever deleted (AC-138); every attempt is a separate entry (AC-137).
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

#### T8: Extend the existing `agent-runner/` package to meet SPEC-04 + commit the bundle   (wave 2, owner: implementer-backend)
- owned globs: `agent-runner/**`
- covers: AC-13, AC-27, AC-40, AC-54, AC-58, AC-59, AC-60, AC-62, AC-63, AC-64, AC-96, AC-98, AC-103, AC-105, AC-106, AC-107, AC-108, AC-109, AC-130, AC-133, AC-136; decision E5 (runner side); plan decision D-docs
- skills_applied: onion-architecture, typescript-expert, zod, security, unit-testing
- acceptance checks:
  - Read `agent-runner/CLAUDE.md`, `README.md`, `insights/INSIGHTS.md` and `src/*.ts` first.
  - **Extend; do not re-scaffold.** Keep pnpm (dependency changes only via `pnpm add/remove`; never npm in this package), `@vercel/ncc`, ESM sources, `runCi` with injected deps, the fetch-based `github.ts`, colocated `src/*.test.ts`, and **the package's exit semantics** (E1–E3: success → exit by gate; any hard failure → exit 1, nothing posted, no artifact; post failure after write → artifact stays, exit 1).
  - Implement every row of the "What T8 adds" table in plan §2.6 and the E1–E3 outcome table:
    - manifest by `ciManifestPath(DEVDIGEST_AGENT)`;
    - empty-key pre-check before any provider/model call;
    - title only inside the fenced `prDescription`, plus shared memory;
    - new artifact schema with `findings[]`, `gate_triggered`, versions;
    - artifact credential scan (delete the file, no post, exit 1);
    - post-body credential scan + CI credential rule (AC-96);
    - `runnerVersion()` = package version + 12-hex hash of its own bundle (E4);
    - v1 manifest compatibility fixture;
    - `src/cli.ts` entry + `dist/package.json` `"type"` pin.
  - Adapt to the T1 contracts. They keep the names `AgentManifest` / `CiResultArtifact` with new shapes, so the runner does not compile until this task lands.
  - E5 (confirmed): import `parseUnifiedDiff` from `@devdigest/reviewer-core`, delete the local parser, keep `stripIgnoredFiles` and its tests in `diff.ts`/`diff.test.ts`.
  - State in the task report which module format ncc emitted and how it was checked.
  - E4: `dist/` stays git-ignored (`agent-runner/.gitignore:2` unchanged). Do not commit it, and add no freshness script.
  - D-docs: update `CLAUDE.md` and `README.md` to SPEC-04 and the real modules (`server/src/modules/ci-export`, `ci-runs`). Cover:
    - exit codes (unchanged semantics; add the workflow guards);
    - the env table (`DEVDIGEST_AGENT`, `DEVDIGEST_WORKFLOW_TEMPLATE_VERSION`, `GITHUB_REPOSITORY_ID`/`RUN_ID`/`RUN_ATTEMPT`/`WORKFLOW_REF`);
    - the shared runner and runner version;
    - "bundle not committed; built by `scripts/dev.sh`/`scripts/e2e.sh`";
    - `npm ci` for reviewer-core.

    Remove the references to `server/src/modules/ci/*`, AC-20…AC-36 of the other spec and `insights/gotchas.md`. Fix the same stale refs in source comments (`index.ts:5`, `manifest.ts:10`, `context.ts:9`). **Append** to `insights/INSIGHTS.md`; do not rewrite older entries. Afterwards `grep -rn "modules/ci/\|gotchas.md" agent-runner --include=*.md --include=*.ts` must find only history entries in INSIGHTS.
  - Update the existing tests whose expectations change (single-manifest rule, old artifact shape); keep the hard-fail tests; add the tests listed in plan §3 T8.
  - Commands: `cd reviewer-core && npm ci`; `cd server && pnpm install --frozen-lockfile`; `cd agent-runner && pnpm install --frozen-lockfile && pnpm typecheck && pnpm test && pnpm build`. Then `git status --porcelain agent-runner/dist` must be empty (ignored).
  - Smoke: copy `dist/index.js` + `dist/package.json` into an empty temp dir and run `node index.js` with no env → `[agent-runner] FAILED: …`, exit 1. This proves the bundle executes; it must not exit 0 silently.
- test files: `agent-runner/src/run.test.ts`, `agent-runner/src/manifest.test.ts`, `agent-runner/src/diff.test.ts` (updated), new `agent-runner/src/{context,memory,artifact,post,version,cli}.test.ts`
- insights refs: `agent-runner/insights/INSIGHTS.md:10` (ncc inlines aliases; single file), `agent-runner/insights/INSIGHTS.md:14` (install sibling deps first, but use `npm ci` in reviewer-core, not pnpm), `agent-runner/insights/INSIGHTS.md:18` (vitest re-declares aliases), `agent-runner/insights/INSIGHTS.md:22` (ncc version pinning), `agent-runner/insights/INSIGHTS.md:26` (trailing empty line in diff parsing), `agent-runner/insights/INSIGHTS.md:28` (narrow on `artifact === null`, not `error`), `agent-runner/insights/INSIGHTS.md:38` (post_as wiring, closed by `DEVDIGEST_POST_AS` from T6), `reviewer-core/INSIGHTS.md:10`, `server/INSIGHTS.md:22` (fake provider for unknown cost), `server/INSIGHTS.md:93` (uppercase severities)
- depends on: T1, T3
- context:
  - Current files: `agent-runner/src/{index,run,context,manifest,skills,diff,github,artifact,errors}.ts`.
  - Hard-fail catch-all (kept): `run.ts:91-172`.
  - Single-manifest rule: `manifest.ts:24-46`.
  - Unfenced title: `run.ts:126`.
  - Old artifact: `artifact.ts:6-54`.
  - Entry guard: `index.ts:65-68`.
  - Ignored `dist/`: `agent-runner/.gitignore:2`.
  - reviewer-core exports `reviewPullRequest` (`reviewer-core/src/review/run.ts:128`; inputs `systemPrompt, model, diff, llm, strategy, skills, memory, prDescription, task`; `costUsd` null when unknown), `toReviewPayload`, `gateTriggered`, `countBlockers` and `OpenRouterProvider(apiKey, opts)`, which reads no env.
  - `parseUnifiedDiff` and `scanSecrets`/`scanJsonSecrets`/`countBySeverity` come from T3.
  - `@devdigest/shared` resolves to `server/src/vendor/shared` (`agent-runner/tsconfig.json:21-26`, mirrored in `vitest.config.ts`).
  - Root `.gitignore:3-6` un-ignores `agent-runner/dist/**`, but the package's own `.gitignore:2` re-ignores it. T11 deletes the root lines (E4); T8 leaves the package `.gitignore` as is.
  - Exit semantics already in place: catch-all at `run.ts:167-172`, artifact written before posting at `run.ts:149-156`. Keep them.
  - The existing `github.ts` already downgrades APPROVE→COMMENT (`:70`) and retries body-only on a 422 (`:85-87`). Keep both.
  - GitHub endpoints:
    - PR diff: `GET /repos/{o}/{r}/pulls/{n}` with `Accept: application/vnd.github.diff`
    - review: `POST /repos/{o}/{r}/pulls/{n}/reviews` `{event, body, comments[{path,line,side}]}`
    - comment: `POST /repos/{o}/{r}/issues/{n}/comments`

#### T9: Client CI foundation: API, hooks, CI Runs page, nav, auto-sync   (wave 2, owner: implementer-ui)
- owned globs: `client/src/lib/api.ts`, `client/src/lib/hooks/ci.ts`, `client/src/lib/hooks/ci.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/ci.ts`, `client/src/lib/ci.test.ts`, `client/src/lib/providers.tsx`, `client/src/components/ci-auto-sync/**`, `client/src/components/ci-runs-table/**`, `client/src/app/ci-runs/**`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/nav-skills.test.ts`, `client/messages/en/ci.json`, `client/messages/en/shell.json`
- covers: AC-70, AC-77, AC-78, AC-81, AC-82, AC-83, AC-84, AC-91 to AC-95, AC-111, AC-113, AC-115 (client poll, tab open only), AC-137, AC-144 (display)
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
- covers: AC-1, AC-4, AC-6, AC-7, AC-9, AC-10, AC-15, AC-16, AC-19, AC-20, AC-21, AC-23, AC-24, AC-25, AC-28 to AC-34, AC-42, AC-46, AC-48, AC-50 to AC-53, AC-70, AC-71, AC-78, AC-85 to AC-94, AC-97, AC-100, AC-101, AC-114, AC-119, AC-120, AC-121, AC-122, AC-124, AC-126, AC-132, AC-135, AC-139, AC-142, AC-143 (UI parts)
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

#### T11: Integration glue: register ci-runs, build wiring for the runner bundle, CI workflows, docs   (wave 3, owner: implementer-backend)
- owned globs: `server/src/modules/index.ts`, `scripts/dev.sh`, `scripts/e2e.sh`, `.github/workflows/agent-runner.yml`, `.github/workflows/e2e-web.yml`, `.github/workflows/server-unit.yml`, `.github/workflows/server-integration.yml`, `.gitignore`, `AGENTS.md`, `server/README.md`
- covers: AC-38 (runner available to exports), AC-115 (routes live), AC-135 (build wiring: dev/e2e/CI build the bundle, not committed)
- skills_applied: onion-architecture, security, fastify-best-practices
- acceptance checks:
  - Register the `ciRuns` plugin.
  - `scripts/dev.sh` (installs at `:72-83`) and `scripts/e2e.sh` (installs at `:106-117`):
    - after the existing installs, `install_if_needed agent-runner` (`pnpm install`);
    - make sure reviewer-core has `node_modules` (existing `npm ci` line);
    - run `(cd agent-runner && pnpm build)` before the API starts;
    - log `building agent-runner bundle`; a build failure aborts with a clear message.
    
    Respect existing flags: `--db-only` skips the build.
  - `e2e-web.yml` does not call `e2e.sh`. Add `pnpm install --frozen-lockfile` + `pnpm build` in `agent-runner` before the API starts. The reviewer-core `npm ci` and server install steps already exist there (`:68-80`).
  - New `agent-runner.yml` (none exists), with triggers like `reviewer-core.yml` and pnpm setup like `server-unit.yml`. Pin actions the same way the existing workflows do.
    - Paths: `agent-runner/**`, `reviewer-core/**`, `server/src/vendor/shared/**`, `server/package.json`, `server/pnpm-lock.yaml`, itself.
    - Steps: `npm ci` (reviewer-core), `pnpm install --frozen-lockfile` (server, agent-runner), then in agent-runner `pnpm typecheck`, `pnpm test`, `pnpm build`.
    - Smoke: copy `dist/index.js` + `dist/package.json` to `$RUNNER_TEMP/runner`, run `node index.js` and expect exit 1 with `[agent-runner] FAILED` in the output.
    - **No** git-diff freshness check (E4).
  - `server-unit.yml` (and `server-integration.yml` if it has `paths:`): add `client/src/vendor/shared/contracts/ci.ts` and keep `reviewer-core/**`. No runner build in these jobs: server tests use a fixture bundle (hermetic).
  - Root `.gitignore`: delete lines 3-6 (the "agent-runner ships as a JS GitHub Action … dist/ MUST be committed" comment and both `!agent-runner/dist` negations). They contradict `agent-runner/.gitignore:2` and E4.
  - Root `AGENTS.md`:
    - a layout-table row for `agent-runner/` (`@devdigest/agent-runner`, bundled CI runner, **pnpm**, `@vercel/ncc`; bundle built by `dev.sh`/`e2e.sh`, not committed);
    - a cross-package gotcha: "export needs `cd agent-runner && pnpm build` (else 503 `ci_runner_bundle_missing`); rebuild after reviewer-core or `server/src/vendor/shared` changes".
  - `server/README.md` route list.
  - Checks: `bash -n scripts/dev.sh scripts/e2e.sh`; `./scripts/dev.sh --no-client` produces `agent-runner/dist/index.js`; `git check-ignore -q agent-runner/dist/index.js`; `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- test files: none new (bundle reading is unit-tested in T6 with fixtures; the real bundle is smoke-tested in `agent-runner.yml` and exercised by e2e flow 14)
- insights refs: `server/INSIGHTS.md:135` (paths filter for parity tests), `e2e/INSIGHTS.md:5-9` (e2e.sh setup), `client/INSIGHTS.md:5-11` (scripts must not rewrite lockfiles)
- depends on: T6, T7, T8
- context:
  - Current `server-unit.yml` paths are at lines 19-31 (`server/**`, `reviewer-core/**`, `client/src/vendor/shared/contracts/eval.ts`, `client/src/vendor/shared/index.ts`, itself).
  - `modules/index.ts:33-51` registers plugins.
  - `dev.sh:73-83` has the `install_if_needed` helper and the reviewer-core `npm ci`. `e2e.sh:107-117` has the same pattern.

#### T12: Server integration tests for CI   (wave 4, owner: test-writer)
- owned globs: `server/test/ci-export.it.test.ts`, `server/test/ci-runs.it.test.ts`, `server/test/ci-schema.it.test.ts`
- covers: AC-8, AC-26, AC-43, AC-46, AC-48, AC-49, AC-51, AC-52, AC-73, AC-74, AC-78, AC-79, AC-81, AC-99, AC-110, AC-111, AC-117, AC-125, AC-127, AC-129, AC-131, AC-132, AC-135, AC-138, AC-140, AC-141, AC-142, AC-144; D-storage
- skills_applied: drizzle-orm-patterns, fastify-best-practices (test-writer loads as needed)
- acceptance checks: scenarios listed in plan §3 T12; `cd server && pnpm exec vitest run .it.test` (Docker) passes; no production file changed.
- test files: the three files above
- insights refs: `server/INSIGHTS.md:58`, `server/INSIGHTS.md:62`, `server/INSIGHTS.md:68`, `server/INSIGHTS.md:69`, `server/INSIGHTS.md:83`, `server/INSIGHTS.md:88-89`, `server/INSIGHTS.md:100`
- depends on: T11
- context:
  - Harness: `test/helpers/pg.ts` + `buildApp({ overrides })` (`overrides.github = new MockGitHubClient(...)`, `overrides.runnerBundle` fake (a throwing one for the 503 case; never the real `agent-runner/dist`, which is not built in the IT job), `overrides.secrets = new MockSecretsProvider({})` for no token).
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
- covers: AC-1, AC-4, AC-6, AC-10, AC-82, AC-83, AC-99, AC-113
- skills_applied: e2e conventions (`e2e/AGENTS.md`)
- acceptance checks: the flow in plan §3 T13 (deterministic locators, `wait --text` before every click, no Install, no LLM); validate the JSON with python; `../scripts/e2e.sh` passes 14/14 (port overrides if 5433 is busy); `git status` clean apart from the flow and README (revert `client/pnpm-lock.yaml` if rewritten).
- test files: `e2e/specs/14-ci-export.flow.json`
- insights refs: `e2e/INSIGHTS.md:5-9`, `e2e/INSIGHTS.md:15`, `e2e/INSIGHTS.md:19`, `e2e/INSIGHTS.md:26`, `e2e/INSIGHTS.md:28`, `e2e/INSIGHTS.md:30`, `e2e/INSIGHTS.md:34`
- depends on: T10, T11
- context:
  - The Preview's workflow file for the seeded agent is `.github/workflows/devdigest-review-security-reviewer.yml` (A2).
  - The seed (T7) gives Security Reviewer one active installation on `acme/payments-api` and two runs on PR #482 (one "gate failed", one "succeeded" with cost unknown) plus a `credential` notice and a `no_artifact` notice (conclusion `failure`).
  - e2e flow 14 opens the Preview, which reads the **real** bundle. `../scripts/e2e.sh` builds it (T11), so run the flow through `e2e.sh`, not against a stack without a build. A missing bundle shows the `ci_runner_bundle_missing` error instead of the file list.
  - The sidebar item "CI Runs" is a real `<a>` (`find role link click --name "CI Runs"`).
  - The CI tab button name is "CI" (use `--exact`).
  - Short CI viewport: click only above-the-fold elements.

| wave | tasks | status | check after the wave |
|---|---|---|---|
| 1 | T1, T2, T3, T4, T5 | pending | `diff` both `contracts/ci.ts` (empty); server `pnpm typecheck` + unit lane; reviewer-core `npm run typecheck && npm test`; client `tsc --noEmit`; migration file present and generated; agent-runner typecheck expected red until T8 |
| 2 | T6, T7, T8, T9 | pending | server typecheck + unit lane; `cd agent-runner && pnpm typecheck && pnpm test && pnpm build` (runner is green again after T8) + empty-dir smoke of `dist/` (exit 1 with FAILED); `agent-runner/dist` untracked; client tsc + vitest + `next build`; lockfile diffs empty (incl. `agent-runner/pnpm-lock.yaml` unless T8 added a dependency via `pnpm add`) |
| 3 | T10, T11 | pending | all lanes above + `cd server && pnpm exec vitest run .it.test` (existing IT still green); `./scripts/dev.sh --no-client` builds the runner bundle |
| 4 | T12, T13 | pending | `cd server && pnpm exec vitest run .it.test`; `./scripts/e2e.sh` 14/14 |
| 5 | main session wrap-up (§5 steps 1-7, incl. the plan ↔ amended-spec consistency check; the spec itself is amended up-front) | pending | plan-verifier, architecture-reviewer, `/pr-self-review` verdict |

Next step for the executing session: Wave 1
