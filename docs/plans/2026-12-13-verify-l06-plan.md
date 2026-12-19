# Implementation Plan: `pnpm verify:l06`, a model-free check that the Eval Pipeline works

Status: implemented
Spec: [../../server/specs/2026-12-12-eval-pipeline.md](../../server/specs/2026-12-12-eval-pipeline.md) (SPEC-03, `Status: implemented`; do **not** edit it)

**Size:** small (test-only: 3 new test files, one `package.json` script, one README section; root `AGENTS.md` "Specs", which lets test-only work skip a spec) — **Risk triggers:** none (no schema, contract, DI, auth or review-run change). Side risks: `server/package.json` may be skip-worktree (see Risks), and CI path filters do not cover the client contract copy.
**Spec status:** exists at `server/specs/2026-12-12-eval-pipeline.md`. No new spec, as agreed with the user: this adds tests and a script and changes no behaviour.

### Requirements review
**Verdict:** READY WITH ASSUMPTIONS

Findings:
1. Most of what the user wants to see is already tested.
   - `server/test/eval-scoring.test.ts:73-121` covers matching (AC-27, AC-28: same file plus overlapping lines, `./` normalisation, no off-by-one tolerance).
   - `:124-162` covers pass rules and `must_not_flag` hits (AC-29, AC-92). `:196-209` covers `aggregateRun` precision with one hit (AC-33, AC-37).
   - `server/test/eval-run-executor.test.ts` covers `EvalCaseExecutor` and `EvalRunRunner` with `FakeStore`/`ScriptedLLMProvider` (`:36-57`, `:72-198`).
   - The Docker-gated `*.it.test.ts` eval files self-skip through `const hasDocker = await dockerAvailable()`: `eval.it.test.ts:11`, `eval-runs.it.test.ts:12`, `eval-repository.it.test.ts:10`, `eval-sensitivity.it.test.ts:12`, `seed-evals.it.test.ts:9`. Each one migrates and seeds a real Postgres (`server/README.md:268-271`). That covers user item (4): migrations apply and routes respond.
2. Gap: no test compares the two vendor copies of `contracts/eval.ts`. Both barrels export it (`server/src/vendor/shared/index.ts:25`, `client/src/vendor/shared/index.ts:26`). The main session found the files byte-identical. The comparison covers **only** `contracts/eval.ts`. The other vendor files (`eval-ci.ts`, `knowledge.ts`, `trace.ts`, `productionize.ts`, `adapters.ts`, `index.ts`) already differ on purpose, so they are not compared. Even the two `index.ts` files list `eval.js`/`eval-ci.js` in a different order (server `:25-26` vs client `:25-26`), so the barrel check must look for the export line, not compare whole files.
3. Gap: the snapshot freeze (AC-40) is tested only in the Docker-gated `eval-runs.it.test.ts` ("keeps results frozen when cases change", line 132). Here is the seam for a hermetic test:
   - `EvalService.startRun` (`server/src/modules/eval/service.ts:224-269`) reads `listConfirmedCases` once (`:226`). It builds `{ name, inputs, expectations }` per case into `store.createRun` (`:248-257`), then fires `void this.deps.runner.execute(...)` without case data (`:258-267`).
   - `EvalRunRunner` loads the rows itself through `store.runCases` (`run-executor.ts:18-25`, and the comment at `:19-20` cites AC-40).
   - The real repository persists the snapshot to jsonb (`repository.ts:443`) and parses it back in `runCases` (`repository.ts:468`).
   - A unit test can therefore fake `EvalStore`, build the real `EvalService` and the real `EvalRunRunner`, edit or delete the live cases after `startRun`, and assert that the model input and the scored result come from the snapshot.
4. Gap: AC-31 (scoring needs no model call) is not asserted. `scoring.ts:1-17` imports only types from `@devdigest/shared` and `./constants.js`, and its own header says "No I/O, no adapters" (`:19`). A static import-allowlist test guards this.
5. Partial: "a `must_not_flag` hit lowers precision" is asserted only on hand-built counts (`eval-scoring.test.ts:197-209`). Nothing chains it from findings: `scoreCase` → `aggregateRun` → precision below the same run without the hit. Add one end-to-end unit test. The formula is `precision = tp / (tp + hits)` (`scoring.ts:145`, AC-33).
6. The user wrote `specs/eval-pipeline.md`. The real path is `server/specs/2026-12-12-eval-pipeline.md`, and the spec-existence check must use it.
7. `pnpm eval:quality` lives in the separate `evals/` package and checks SKILL.md structure, and CI evals are a SPEC-03 non-goal. The user chose to leave it out (see Non-goals).
8. `pnpm typecheck` covers only `src/**` (`server/INSIGHTS.md:100`), so the new tests are checked only by running vitest. In a fresh worktree, typecheck needs `cd ../reviewer-core && npm ci` first (`server/INSIGHTS.md:101`). `test/git-adapter-safety.test.ts` fails locally for environment reasons (`server/INSIGHTS.md:97`, `:135`) and must not be in `verify:l06`. The filter below never matches it.
9. Observation, no change: `startRun` passes `c.inputs`/`c.expectations` by reference into `createRun` (`service.ts:255`). The freeze holds because the repository serialises them to jsonb at `repository.ts:443`. The fake store in the new test must model that write with `structuredClone`. This is documented in the test, not treated as a defect.

**Recommendations**
- Keep the script a single command chain with no shell `test -f`. Put the spec-existence check in a vitest test, so `verify:l06` = typecheck + one `vitest run`. It then behaves the same on macOS, in CI and on Windows shells.
- Use **path-prefix filters** rather than a bare `eval` filter. A vitest CLI filter is a substring match on the file path, and a bare `eval` would also match a future `retrieval*.test.ts`. The prefixes are `test/eval test/llm-eval-provider test/seed-evals`. Any future `test/eval-*.test.ts` or `test/eval*.it.test.ts` is picked up automatically.
- Reuse existing fakes: `ScriptedLLMProvider` (`test/helpers/scripted-llm.ts`), and `GatedLLM` plus `diffFor`/`reviewOf` from `test/helpers/eval.ts:22-61`. `helpers/eval.ts` imports only `type FastifyInstance` (`:1`) and `scripted-llm`, never `helpers/pg.ts`, so a plain `*.test.ts` can import it. Also reuse `parseUnifiedDiff` (`src/adapters/git/diff-parser.ts`), as `eval-run-executor.test.ts:3` does.

Answers received (from the Interview result): script = typecheck + `vitest run` over the eval tests (`.it` included, self-skipping) + spec existence; no `eval:quality`. Contract comparison covers only `contracts/eval.ts`, byte for byte. Mode: single agent (`implementer-backend`). The implementer writes the tests; `test-writer` is skipped. No new spec.
Assumptions:
- (A1) The mechanisms are mine to choose: the spec check is a vitest test, and the test list uses path-prefix filters.
- (A2) The docs note goes in `server/README.md` `## Testing` (`:261-275`), next to the other test commands. `doc-writer` writes only in `docs/`, so the implementer owns this one README edit.
- (A3) `verify:l06` is not wired into CI (not requested).

### Execution mode
**single agent**: the user's choice. All work is in `server/`, about 5 files, with no cross-package code change. The steps are sequential and cheap, so parallel waves would buy nothing.

### 1. Context & goals / non-goals
Goal: `cd server && pnpm verify:l06` proves, with no model call and no network, that the Eval Pipeline works:
- scoring matches correctly, a `must_not_flag` hit lowers precision, and scoring is pure;
- a run executes its frozen case snapshot;
- the server and client `contracts/eval.ts` copies are identical;
- the SPEC-03 spec file exists;
- the server type-checks;
- when Docker is available, the eval integration tests (migrations + routes) run, and they skip cleanly otherwise.

Non-goals:
- `pnpm eval:quality` (the `evals/` package).
- Wiring `verify:l06` into CI.
- Comparing or syncing any vendor file other than `contracts/eval.ts`.
- Changing production code, migrations, lockfile, vendor files or `.env`.
- Editing SPEC-03.
- A real-model run (AC-78 stays manual).
- Fixing `git-adapter-safety.test.ts`.

### 2. Design
**Script** (`server/package.json`, `scripts`, after `"test"` at `:12`):
```json
"verify:l06": "pnpm run typecheck && vitest run test/eval test/llm-eval-provider test/seed-evals"
```
- `pnpm run typecheck` reuses the existing script (`:11`), so there is one source for the tsc flags. This works with pnpm 11 (`packageManager`, `:53`) and pnpm 10 (CI, `server-unit.yml:47`).
- The vitest filters are path substrings and `vitest.config.ts:14` limits files to `*.test.ts`. Today they match exactly:
  - `test/eval-contracts`, `eval-helpers`, `eval-run-executor`, `eval-scoring` (`*.test.ts`);
  - `eval.it`, `eval-runs.it`, `eval-repository.it`, `eval-sensitivity.it`;
  - `llm-eval-provider.test.ts`, `seed-evals.it.test.ts`;
  - plus the 3 new files.
  
  That is 13 files. `test/helpers/eval.ts` is not a test file.
- Exit code: vitest exits 0 when the `.it` suites are skipped, and non-zero on any failure. `&&` stops on a typecheck failure.

**New test files** (all hermetic, plain `*.test.ts`, none imports `helpers/pg.ts`, `server/AGENTS.md:28`):

1. `server/test/eval-artifacts.test.ts`: repository artifacts.
   - Byte equality of `server/src/vendor/shared/contracts/eval.ts` and `client/src/vendor/shared/contracts/eval.ts`. Read both with `readFileSync` (Buffers) and compare with `Buffer.equals`, so a `\r\n` or BOM difference also fails. On mismatch, the failure message names both paths and the first differing line number. Compute that line in the test; do not snapshot.
   - Both barrels contain the line `export * from './contracts/eval.js';`.
   - `server/specs/2026-12-12-eval-pipeline.md` exists and its first heading/Status lines mention SPEC-03. Check `existsSync` plus a small `includes`. Keep it minimal: existence plus one marker line, not content.
   - Resolve paths from the test file with `fileURLToPath(new URL('../src/vendor/shared/contracts/eval.ts', import.meta.url))`, and `'../../client/...'` / `'../specs/...'` likewise. Never use `process.cwd()`, so the test works from any cwd.
2. `server/test/eval-scoring-purity.test.ts`: AC-31, AC-33, AC-29, AC-27.
   - Static import allowlist (AC-31). Read `src/modules/eval/scoring.ts` and `src/modules/eval/constants.ts` as text, collect every module specifier (`from '…'`, bare `import '…'`, dynamic `import(…)`, `require(`), and assert:
     - the scoring specifiers ⊆ `{'@devdigest/shared', './constants.js'}`;
     - `constants.ts` has none outside `{'@devdigest/shared'}` (today it has none, so assert an empty set or the allowlist; read it first);
     - neither file contains `reviewer-core`, `adapters`, `LLMProvider`, `fetch(`, `process.env`.
   - Behavioural (AC-31): `scoreCase(...)` and `aggregateRun(...)` return plain objects, not Promises. Assert `not.toBeInstanceOf(Promise)`. They take no provider argument at all.
   - End to end from findings (AC-27, AC-29, AC-33):
     - Run A: one case, `must_find a.ts:5` matched by a finding on `a.ts:5` (file match + overlap → `must_find_matched 1`, pass). Run B: the same plus `must_not_flag a.ts:9` hit by a kept finding on `a.ts:9`.
     - Use the `score` helper pattern from `eval-scoring.test.ts:43-44` (`returned = [...kept, ...dropped]`, same objects; `server/INSIGHTS.md:26`).
     - Feed both into `aggregateRun([{ status, counts }])`.
     - Expect A precision `1`, B precision `0.5` (1 TP / (1 TP + 1 hit)), B case status `fail`, and B recall still `1`.
3. `server/test/eval-snapshot.test.ts`: AC-40, AC-42 (frozen inputs).
   - `FakeEvalStore` implements `Pick<EvalStore, 'getAgent' | 'listConfirmedCases' | 'activeRun' | 'datasetVersion' | 'createRun' | 'runCases' | 'finishRunCase' | 'completeRun' | 'failRun' | 'setCaseLastResult'>` (types at `src/modules/eval/types.ts:120-168`). Its state and methods:
     - `cases` holds the live cases: `{ id, name, inputs, expectations, draft: false }`, enough for `service.ts:214,253-256`.
     - `listConfirmedCases` returns `structuredClone(this.cases)`, which models a DB read, and counts calls.
     - `createRun(ws, input)` records `input`, stores `rows = input.cases.map((c, i) => ({ position: i, caseId: c.caseId, status: 'pending', snapshot: structuredClone(c.snapshot) }))`, which models the jsonb write at `repository.ts:443`, and returns a minimal summary `{ id: 'run-1', ... }`.
     - `runCases` returns `rows`.
     - `finishRunCase`, `completeRun`, `failRun` and `setCaseLastResult` record, like `FakeStore` in `eval-run-executor.test.ts:36-57`.
     - `editCase(id, patch)` replaces the object immutably and `deleteCase(id)` filters it out. These model DB writes, which never mutate in-memory objects.
     - `activeRun` returns undefined. `datasetVersion` returns 3.
   - Service: `new EvalService({ store, skills: { resolve: async () => [] }, agentPromoter: { promote: async () => undefined }, llm: async () => llm, parseDiff: parseUnifiedDiff, caseExecutor: { executeCase: async () => { throw new Error('not used by startRun'); } }, runner, now: fixedClock })` (deps shape at `service.ts:45-54`). The agent from `getAgent` is `{ id: 'a1', workspaceId: 'ws', name: 'A', provider: 'openrouter', model: 'm', systemPrompt: 'SYS', version: 1 }` (`types.ts:29-37`). The test file is not type-checked (`server/INSIGHTS.md:23`), so keep the `Pick` explicit for readers. Use no `as any` and no `as unknown as Container`.
   - Case data:
     - Two cases, both with `diffFor('src/a.ts')` (new side 10..13, `helpers/eval.ts:23-24`) and `pr_title: 'Original PR'`.
     - The expectation is `must_find src/a.ts:11`.
     - The scripted model always returns `reviewOf([{ file: 'src/a.ts', line: 11 }])`.
     - The edit changes `pr_title` to `'EDITED PR'` and the expectation to `must_find src/a.ts:12`, a line the finding does not hit. A leak would therefore turn a pass into a fail.
   - Test 1, edits before the runner even reads rows:
     - `runner` is a deferred stub, `{ execute: (args) => { pending = args; return Promise.resolve(); } }`.
     - After `startRun`, `editCase(case-0)` and `deleteCase(case-1)`.
     - Then `await new EvalRunRunner({ store, parseDiff: parseUnifiedDiff, now: fixedClock, timeoutMs: 1000, log: { info() {}, warn() {} } }).execute(pending)`.
   - Test 2, edits while the run is in flight:
     - Real runner plus `GatedLLM`. Wrap it so the promise is captured: `runner: { execute: (a) => (done = realRunner.execute(a)) }`.
     - After `startRun`, edit and delete, then `llm.release()` and `await done`.
   - Assertions for both tests, each with an expected-behaviour comment:
     - `createRun` input snapshots equal the live cases at start (name, inputs, expectations), and `datasetVersion: 3` is recorded.
     - `listConfirmedCases` was called exactly once (at start, never by the runner).
     - Exactly 2 model calls, so the deleted case still ran. Every call's message text contains `'Original PR'` and none contains `'EDITED PR'` (`llm.calls[i].messages`, as in `eval-run-executor.test.ts:81`).
     - Both finished results are `pass`. `completed.metrics.recall` is `1`. `failed` is null.

**Docs**: one short `### verify:l06` subsection at the end of `server/README.md` `## Testing` (after `:275`). It covers:
- what the command checks, as the bullet list from Goals;
- `cd server && pnpm verify:l06`;
- no model call or network, and the `.it` suites skip without Docker;
- in a fresh worktree, run `cd ../reviewer-core && npm ci` first.

**Reused code**:
- `ScriptedLLMProvider` (`server/test/helpers/scripted-llm.ts`);
- `GatedLLM`, `diffFor`, `reviewOf` (`server/test/helpers/eval.ts:22-61`);
- `parseUnifiedDiff` (`server/src/adapters/git/diff-parser.ts`);
- `EvalService` (`service.ts:71`), `EvalRunRunner` (`run-executor.ts`), `scoreCase`/`aggregateRun` (`scoring.ts`).

### 3. Steps (single agent)
0. **Preflight** (read-only). Files touched: none.
   - Run `git ls-files -v server/package.json`. A leading `S` means skip-worktree: `server-unit.yml:96-98` says `server/package.json` "is skip-worktree (a local variant)". If it is `S`, **stop and ask the user** before editing. An edit to a skip-worktree file is invisible to `git status` and would not reach the PR, and the local variant may hold changes that must not be committed.
   - If `../reviewer-core/node_modules` is missing, run `cd ../reviewer-core && npm ci` (`server/INSIGHTS.md:101`).
   - Covers: none. Check: the user's answer on skip-worktree, if needed.
1. `server/test/eval-artifacts.test.ts`: contract byte equality, barrel export line, spec existence. Covers: contract-parity rule (root `AGENTS.md` "Cross-package gotchas"), spec presence. Check: `cd server && pnpm exec vitest run test/eval-artifacts` is green. Never edit a vendor file to prove the test can fail. If you want to see the failure message, point the test at a different file for one local run, then revert that change.
2. `server/test/eval-scoring-purity.test.ts`. Covers: AC-27, AC-29, AC-31, AC-33. Check: `pnpm exec vitest run test/eval-scoring-purity` is green.
3. `server/test/eval-snapshot.test.ts`. Covers: AC-40, AC-42 (frozen-inputs part). Check: `pnpm exec vitest run test/eval-snapshot` is green. Sanity check: temporarily change the fake's `runCases` to build rows from `this.cases` (live). Both tests must fail on the `'EDITED PR'`/`pass` assertions. Then revert. This proves the test can catch a leak.
4. `server/package.json`: add the `verify:l06` script from Design. Change nothing else (no dependency, no lockfile change). Covers: user request. Check: `cd server && pnpm verify:l06` exits 0. Without Docker, the summary shows the 5 `.it` files skipped and 8 hermetic files passed (13 in total). The output lists no unrelated file, in particular no `git-adapter-safety`.
5. `server/README.md`: the `### verify:l06` subsection under `## Testing`. Covers: docs request. Check: the link to `specs/2026-12-12-eval-pipeline.md` resolves, and the command text matches `package.json` exactly.
6. **Final checks**, with no file changes:
   - `cd server && pnpm verify:l06` passes.
   - `pnpm typecheck` passes on its own.
   - The unit lane `pnpm exec vitest run --exclude '**/*.it.test.ts'` shows no new failure (known: `git-adapter-safety.test.ts` may fail locally, `server/INSIGHTS.md:97,135`).
   - If Docker is running, `pnpm verify:l06` shows the 5 eval `.it` files **executed, not skipped**, and green. Report the observed counts.
   - `git status` lists only the 5 files above. The unrelated client `FindingCard`/`styles.ts` change stays out of this commit.
7. **PR description text**: paste it into the PR (the session running `/pr-self-review` / PR creation does this):
   > `cd server && pnpm verify:l06` is a model-free check of the Eval Pipeline (SPEC-03). It runs the server typecheck, then the eval tests: scoring (file match + line overlap, `must_not_flag` lowers precision, scoring imports nothing that can call a model), runs execute the frozen case snapshot even after cases are edited or deleted, the server and client `contracts/eval.ts` copies are byte-identical, and the SPEC-03 spec file exists. The eval integration tests (migrations + routes, testcontainers) run when Docker is available and skip otherwise.

`server/INSIGHTS.md` is written by the main session after implementation (`/engineering-insights`), not by the implementer.

### 4. Waves (multi-agent only)
Not applicable (single agent).

### 5. Risks / rollback
- **Skip-worktree `server/package.json`** (`.github/workflows/server-unit.yml:96-98`): the script edit could silently never be committed. Step 0 checks this and stops for the user.
- **CI does not trigger on a client-only edit** of `contracts/eval.ts`: `server-unit.yml:19-27` filters on `server/**` and `reviewer-core/**` only. The parity test still runs on every server change and in `verify:l06`. Adding the client path to the filter is outside this plan's globs (Open question 1).
- **Vitest filter semantics**: filters are path substrings. If a future file under `test/` starts with `eval` but is not an eval test, it gets pulled in. That is acceptable, and the naming convention makes it unlikely. Fallback: list explicit file paths.
- **Timing in snapshot test 2**: `GatedLLM` blocks every call until `release()`, so the edits always land before any model call. This needs no fake timers (`server/INSIGHTS.md:92`).
- **Long runtime with Docker**: the `.it` suites start Postgres (`vitest.config.ts:16-17`, 120 s timeouts), so `verify:l06` takes minutes with Docker and seconds without it.
- Rollback: delete the 3 test files, the script line and the README subsection. No data, schema or runtime impact.

### 6. Test plan
- Unit (new): `eval-artifacts.test.ts`, `eval-scoring-purity.test.ts`, `eval-snapshot.test.ts`.
- Unit (existing, in `verify:l06`): `eval-scoring`, `eval-run-executor`, `eval-contracts`, `eval-helpers`, `llm-eval-provider`.
- Integration (existing, Docker-gated, in `verify:l06`): `eval.it`, `eval-runs.it`, `eval-repository.it`, `eval-sensitivity.it`, `seed-evals.it`.
- e2e: none (no UI change).
- Deliberately not covered:
  - comparing other vendor files (they differ on purpose);
  - `eval:quality`;
  - a real-model sensitivity run (AC-78, manual);
  - the client UI.

AC coverage. Only the SPEC-03 ACs in `verify:l06`'s scope are listed. Every other SPEC-03 AC is already implemented and tested by the existing eval files, which `verify:l06` also runs.

| AC | step(s) | test (level, file, what it asserts) |
|----|---------|------------------------------------|
| AC-27 | 2 (+ existing) | unit, `eval-scoring-purity.test.ts`: file match + overlap counts `must_find_matched 1`. Existing `eval-scoring.test.ts:73-121`: `./`, no tolerance, missing end line, different file |
| AC-28 | existing | unit, `eval-scoring.test.ts:103-115`: one finding satisfies two expectations and vice versa |
| AC-29 | 2 (+ existing) | unit, `eval-scoring-purity.test.ts`: a case with a `must_not_flag` hit fails. Existing `eval-scoring.test.ts:124-152` |
| AC-31 | 2 | unit, `eval-scoring-purity.test.ts`: the `scoring.ts`/`constants.ts` import allowlist; results are not Promises |
| AC-33 | 2 (+ existing) | unit, `eval-scoring-purity.test.ts`: findings → `scoreCase` → `aggregateRun`, precision 1 → 0.5 with one hit. Existing `eval-scoring.test.ts:197-209` |
| AC-40 | 3 (+ existing) | unit, `eval-snapshot.test.ts`: edits or deletions after `startRun` do not reach the model input or the scored result. Integration, `eval-runs.it.test.ts:132` (Docker) |
| AC-42 | 3 (frozen-inputs part) + existing | unit, `eval-snapshot.test.ts`: the prompt contains only snapshot inputs. Existing `eval-run-executor.test.ts:73-89`: one call, `maxRetries 0` |
| AC-92 | existing | unit, `eval-scoring.test.ts:132-137` |
| (rule) contract parity | 1 | unit, `eval-artifacts.test.ts`: both `contracts/eval.ts` byte-equal; both barrels export it |
| (request) spec exists | 1 | unit, `eval-artifacts.test.ts`: `server/specs/2026-12-12-eval-pipeline.md` exists |

No AC in scope is left without a task or a test. All tests are written by the implementer (`test-writer` skipped).

### 7. Open questions
1. (Answered: yes, added in a separate commit.) Should `.github/workflows/server-unit.yml` `paths:` also list `client/src/vendor/shared/contracts/eval.ts`, so a client-only contract edit triggers the parity test? This is outside the agreed globs, so it is a follow-up with the user's OK. Recommended: yes, in a separate small commit.
2. If Step 0 finds `server/package.json` skip-worktree: may the session run `git update-index --no-skip-worktree server/package.json` and commit only the `verify:l06` line (by reviewing the full diff first)? The user decides.

### 8. Execution manifest

#### S1: Add the eval artifacts test (contract parity + spec existence)   (single pass, owner: implementer-backend)
- owned globs: `server/test/eval-artifacts.test.ts`
- covers: contract-parity rule, spec existence
- skills_applied: `unit-testing`, `typescript-expert`
- acceptance checks: `cd server && pnpm exec vitest run test/eval-artifacts` green; no vendor file edited
- test files: `server/test/eval-artifacts.test.ts`
- insights refs: `server/INSIGHTS.md:23`, `server/INSIGHTS.md:55` (diff both vendor copies), `server/INSIGHTS.md:100`
- depends on: Step 0 preflight
- context:
  - Compare only `server/src/vendor/shared/contracts/eval.ts` vs `client/src/vendor/shared/contracts/eval.ts`, as Buffers (`Buffer.equals`). On failure, report the first differing line.
  - Assert the line `export * from './contracts/eval.js';` appears in `server/src/vendor/shared/index.ts` (`:25`) and `client/src/vendor/shared/index.ts` (`:26`). Line order differs between them, so do not compare whole files.
  - Assert `server/specs/2026-12-12-eval-pipeline.md` exists and contains `SPEC-03` or `Status:`. Read the file's header first to pick a stable marker.
  - Resolve every path via `fileURLToPath(new URL('…', import.meta.url))`.
  - Do not compare `eval-ci.ts`, `knowledge.ts`, `trace.ts`, `productionize.ts`, `adapters.ts`; they differ on purpose.
  - Put an expected-behaviour comment before each assertion. No snapshots.

#### S2: Add the scoring purity and precision test   (single pass, owner: implementer-backend)
- owned globs: `server/test/eval-scoring-purity.test.ts`
- covers: AC-27, AC-29, AC-31, AC-33
- skills_applied: `unit-testing`, `typescript-expert`, `onion-architecture` (purity = domain ring)
- acceptance checks: `pnpm exec vitest run test/eval-scoring-purity` green
- test files: `server/test/eval-scoring-purity.test.ts`
- insights refs: `server/INSIGHTS.md:26` (kept by object identity), `server/INSIGHTS.md:93` (Severity uppercase)
- depends on: none
- context:
  - `scoring.ts:1-17` imports only types from `@devdigest/shared` plus `./constants.js`. Read `constants.ts` to set its allowlist.
  - Collect specifiers with regexes for `from '…'`, `import '…'`, `import(` and `require(`. Assert ⊆ allowlist, and that the text contains none of `reviewer-core`, `adapters`, `LLMProvider`, `fetch(`, `process.env`.
  - `scoreCase({ expectations, kept, returned, ranges })` (see `eval-scoring.test.ts:43-44`): `returned = [...kept, ...dropped]` from the same objects. Ranges: `new Map([['a.ts', [[1, 100]]]])`.
  - `aggregateRun([{ status, counts }])` gives precision `tp / (tp + hits)` (`scoring.ts:145`).
  - Run A: `must_find a.ts:5` + finding `a.ts:5` gives precision 1, pass. Run B: add `must_not_flag a.ts:9` + finding `a.ts:9`. That gives precision 0.5, recall 1, case `fail`.
  - Assert `scoreCase`/`aggregateRun` results are not Promises.
  - Finding fixtures need uppercase `severity`.

#### S3: Add the hermetic snapshot-freeze test   (single pass, owner: implementer-backend)
- owned globs: `server/test/eval-snapshot.test.ts`
- covers: AC-40, AC-42 (frozen inputs)
- skills_applied: `unit-testing`, `typescript-expert`, `onion-architecture` (application-ring test with fakes, no `Container`)
- acceptance checks: `pnpm exec vitest run test/eval-snapshot` green, and the temporary "runCases reads live cases" mutation makes both tests fail (then reverted)
- test files: `server/test/eval-snapshot.test.ts`
- insights refs: `server/INSIGHTS.md:23` (fakes not type-checked), `server/INSIGHTS.md:92` (ScriptedLLMProvider, GatedLLM, `includes()` on prompts), `server/INSIGHTS.md:93`
- depends on: none
- context:
  - `EvalService.startRun` (`service.ts:224-269`) calls `listConfirmedCases` once, then `createRun({ agentId, config, datasetVersion, startedAt, cases: [{ caseId, snapshot: { name, inputs, expectations } }] })`, then `void runner.execute({ runId, agentConfig, skillBlocks, llm })`. The deps shape is at `service.ts:45-54`. `EvalRunRunner` reads rows via `store.runCases` (`run-executor.ts:18-25`).
  - The real repo freezes via the jsonb write (`repository.ts:443`), so the fake's `createRun` must `structuredClone` the snapshots. `listConfirmedCases` returns `structuredClone(this.cases)`. Edits and deletes replace objects and never mutate them.
  - Fake store method list and types: `types.ts:120-168`. Copy the recording style from `eval-run-executor.test.ts:36-57`, and the `deps()` shape for `EvalRunRunner` from `:63-69` (`parseUnifiedDiff`, fixed clock, `timeoutMs`, a no-op log).
  - Data:
    - Two cases with `inputs = { diff: diffFor('src/a.ts'), files: [], pr_title: 'Original PR', pr_description: 'd' }` and `expectations = [{ kind: 'must_find', file: 'src/a.ts', start_line: 11, end_line: 11 }]`.
    - The model is `new ScriptedLLMProvider(() => reviewOf([{ file: 'src/a.ts', line: 11 }]))` (test 1) or `new GatedLLM(...)` (test 2). Both come from `./helpers/eval.js` / `./helpers/scripted-llm.js`.
    - The edit sets `pr_title: 'EDITED PR'` and the expectation to line 12. The delete removes case-1.
  - Test 1 uses a deferred runner stub that captures args, then runs the real `EvalRunRunner` after the edits. Test 2 uses the real runner wrapped to capture its promise, plus `GatedLLM.release()` after the edits.
  - Assert:
    - the `createRun` snapshots equal the start state;
    - `listConfirmedCases` was called once;
    - there were 2 model calls;
    - every call's text includes `'Original PR'` and never `'EDITED PR'`;
    - both results are `pass`, `completed.metrics.recall === 1`, and `failed === null`.
  - No `as any`, no `as unknown as Container`. Fixed clock.

#### S4: Add the `verify:l06` script   (single pass, owner: implementer-backend)
- owned globs: `server/package.json`
- covers: user request (single command)
- skills_applied: `typescript-expert`
- acceptance checks:
  - `cd server && pnpm verify:l06` exits 0. Without Docker, there are 13 files: 8 hermetic files pass and 5 `.it` files are skipped. No `git-adapter-safety` in the output.
  - `git diff server/package.json` shows only the new script line.
  - No lockfile change.
- test files: runs `test/eval*`, `test/llm-eval-provider.test.ts`, `test/seed-evals.it.test.ts`
- insights refs: `server/INSIGHTS.md:97`, `server/INSIGHTS.md:100-101`
- depends on: S1, S2, S3, and the Step 0 skip-worktree answer
- context: add after `"test": "vitest run"` (`server/package.json:12`):
  `"verify:l06": "pnpm run typecheck && vitest run test/eval test/llm-eval-provider test/seed-evals"`.
  Vitest CLI filters are path substrings, and `vitest.config.ts:14` limits matches to `*.test.ts`. If the filters match an unexpected file count, switch to explicit file paths.

#### S5: Document `verify:l06` in the server README   (single pass, owner: implementer-backend)
- owned globs: `server/README.md`
- covers: docs request
- skills_applied: none
- acceptance checks: the subsection exists under `## Testing`; its command matches `package.json`; the spec link resolves
- test files: none
- insights refs: none
- depends on: S4
- context: append `### verify:l06` after `server/README.md:275`. In 4-8 lines, cover:
  - what it checks (the Goals list);
  - `cd server && pnpm verify:l06`;
  - no model call or network, and the `.it` suites skip without Docker;
  - in a fresh worktree, run `cd ../reviewer-core && npm ci` first;
  - link `specs/2026-12-12-eval-pipeline.md`.

#### S6: Final verification and PR text   (single pass, owner: implementer-backend)
- owned globs: none (no edits)
- covers: all of the above
- skills_applied: none
- acceptance checks:
  - `cd server && pnpm verify:l06` green and `pnpm typecheck` green.
  - The unit lane `pnpm exec vitest run --exclude '**/*.it.test.ts'` has no new failures (`git-adapter-safety` may fail locally).
  - With Docker running, the 5 eval `.it` files execute and pass. Report the counts.
  - `git status` shows only the 5 planned files. The client `FindingCard`/`styles.ts` change is not staged.
- test files: none new
- insights refs: `server/INSIGHTS.md:97`, `server/INSIGHTS.md:135`
- depends on: S1-S5
- context: hand the PR-description paragraph from section 3, step 7, to the session that opens the PR. `INSIGHTS.md` is written by the main session afterwards.

| wave | tasks | status (pending/done) | check after the wave |
|------|-------|-----------------------|----------------------|
| 1 (single pass) | Step 0, S1, S2, S3, S4, S5, S6 | pending | `cd server && pnpm verify:l06` and `pnpm typecheck` green; `.it` executed when Docker is up |

Next step for the executing session: wave 1 (single pass), starting with Step 0 preflight.
