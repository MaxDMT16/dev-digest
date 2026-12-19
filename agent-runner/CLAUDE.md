# CLAUDE.md — agent-runner

Bundled CI runner for SPEC-04 (Export to CI, `server/specs/2026-12-19-export-to-ci.md`). A standalone
package (`@devdigest/agent-runner`, not part of any workspace; **pnpm**) that is ncc-compiled into a
single self-contained `dist/index.js` (+ `dist/package.json`), embedded as `.devdigest/runner/index.js`
in the exported PR, and executed by the **target repo's own GitHub Actions**, entirely outside this
repo's server, its DI graph, and its Postgres instance. One runner is shared by every exported agent in a
repo; each workflow selects its agent with `DEVDIGEST_AGENT`.

The server side lives in `server/src/modules/ci-export` (export, workflow + file generation, the bundle
source) and `server/src/modules/ci-runs` (artifact ingestion). The contracts both sides share are in
`server/src/vendor/shared/contracts/ci.ts` (`AgentManifest`, `CiResultArtifact`, `CiMemoryEntry`).

## Module Layout

```
agent-runner/
├── src/
│   ├── cli.ts          # ncc entry: calls main() unconditionally (no "run if direct" guard)
│   ├── index.ts        # main(): env -> runCi -> log + exit code (exports for tests)
│   ├── run.ts          # runCi: orchestration, one top-level try/catch (hard-fail semantics)
│   ├── manifest.ts     # ciManifestPath(DEVDIGEST_AGENT), slug check, AgentManifest validation
│   ├── skills.ts       # .devdigest/skills/<slug>.md bodies
│   ├── memory.ts       # .devdigest/memory.jsonl (CiMemoryEntry per line)
│   ├── context.ts      # PR + run identity from env and the event payload
│   ├── diff.ts         # stripIgnoredFiles (the parser itself is shared, see below)
│   ├── github.ts       # fetch-based GitHub REST (diff, review, comment)
│   ├── post.ts         # payload by gate, post-body credential scan, publish per post_as
│   ├── artifact.ts     # build + parse CiResultArtifact, artifact credential scan
│   ├── ci-rules.ts     # fixed CI rule appended to the system prompt
│   ├── version.ts      # runnerVersion() = <package version>+<12 hex sha256 of own bundle>
│   ├── errors.ts       # RunnerError
│   ├── testing.ts      # test-only fixtures (never imported by runtime code)
│   └── *.test.ts       # colocated hermetic tests (fake provider, injected fs/fetch)
├── scripts/write-dist-package.mjs  # post-build: single-file guarantee + dist/package.json
├── dist/               # ncc output (git-ignored, NOT committed): index.js + package.json
├── package.json        # scripts: typecheck, build (ncc), test; version feeds runner_version
├── pnpm-workspace.yaml # allowBuilds deny-list pnpm 11 requires (same as server/ and client/)
├── tsconfig.json       # mirrors server/tsconfig.json's path aliases
└── vitest.config.ts
```

`dist/` is **not committed**. `scripts/dev.sh` and `scripts/e2e.sh` build it before the API starts; the
server reads it through its runner-bundle source and answers 503 `ci_runner_bundle_missing` when it is
absent (`cd agent-runner && pnpm build`). There is no freshness check script.

## What This Package Does

1. Reads the agent's own manifest `ciManifestPath(DEVDIGEST_AGENT)` (`.devdigest/agents/<slug>.yaml`, the
   slug validated with `CI_SLUG_RE`; other manifests are never listed), its `.devdigest/skills/*.md`
   and the shared `.devdigest/memory.jsonl` (missing file = no memory, a bad line = hard failure) from the
   checked-out base branch. All validated before any model call.
2. Resolves the PR + run identity (event payload, `GITHUB_REPOSITORY_ID`, `GITHUB_RUN_ID`,
   `GITHUB_RUN_ATTEMPT`, `GITHUB_WORKFLOW_REF`, `DEVDIGEST_WORKFLOW_TEMPLATE_VERSION`); a missing value is
   a hard failure. Fetches the diff and strips DevDigest's own files.
3. Runs the same `reviewer-core` pipeline the studio uses (`reviewPullRequest`: `assemblePrompt`,
   `wrapUntrusted`, mandatory `groundFindings`). PR title and body go only inside the fenced
   `prDescription`; the task line is `Review pull request #<n>`; memory is fenced as untrusted; a fixed
   CI rule (refer to credentials by file:line, never the value) is appended to the system prompt.
4. Computes the verdict and the exit code deterministically from the grounded findings and `ci_fail_on`.
5. Builds the `CiResultArtifact` (findings, `gate_triggered`, versions, cost null when unknown),
   `.parse`s it, credential-scans the artifact and the post body, writes `devdigest-result.json`, then posts
   (`github_review` | `pr_comment` | `none`).

## Exit codes and outcomes (SPEC-04 E1-E3)

| Case | Model call | Post | Artifact | Exit |
|---|---|---|---|---|
| invalid manifest / missing skill / bad memory line / context failure | no | no | none | 1 |
| `OPENROUTER_API_KEY` empty (checked before the provider is built) | no | no | none | 1 |
| diff fetch failure / model or provider failure | no / yes | no | none | 1 (also for `ci_fail_on: never`) |
| credential in the artifact or post body | yes | no | none (an existing file is deleted) | 1 |
| success | 1 review | per `post_as` | written | 1 iff the gate triggered (`never` -> 0) |
| post fails after the artifact was written | yes | failed | stays on disk | 1 |

Fork PRs and "runner or manifest not on the base branch yet" are handled by the generated workflow
(job `if:` and a guard step), not by this package.

## Why This Package Intentionally Breaks the `SecretsProvider` Rule

Every other package in this repo funnels secrets through the injected `SecretsProvider`, and
`server/CLAUDE.md` states `LocalSecretsProvider` is the *only* place allowed to read
`process.env`. **That chokepoint is scoped to `server/` — it does not extend here.**

`agent-runner` runs as a CI step in a *different* repository's Actions runner. There is no
`Container`, no `SecretsProvider`, no DI graph to receive an injected secret from — the only
channel CI has for handing this process a credential is an environment variable set by the
workflow (`env:` / `secrets.*` in the generated GHA YAML). Reading `OPENROUTER_API_KEY` and
`GITHUB_TOKEN` directly from `process.env` in `src/index.ts` / `src/run.ts` is therefore the
**correct and only available mechanism**, not a violation of the server's secrets discipline.
Env VALUES are never logged: messages name the variable only.

Do not "fix" this by trying to inject a `SecretsProvider` here — there is nothing on the other end
of that abstraction once the bundle is running in someone else's CI. Do not log these values or
let them reach `devdigest-result.json` / any posted comment.

## Consuming `reviewer-core`

`reviewer-core` is consumed exactly like the server does: as **raw TypeScript source** via a
`tsconfig.json` path alias (`@devdigest/reviewer-core` → `../reviewer-core/src/index.ts`), never as
a built artifact — `reviewer-core` emits no JS (see `reviewer-core/CLAUDE.md`). `@devdigest/shared`
is resolved the same way, aliased to `../server/src/vendor/shared/index.ts`. `pnpm build` (`ncc`)
inlines both, plus their transitive deps, into `dist/index.js` so the shipped bundle has zero
runtime imports from `node_modules/@devdigest/*`. Building needs the sibling deps installed:
`cd reviewer-core && npm ci` (npm, not pnpm), `cd server && pnpm install --frozen-lockfile`,
`cd agent-runner && pnpm install --frozen-lockfile`.

Shared code from `reviewer-core` used here: `parseUnifiedDiff` (the single diff parser, also used by the
server), `scanSecrets` / `scanJsonSecrets` (credential scan, positions only), `countBySeverity`.

Because this package embeds `reviewer-core`'s pipeline directly into a CI artifact that leaves this
repo, it **must preserve every reviewer-core invariant unchanged**:

- The `groundFindings()` gate is mandatory — never skip or make it conditional. A run where
  grounding drops every finding is a valid zero-finding APPROVE result, not an error.
- `wrapUntrusted()` + `INJECTION_GUARD` must wrap the diff and PR body before they reach the
  prompt — reuse `assemblePrompt`, which applies the guard internally; never hand-roll it.
- The posted verdict and exit code must come from the **deterministic** gate computation
  (`countBlockers`/gate against the manifest's `ci_fail_on`), never the model's self-reported
  verdict.

If a future change to `reviewer-core` would require bypassing any of the above just to make the
runner work, that is a signal the change belongs in a spec/plan discussion, not a quiet workaround
here.

## Do Not Touch Without Reading

- `src/cli.ts` / `src/index.ts` / `src/run.ts`: changes affect every CI run in every target repo that
  installed this bundle. Keep `cli.ts` free of an "is this the entry" guard: such a guard depends on
  the emitted module format and once made the bundle a silent no-op.
- `src/manifest.ts`: keep accepting every manifest `schema_version` ever supported (AC-133); add new
  versions to the contract, never drop one. An older runner on a default branch serves older installs.
- `tsconfig.json`: path aliases must keep resolving `reviewer-core` and `@devdigest/shared` to raw source.
- `.gitignore` (`dist/`): the bundle is generated, never committed.

## Read When

- **Modifying the review pipeline this package calls into** -> `reviewer-core/docs/pipeline.md`
- **Changing what gets embedded in the exported PR / workflow generation** ->
  `server/src/modules/ci-export/` (export) and `server/src/modules/ci-runs/` (ingestion), owned by the server
- **Hit unexpected behavior (ncc bundling, path-alias resolution, pnpm install)** -> `insights/INSIGHTS.md`

## Session Context

Before starting any work in this module, read `insights/INSIGHTS.md` and treat it as high-confidence
guidance unless explicitly told otherwise. To confirm active loading: summarize the top 3 most
relevant points before beginning.

## End of Session

After completing work in this module, run `/engineering-insights` to update `insights/INSIGHTS.md`.
Do not skip — if capture requires a human trigger it will not happen consistently enough to
compound.
