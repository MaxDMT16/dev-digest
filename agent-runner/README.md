# @devdigest/agent-runner

The **DevDigest CI runner** — a standalone CLI that runs a DevDigest review agent
inside a *target repository's own CI* (GitHub Actions), entirely outside this
repo's server, its DI graph, and its Postgres instance.

`src/cli.ts` is `ncc`-bundled into a single self-contained `dist/index.js` (plus `dist/package.json`),
embedded as `.devdigest/runner/index.js` in the exported PR, and executed by the target repo's workflow as
`node .devdigest/runner/index.js`. It implements the runner side of SPEC-04
(`server/specs/2026-12-19-export-to-ci.md`); the server side is `server/src/modules/ci-export` (export) and
`server/src/modules/ci-runs` (artifact ingestion). One runner is shared by all exported agents of a repo:
each workflow sets `DEVDIGEST_AGENT=<slug>` to pick its manifest.

## What it does

1. **Loads + validates** its own manifest `.devdigest/agents/<DEVDIGEST_AGENT>.yaml` (slug checked with
   `CI_SLUG_RE`, other manifests never read), the skill bodies `.devdigest/skills/*.md` and the shared memory
   `.devdigest/memory.jsonl` (missing = no memory; a bad line = hard failure).
2. **Resolves the PR and run identity** from CI env vars and the `pull_request` event payload.
3. **Fetches the PR diff** via the GitHub REST API (native `fetch`, no octokit) and strips DevDigest's own
   exported files (`.devdigest/**`, generated workflows) before parsing with the shared `parseUnifiedDiff`.
4. **Runs the same `reviewer-core` pipeline** a local studio review uses (`reviewPullRequest`:
   `assemblePrompt` / `wrapUntrusted` / mandatory `groundFindings`) with an injected `OpenRouterProvider`.
   The PR title and body appear only inside the fenced PR description; memory is fenced; a fixed CI rule
   tells the model to cite credentials by file:line, never by value.
5. **Computes a deterministic verdict** from the grounded findings and the manifest's `ci_fail_on`, never
   from the model's self-reported verdict.
6. **Builds and validates `devdigest-result.json`** (`CiResultArtifact`: findings, `gate_triggered`,
   manifest/template/runner versions, cost `null` when unknown), credential-scans it and the post body,
   writes it, **posts** (`github_review` | `pr_comment` | `none`) and exits by the gate.

All orchestration lives in `src/run.ts` (`runCi`), which takes every side effect (fs, `fetch`, provider
factory, clock, bundle reader) as an injectable dependency, so it is unit-tested hermetically. `src/index.ts`
exports `main`, which only wires the real world and maps the result onto the exit code.

## Requirements — sibling source packages

This package is **not fully self-contained on its own**. It consumes
`reviewer-core` and the shared Zod contracts **as raw TypeScript source** via
`tsconfig.json` path aliases (exactly like the server does — this is intended,
not a workaround; `reviewer-core` emits no JS). To typecheck, test, or build the
runner, these folders **must exist as siblings** in the expected layout:

```
<repo-root>/
├── agent-runner/                      # this package
│   └── tsconfig.json                  # declares the aliases below
├── reviewer-core/
│   └── src/index.ts                   # → @devdigest/reviewer-core
└── server/
    └── src/vendor/shared/
        └── index.ts                   # → @devdigest/shared
```

Path aliases declared in `agent-runner/tsconfig.json`:

| Alias | Resolves to |
|-------|-------------|
| `@devdigest/reviewer-core` | `../reviewer-core/src/index.ts` |
| `@devdigest/reviewer-core/*` | `../reviewer-core/src/*` |
| `@devdigest/shared` | `../server/src/vendor/shared/index.ts` |
| `@devdigest/shared/*` | `../server/src/vendor/shared/*` |

If you lift this module onto a fresh branch or repo, bring `reviewer-core/` and
`server/src/vendor/shared/` along (or re-point the aliases). `pnpm build` (`ncc`)
inlines both packages plus their transitive deps into `dist/index.js`, so the
**shipped bundle** has zero runtime imports from `node_modules/@devdigest/*` — the
sibling requirement is a **build/dev-time** requirement only. Their dependencies must be installed
first: `cd reviewer-core && npm ci` (npm, not pnpm) and `cd server && pnpm install --frozen-lockfile`.

## Commands

```bash
pnpm install --frozen-lockfile   # deps (yaml, zod + dev tooling); pnpm only, never npm here
pnpm typecheck                   # tsc --noEmit -p tsconfig.json
pnpm test                        # vitest run (hermetic; fake provider, no network)
pnpm build                       # ncc build src/cli.ts -o dist, then scripts/write-dist-package.mjs
```

`dist/` and `node_modules/` are git-ignored. **The bundle is not committed**: `scripts/dev.sh` and
`scripts/e2e.sh` build it before the API starts, and the server answers 503 `ci_runner_bundle_missing`
for an export when it is absent. `pnpm build` leaves exactly two files in `dist/`:

- `index.js`: the bundle. ncc emits **ESM** here (top-level `import`; the package is `"type": "module"`).
  It has no "run if executed directly" guard: `cli.ts` calls `main()` unconditionally.
- `package.json`: `{ "type": "<emitted format>", "version": "<package version>" }`. The `type` pin makes
  `node index.js` use the right module system in an exported repo whose own `package.json` differs;
  the server reads `version` for the runner version.

Runner version = `<package.json version>+<first 12 hex of sha256(index.js)>`; the runner computes it at
runtime from its own file, the server from `dist/` (written into the artifact and the installation row).

Smoke check: copy `dist/index.js` and `dist/package.json` into an empty directory and run `node index.js`
with no env: it prints `[agent-runner] FAILED: ...` and exits 1 (it executes; it is not a silent no-op).

## Runtime environment (set by the target repo's workflow)

The runner reads these directly from `process.env`. This is the **correct and
only** channel for secrets here: the bundle runs in someone else's CI, where
there is no `SecretsProvider` / DI graph to inject from (see `CLAUDE.md`).

| Variable | Required | Purpose |
|----------|----------|---------|
| `DEVDIGEST_AGENT` | yes | agent slug: selects `.devdigest/agents/<slug>.yaml` |
| `DEVDIGEST_WORKFLOW_TEMPLATE_VERSION` | yes | workflow template version, recorded in the artifact |
| `OPENROUTER_API_KEY` | yes (empty = hard failure before any provider call) | LLM credential → `OpenRouterProvider` |
| `GITHUB_TOKEN` | when `post_as` ≠ `none` (always for the diff) | fetch the diff + post the review/comment |
| `GITHUB_REPOSITORY` | yes (GHA) | `owner/name` of the target repo |
| `GITHUB_REPOSITORY_ID` | yes (GHA) | numeric repository id, recorded in the artifact |
| `GITHUB_RUN_ID` / `GITHUB_RUN_ATTEMPT` | yes (GHA) | workflow run identity, recorded in the artifact |
| `GITHUB_WORKFLOW_REF` | yes (GHA) | workflow ref, recorded in the artifact |
| `GITHUB_EVENT_PATH` | yes (GHA) | `pull_request` event payload (title, body, head sha, fork) |
| `PR_NUMBER` | no¹ | PR to review |
| `DEVDIGEST_DIR` | no | override the `.devdigest` dir (default: `cwd/.devdigest`) |
| `DEVDIGEST_RESULT_PATH` | no | override artifact path (default: `cwd/devdigest-result.json`) |
| `DEVDIGEST_POST_AS` | no | `github_review` (default) \| `pr_comment` \| `none` (set by the generated workflow) |

¹ Defaults to `pull_request.number` from the event payload.

Env values are never logged (messages name the variable only) and never written to
`devdigest-result.json` or any posted comment. Credential-shaped text in the artifact or the post body is
detected with `scanJsonSecrets` / `scanSecrets` and fails the run; only field paths and kinds are logged.

## Exit codes

- `0` — review completed and the deterministic gate did **not** trigger (always for `ci_fail_on: never`).
- `1` — the gate triggered, **or** any hard failure: invalid manifest or `DEVDIGEST_AGENT`, missing skill,
  bad memory line, unresolvable context or runner version, empty `OPENROUTER_API_KEY`, diff-fetch error,
  model/provider error, credential in the artifact or the post body. On a hard failure nothing is posted and
  no artifact is written (a credential hit also deletes an existing artifact file), also for
  `ci_fail_on: never`. If **posting** fails after the artifact was written, the artifact stays on disk
  (the workflow uploads it with `if: always()`) and the exit is 1.

The generated workflow adds guards the runner does not duplicate: fork PRs skip the job, and a missing
runner or manifest on the base branch (the install PR itself) exits 0 before the runner starts.

## Invariants (do not break)

Because this package embeds `reviewer-core`'s pipeline into an artifact that
leaves this repo, it must preserve every reviewer-core invariant:

- The `groundFindings()` gate is mandatory — never skip or make it conditional.
  An all-dropped result is a valid zero-finding APPROVE, not an error.
- `wrapUntrusted()` + `INJECTION_GUARD` must wrap the diff and PR body before they
  reach the prompt — reuse `assemblePrompt`; never hand-roll it.
- The posted verdict and exit code come from the **deterministic** gate against
  the manifest's `ci_fail_on`, never the model's self-reported verdict.

See `CLAUDE.md` for the full rationale and `insights/INSIGHTS.md` for gotchas.
