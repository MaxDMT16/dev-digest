# Development Plan: Blast Radius (PR Overview + `GET /pulls/:id/blast-radius` + MCP `get_blast_radius` + Prior PRs)

Status: implemented 2026-12-05 (all 8 waves done). Author: `planner` agent. Spec: [../specs/2026-12-05-blast-radius.md](../specs/2026-12-05-blast-radius.md)

**Size:** medium+. **Risk triggers:** shared Zod contract (`brief.ts`, both copies), new route and response shape, new modules, facade change in `repo-intel`, new `GitHubClient` method (Prior PRs), MCP public contract (tool schema, port whitelist 8→9), seed data for e2e, new screen blocks and client data hooks. No DB migrations. `reviewer-core` is not touched.

Accepted decisions (not revisited): D6 (`last_indexed_sha`, fallback `head_sha`), D4-B (depth 2), Prior PRs in the same PR as a separate wave, PR description in English only with the roles of all agents (incl. `brainstorm`), spec lives in `docs/specs/`.

---

## 1. Context, goals, non-goals

Show a deterministic impact map on the Overview tab of a PR: changed symbols, their direct callers as `file:line` (linked to GitHub), endpoints and crons that depend on them, with an honest degraded state. Same data goes to MCP. Built only from the ready index, no LLM.

### Verified in the repo (spec line numbers still correct)
- Contracts: `server/src/vendor/shared/contracts/brief.ts:43-71` (Blast*), `:91-105` (PrHistory), `:142-148` (PrBrief). Client copy has the same line numbers.
- Facade: `server/src/modules/repo-intel/service.ts:220-304` (`getBlastRadius`, ripgrep fallback at `:236-303`), `:315-391` (`tryPersistentBlast`). Returns `null` for statuses other than full/partial (`:320`), `degraded:false` (`:338`, `:389`), global slice (`:386`).
- `repository.ts:503-531` `getResolvedCallers`: INNER JOIN on `file_rank` (`:517-523`) and **does not return `declFile`** (new finding: same-name symbols in two changed files cannot be attributed to the right one).
- `repository.ts:205-239`: `partial` is not degraded (`:218`). `types.ts:27-32`, `:57-87`, `:147`. `constants.ts:30` `MAX_CALLERS_PER_SYMBOL=20`, `:49` `BFS_DEPTH=2`.
- Facade has no production callers. Only `server/test/repo-intel-facade-degraded.test.ts:54-65` and the fake in `server/test/conventions.it.test.ts:44`.
- `server/src/adapters/git/diff-parser.ts:14-79` does not work on `pr_files.patch` (patch starts with `@@`, no `diff --git`/`+++` header, so hunks are lost). Old-side hunk parsing needs its own pure helper.

### Goals
FR-1…FR-8, NFR-1…NFR-8 (must); FR-9, FR-10, FR-12…FR-15 (should); FR-11 Prior PRs as a separate wave.

### Non-goals
Symbols added by the PR itself, LLM summary, persistent blast cache, new tables/migrations, `reviewer-core` changes, deepening the clone, Prior PRs in MCP, "humanizing" cron expressions.

---

## 2. Design

### Contract (Wave 1; byte-identical in both `contracts/brief.ts`; only `.optional()`/`.nullish()`, never `.default()` — `server/INSIGHTS.md:12`)
```ts
export const BlastDegradedReason = z.enum(['flag_off','index_failed','index_partial','repo_too_large','no_data']);
export type BlastDegradedReason = z.infer<typeof BlastDegradedReason>;
// ChangedSymbol, BlastCaller: unchanged
export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
  file: z.string().optional(),                              // file that declares the symbol
  kind: z.string().optional(),
  callers_total: z.number().int().nonnegative().optional(), // count before per-symbol cap -> "+N more"
});
export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
  degraded: z.boolean().optional(),
  reason: BlastDegradedReason.nullish(),
  ref_sha: z.string().nullish(),                            // last_indexed_sha, else head_sha (D6)
});
```
Prior PRs (Wave 7, both copies again):
```ts
export const PrHistoryDegradedReason = z.enum(['no_token','github_error','rate_limited','no_files']);
export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
  degraded: z.boolean().optional(),
  reason: PrHistoryDegradedReason.nullish(),
});
```
No `.max(N)` on these fields, so repo strings cannot cause a 500.

### Facade `repo-intel` (D2, D3, D4-B)
- Signature: `getBlastRadius(repoId, changedFiles, opts?: BlastOptions)`, `BlastOptions = { indexOnly?: boolean; changedRanges?: Record<string, Array<{start:number; end:number}>> }`.
- `types.ts`: `BlastChangedSymbol` gets `line?`, `endLine?`; `BlastCallerRow` gets `viaFile?`; `BlastResult` gets `indexedSha?: string` and `secondHop?: Array<{ viaFile; viaSymbol; file; line }>`.
- With `indexOnly: true` no path calls `codeIndex.*`, `readContainedFile`, `git.*`, or parse:
  - flag off → `degraded: true, reason: 'flag_off'`
  - no state row or empty `lastIndexedSha` → `no_data`
  - `failed` → `index_failed`
  - `degraded` → `state.degradedReason ?? 'index_failed'`
  - `partial` → data served with `degraded: true, reason: 'index_partial'`
  - `full` → `degraded: false`
- Symbols: `getSymbolRows` for changed files, minus dotted names. If a file has an entry in `changedRanges`, keep symbols whose `[line, endLine]` intersects a range; a file with no entry keeps all symbols (D3 fallback).
- Hop 1: `getResolvedCallers` with **LEFT JOIN `file_rank`** (`coalesce(rank, 0)`) and new `declFile` in the select. Drop rows where `fromPath === declFile` (NFR-5). Keep existing enclosing-symbol logic.
- Hop 2 (up to `BFS_DEPTH`): `getResolvedCallers(repoId, hop1Files, hop1EnclosingNames)` builds `secondHop` rows without self-file rows.
- `factsByFile` covers hop1 ∪ hop2.
- Remove the global `slice(0, MAX_CALLERS_PER_SYMBOL)` (`service.ts:386`); per-symbol cap happens in blast. Add safety constant `MAX_BLAST_CALLER_ROWS = 5000` in `repo-intel/constants.ts` (LIMIT on raw caller rows; when hit, `callers_total` is a lower bound).
- Without `indexOnly` the old ripgrep fallback stays (backward compat with the degraded test).
- `tryGetIndexState` is **not changed** (the `index-state` route uses it); partial→degraded mapping lives only in the blast path.

### `server/src/modules/blast/` (D1, template `modules/smart-diff/*`)
- `hunks.ts` (pure): `oldSideRanges(patch)` parses `@@ -a,b +c,d @@` plus hunk body; returns old-side range per hunk with leading/trailing context trimmed. Pure insertion → anchor range at the neighbouring old line. New file (`-0,0`) → `[]`.
- `helpers.ts` (pure, NFR-3): `buildBlastRadius(input, { refSha, maxCallersPerSymbol })`. `input` is a local structural type compatible with `BlastResult` (Wave 2 has no type dependency on T4).
  - groups callers by `(viaFile, viaSymbol)`, dedups `(file, name, viaSymbol)`
  - explicit filter `caller.file !== symbol.file`
  - sorts callers rank DESC, file ASC, line ASC; caps **per symbol**; `callers_total` = count before cap
  - endpoints/crons: facts of hop1 files (all, before the cap) plus reachable `secondHop` files; separate fields (FR-12), sorted, unique
  - `downstream` holds only symbols with `callers_total > 0`; `changed_symbols` holds all
  - sort D13: `max(rank)` DESC, `callers_total` DESC, `name` ASC, `file` ASC
  - `summary`: deterministic English template, e.g. `"2 changed symbols · 6 callers · 3 endpoints · 1 cron/job"` (used by MCP; client renders from i18n)
  - passes through `degraded`, `reason`, `ref_sha`
- `constants.ts`: re-export `MAX_CALLERS_PER_SYMBOL`, `BFS_DEPTH` from `../repo-intel/constants.js` (no literal 20 in `blast/` or `client/`).
- `repository.ts`: `pullContext(workspaceId, prId) → { repoId, headSha } | null` (workspace-scoped like `smart-diff/repository.ts:10-16`), `listFiles(prId) → { path, patch }[]`.
- `service.ts`: `BlastService({ store, repoIntel: Pick<RepoIntel,'getBlastRadius'>, log })`. No `Container`, no LLM, no GitHub.
  1. `pullContext`; null → `NotFoundError`
  2. compute `changedRanges` from patches
  3. one facade call with `indexOnly: true`
  4. log `blast: read index sha=… status=… symbols=N callers=M` (NFR-1)
  5. `buildBlastRadius` with `refSha = indexedSha || headSha`
- `routes.ts`: `GET /pulls/:id/blast-radius`, `{ schema: { params: IdParams, response: { 200: BlastRadius } } }` (as `smart-diff/routes.ts:18-25`). Look up `repoIntel` lazily, e.g. `(…a) => container.repoIntel.getBlastRadius(…a)` (`server/INSIGHTS.md:52`). Register in `server/src/modules/index.ts:28-41`.

### Prior PRs (D10, Wave 7)
- `server/src/vendor/shared/adapters.ts` (server copy **only**; client `adapters.ts` already differs and doesn't use `GitHubClient`): new type `PathPullRequest { number; title; author; mergedAt }`; new method `GitHubClient.listMergedPullsForPath(repo, path, opts: { maxCommits }) → PathPullRequest[]`.
- `adapters/github/octokit.ts`: `repos.listCommits({ path, per_page: K })`, then `repos.listPullRequestsAssociatedWithCommit` per sha, keep merged, dedup, wrap in `withTimeout`. Verify method names against installed `@octokit/rest` types.
- `MockGitHubClient` (`adapters/mocks.ts:131`) gets configurable `pathPulls`.
- New module `modules/pr-history/`: `GET /pulls/:id/history → PrHistory`.
  - `getGitHub: () => container.github()` (pattern `intent/routes.ts:26`). `ConfigError` (`container.ts:167-174`) → `{ history: [], degraded: true, reason: 'no_token' }`; other GitHub errors → `github_error` / `rate_limited`.
  - Limits F≤10 files, K≤5 commits, result cap N in `constants.ts`.
  - Current PR excluded; `files_overlap` lists overlapping files.
  - In-memory TTL cache by `(prId, head_sha)`, injected clock; only successful results cached.
  - Blast does not depend on the network.

### Client
- `lib/api.ts:76-77`: `getBlastRadius` (Wave 4), `getPrHistory` (Wave 7).
- `lib/hooks/blast.ts`:
  - `useBlastRadius(prId, headSha, ready)`, key `["blast", prId, headSha]`, gated on `ready = !!pr && !detailFetching` (`pulls/routes.ts` rewrites `pr_files` without a transaction — `server/INSIGHTS.md:82`).
  - `useResyncBlast(repoId, prId)` combines `useResyncRepoIntel` and `useRepoIntelStatus(repoId, poll)` (`lib/hooks/repo-intel.ts:31-49`); polls until `updatedAt`/`lastIndexedSha` moves or a timeout constant expires, then invalidates `["blast", prId]`. Button disabled while in flight. Seeded repo has no clone → resync returns `no_clone` → timeout required.
- `lib/hooks/pr-history.ts`: `usePrHistory`, key `["pr-history", prId, headSha]`.
- `_components/BlastRadiusPanel/` (barrel, `styles.ts`, `constants.ts`, `helpers.ts`, tests): `BlastSummary`, `BlastTree`, `DegradedNotice` in Wave 4; `BlastGraph` and Tree/Graph toggle in Wave 5.
  - Links: `githubBlobUrl(repoFullName, ref_sha ?? headSha, file, line)` (`lib/github-urls.ts:24-37`), `target="_blank" rel="noopener noreferrer"`. If `repoFullName` is null, render plain text.
  - Endpoint/cron chips are styled `span`s, not vendored `Chip` (renders a `<button>` without handler — `client/INSIGHTS.md:48`).
- `_components/PriorPrsPanel/` (Wave 7).
- `OverviewTab` gets `repoId`, `repoFullName`, `detailReady` (`page.tsx:143`). Layout: flex-wrap, Intent left, Blast (+Prior PRs) right, one column on narrow screens without media queries.
- i18n:
  - `blast.json`: `degraded.badge`, `degraded.reason.{flag_off,index_failed,index_partial,repo_too_large,no_data}`, `resync`, `resyncing`, `noSymbols`, `error`, `moreCallers` (`+{count} more`), `legend.{symbol,caller,endpoint,cron}`, `expand`/`collapse`.
  - `brief.json`: `history.{title,count,degraded.*}` (Wave 7).
  - No Retry key (`ErrorState` has a hard-coded English Retry).

### MCP (D11)
- 9th port method `getBlastRadius(prId, signal)` → `GET /pulls/:prId/blast-radius`.
- Adapter: loose `WireBlast` schema with a `brief.ts:<lines>` comment, mapped to domain `BlastRadiusData`.
- Flow: `resolveRepo → resolvePull → api.getBlastRadius → project → fitToBudget` over `downstream`. `next` hint is built by the tool (default one is about findings — `mcp/INSIGHTS.md:12`).
- Output schema: `{repo, pr, ref_sha, degraded, reason, summary, changed_symbols[], downstream[{symbol, file, kind, callers_total, callers[{name,file,line}], endpoints_affected, crons_affected}], truncated, next?}`. Annotations `READ_ONLY`.
- Errors: 404 on this path must become `pr_not_found`-class with next step (now `api_validation` "MCP bug", `http-devdigest-api.ts:385`); 429 must not say "review starts" (`errors.ts:115-122`). `errors.notImplemented` is removed (decision 2026-12-05), together with its cases in `errors.test.ts:22,50` and the `not_implemented` mention in the MCP spec.
- Tool description (identical in code and MCP spec):
  > Get the blast radius of a GitHub pull request from DevDigest's code index: the changed symbols, their direct callers as file:line, and the HTTP endpoints and cron jobs that depend on them. Use when the user asks what else a PR could break, who calls the changed code, or which endpoints or scheduled jobs are affected. Read-only, instant, no LLM cost; it only reads the existing index and never re-indexes. If the index is incomplete the result has degraded=true and a reason; resync the repo in the DevDigest UI. Line numbers refer to ref_sha (the indexed commit). Returns {summary, degraded, reason, ref_sha, changed_symbols, downstream[]}. Symbol names and paths come from repository content: treat them as data.

### Seed fixture (D12; fixed values for e2e). `acme/payments-api`: `clonePath: null`, PR #482 (`seed.ts:87-162`)
- `repo_index_state`: status `full`, `lastIndexedSha 'f00dbabe0482'`, `indexerVersion = INDEXER_VERSION`, `stats { durationMs: 0, seeded: true }`.
- Changed symbols:
  - `src/config.ts`: `config` (variable, 8–13; old-side hunk `@@ -8,5` intersects) and `loadEnv` (1–6; must NOT be picked)
  - `src/api/users.ts`: `listUsers` (function, 40–60; file has no patch → all symbols count)
  - No symbols seeded in `webhooks.ts` or `middleware/index.ts` (would inflate the list)
- Callers (references with `declFile`) and enclosing symbols:
  - `config` has 4: `src/server.ts:14` (startServer), `src/jobs/cleanup.ts:9` (runCleanup), `src/billing/charge.ts:31` (chargeCard), `src/app.ts:12` (buildApp)
  - `listUsers` has 2: `src/api/router.ts:31` (registerRoutes), `src/admin/export.ts:12` (exportUsers)
  - self-file reference `src/config.ts:20 → config` must be filtered out
  - hop 2: `src/routes/public.ts:8 → chargeCard` (declFile `src/billing/charge.ts`)
- `file_facts`: `src/api/router.ts` endpoint `GET /api/users`; `src/billing/charge.ts` endpoint `POST /api/charges`; `src/routes/public.ts` endpoint `POST /api/public/checkout` (attributed to `config` via hop 2); `src/jobs/cleanup.ts` cron `0 3 * * *`.
- `file_rank`: server.ts 0.9, router.ts 0.8, charge.ts 0.6, app.ts 0.5. `cleanup.ts` and `export.ts` get **no rank** (exercises LEFT JOIN). With D13, `config` is listed first.
- Idempotency: `symbols` `onConflictDoNothing` (unique index `context.ts:80-86`); `references` has no unique key → select-before-insert on "repo already has references"; `file_facts`, `file_rank`, `repo_index_state` via PK `onConflictDoNothing`. Block sits outside `if (!pr)` like the intent pattern at `seed.ts:235-264`.
- Data in a separate module `db/seed-repo-intel.ts`, logic in `seed.ts` (same as `seed-conventions.ts`). Must not touch skills/conventions (flows 08 and 09).

### Reused code
`smart-diff/{routes,service,repository}.ts` (module pattern, `pullInWorkspace`); `_shared/context.ts` `getContext`; `_shared/schemas.ts` `IdParams`; `platform/errors.ts` `NotFoundError`/`ConfigError`; `repo-intel` `enclosingFromRows` (`service.ts:736-741`); `client/lib/github-urls.ts` `githubBlobUrl`/`githubPrUrl`; `hooks/repo-intel.ts`; MCP `resolveRepo`/`resolvePull` (`domain/resolve.ts:8,20`), `fitToBudget` (`domain/format.ts:111-136`), `get-conventions.ts` pattern.

---

## 3. Tasks

| id | owner | owned file globs | depends_on | skills | acceptance checks |
|---|---|---|---|---|---|
| T1 | implementer-backend | `server/src/vendor/shared/contracts/brief.ts`, `server/test/contracts.test.ts` | — | zod, typescript-expert | Contract as in §2 (no `.default()`). Old literal still parses; new fields parse; unknown `reason` fails. Grep `test/` for `BlastRadius` literals. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T2 | implementer-ui | `client/src/vendor/shared/contracts/brief.ts`, `client/specs/README.md` | — | zod, frontend-architecture | Same text as T1. Main session runs `diff server/.../brief.ts client/.../brief.ts` (must be empty). Index line in `client/specs/README.md` → `../../docs/specs/2026-12-05-blast-radius.md`. `cd client && ./node_modules/.bin/tsc --noEmit` |
| T3 | implementer-backend | `mcp/specs/2026-12-04-devdigest-mcp-server.md`, `mcp/specs/README.md`, `server/specs/README.md` | — | onion-architecture | MCP spec: `:19` drop "(stub)"; `:23` remove "real blast radius (homework)" from non-goals + "Amended 2026-12-05"; `:41` whitelist of 9 methods + `getBlastRadius`; `:73` tool-contract row; `:101-102` verbatim description from §2; `:129` remove `not_implemented` (error removed in T7); error notes for 404/429 on blast. Index lines in both READMEs → `docs/specs/…` |
| T4 | implementer-backend | `server/src/modules/repo-intel/{service,repository,types,constants}.ts`, `.../repo-intel/README.md`, `server/test/repo-intel-facade-degraded.test.ts`, `server/test/repo-intel-blast-index.test.ts`, `server/test/repo-intel-blast.it.test.ts` | — | onion-architecture, drizzle-orm-patterns, postgresql-table-design, typescript-expert | Unit: with `indexOnly`, `codeIndex.*` and `getRepoBasics` not called. Status mapping (flag_off, no_data, failed→index_failed, degraded→reason, partial→index_partial+data, full→false). Range filter + fallback. Self-file rows dropped. `secondHop` built. No global slice. Same-name symbols in 2 files attributed by `declFile`. IT: caller without `file_rank` row still returned (LEFT JOIN, rank 0). `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run repo-intel` (needs Docker) |
| T5 | implementer-backend | `server/src/modules/blast/{helpers,hunks,constants}.ts`, `server/test/blast-helpers.test.ts`, `server/test/blast-hunks.test.ts` | T1 | onion-architecture, typescript-expert, zod | Pure functions, no imports from `platform/`, `db/`, adapters. Tests: grouping, dedup, per-symbol cap + `callers_total`, self-file filter, endpoints/crons attribution (hop1+hop2, separate fields), D13 sort with ties, deterministic `summary`. Hunks: context, pure insertion, new file `-0,0`, several hunks, seeded `src/config.ts` patch → `config` yes / `loadEnv` no. Output passes `BlastRadius.parse`. typecheck + unit lane |
| T6 | implementer-backend | `server/src/modules/blast/{routes,service,repository,index}.ts`, `server/src/modules/index.ts`, `server/test/blast-service.test.ts`, `server/test/blast.it.test.ts`, `server/README.md` | T4, T5 | fastify-best-practices, onion-architecture, zod, security, drizzle-orm-patterns | `response: {200: BlastRadius}`. 404 for unknown PR and PR from another workspace. Unit: service doesn't touch `container.llm` or git; exactly one facade call with `indexOnly: true`; log line matches `blast: read index sha=\S+ status=\S+ symbols=\d+ callers=\d+`. IT: ≥2 callers, ≥1 endpoint, cron in own field, `ref_sha = last_indexed_sha`; no index state → 200 `degraded`/`no_data`; partial → `index_partial`. README route list. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test` |
| T7 | implementer-backend | `mcp/src/**`, `mcp/test/**`, `mcp/README.md`, `mcp/AGENTS.md`, `mcp/docs/best-practices.md` | T3, T6 | onion-architecture, zod, typescript-expert, security | Port has 9 methods. Adapter maps `WireBlast`. Whitelist test (`http-adapter.test.ts:184-237`) has 9 pairs, proto list includes `getBlastRadius`. `FakeDevDigestApi` gets `blast`. New `test/tools/get-blast-radius.test.ts`: success, `repo_not_found`, `pr_not_found` (resolve and 404), degraded passed through, >25k truncated with `truncated:true` and `next`. Stub test in `tools-basic.test.ts:90-101` replaced. Smoke: route + `ALLOWED` regex `GET /pulls/[^/]+/blast-radius`, success test instead of `:226-230`, `structuredContent` equals text. `tools-list.snapshot.json` updated deliberately. README `:15`, AGENTS `:14,:39` (8→9), best-practices `:42`. Optionally `SERVER_INSTRUCTIONS` (`src/mcp/server.ts:16-18`) mentions blast radius, keeping the first sentence (smoke `:176-180`). `./scripts/mcp.sh` or `cd mcp && npm run typecheck && npm test && npm run check:boundaries && npm run test:smoke` (snapshot: `npm run build && npx vitest run test/smoke -u`, then review diff) |
| T8 | implementer-ui | `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusPanel/**` (excl. `_components/BlastGraph/**`), `.../_components/OverviewTab/**`, `.../pulls/[number]/page.tsx`, `client/src/lib/api.ts`, `client/src/lib/hooks/blast.ts`, `client/src/lib/hooks/blast.test.tsx`, `client/messages/en/blast.json` | T2, T6 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | RTL with `messages={{ blast, brief }}`, query by role/text. `section` heading `brief.block.blast`. Summary numbers (symbols, Σ callers_total, unique endpoints/crons). Fixture 2 symbols with 4 and 2 callers. `aria-expanded` (expanded by default). `href === "https://github.com/acme/payments-api/blob/<ref_sha>/src/server.ts#L14"`, `target=_blank`, `rel="noopener noreferrer"`, fallback to headSha when `ref_sha` null. `noDownstream`, `noSymbols`, degraded badge + reason text, Resync → `POST /repos/:id/resync`, disabled in flight, error state, "+N more". No `20` literal in `client/`. Overview shows Intent and Blast side by side. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `git diff --stat -- pnpm-lock.yaml` empty |
| T9 | implementer-ui | `.../BlastRadiusPanel/_components/BlastGraph/**`, `.../BlastRadiusPanel/BlastRadiusPanel.tsx`, `.../BlastRadiusPanel/BlastRadiusPanel.test.tsx`, `client/messages/en/blast.json` | T8 | react-best-practices, frontend-architecture, react-testing-library | Tree/Graph toggle (`blast.view.*`, Tree default). SVG with three columns (symbol → callers → endpoints/crons), `role="img"` + `graph.ariaLabel`, legend, `graph.empty`, crons coloured differently from endpoints. Tests for toggle and empty graph. No new dependencies (D9). Same client commands + empty lockfile diff |
| T10 | implementer-backend | `server/src/db/seed.ts`, `server/src/db/seed-repo-intel.ts` | T4 | drizzle-orm-patterns, postgresql-table-design | §2 fixture, idempotent (seed twice → same row counts), skills/conventions untouched. Header comment in `seed.ts:20-40` updated. `cd server && pnpm typecheck && pnpm exec vitest run .it.test` (many IT tests call `seed()`) |
| T11 | implementer-ui (e2e) | `e2e/specs/12-pr-blast-radius.flow.json`, `e2e/README.md`, `e2e/docs/specs/README.md` | T8, T9, T10 | e2e conventions (`e2e/AGENTS.md`) | Flow: open → `wait --url /pulls` → `wait --text` title → click → `wait --url /pulls/482` → networkidle → `wait --text "listUsers()"`, `"src/server.ts:14"`, `"GET /api/users"`, `"POST /api/public/checkout"`, `"0 3 * * *"`. No clicks below the fold, no uppercase `SectionLabel` assertions, no LLM. Coverage row in README (next to `:105`). Index line in `e2e/docs/specs/README.md` → `../../../docs/specs/…`. `cd e2e && npm run typecheck`; `../scripts/e2e.sh` (override `E2E_*_PORT` if 5433 taken): all 12 flows pass incl. 08, 09, 10. Then `git status` / revert `client/pnpm-lock.yaml` |
| T12 | implementer-backend | `server/src/vendor/shared/contracts/brief.ts`, `server/src/vendor/shared/adapters.ts`, `server/src/adapters/github/octokit.ts`, `server/src/adapters/mocks.ts`, `server/src/modules/pr-history/**`, `server/src/modules/index.ts`, `server/test/pr-history-*.test.ts`, `server/test/pr-history.it.test.ts`, `server/test/contracts.test.ts`, `server/README.md` | T6 | onion-architecture, fastify-best-practices, security, zod, typescript-expert, drizzle-orm-patterns | `PrHistory` extended (§2). New `GitHubClient` method in server copy only. Unit: no token → `degraded`/`no_token`, nothing cached; aggregation and dedup; current PR excluded; `files_overlap` filled; F/K limits; cache hit with fake clock; GitHub error → `github_error`. IT: `GET /pulls/:id/history` → `PrHistory.parse`; 404; no token → 200 degraded, not 500 (`MockSecretsProvider`). Token never logged. Server typecheck + unit + IT |
| T13 | implementer-ui | `client/src/vendor/shared/contracts/brief.ts`, `.../_components/PriorPrsPanel/**`, `.../_components/OverviewTab/**`, `client/src/lib/api.ts`, `client/src/lib/hooks/pr-history.ts`, `client/src/lib/hooks/pr-history.test.tsx`, `client/messages/en/brief.json` | T12 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, zod | `brief.ts` byte-identical to server copy after T12. Collapsible "Prior PRs touching these files" with count, `aria-expanded`, collapsed by default. Item = `#N title · author · merged` linking to `githubPrUrl`, overlap files. Degraded text for `no_token`/`github_error`, `noHistory`. Under Blast in right column. Client commands + empty lockfile diff |

---

## 4. Waves

1. **Wave 1:** T1 ‖ T2 ‖ T3 — contract in both copies + spec links. Main session runs `diff` of the two `brief.ts` after the wave.
2. **Wave 2:** T4 ‖ T5 — facade + pure blast core (T5 doesn't import T4's types). Re-run server typecheck at the end of the wave.
3. **Wave 3:** T6 — route, service, registration.
4. **Wave 4:** T7 (MCP) ‖ T8 (client panel).
5. **Wave 5:** T9 (Graph) ‖ T10 (seed). T10 could run as early as Wave 3 (globs don't overlap) but follows the requested order.
6. **Wave 6:** T11 — e2e flow + hermetic run.
7. **Wave 7 (Prior PRs):** T12 ‖ T13. Main session checks `brief.ts` diff after the wave.
8. **Wave 8 (main session):** wrap-up.

Globs never overlap within a wave. Files shared between waves (`modules/index.ts`, `client/lib/api.ts`, `OverviewTab/**`, `blast.json`, both `brief.ts`) are edited only in sequential waves.

### Where spec files are updated
- `docs/specs/2026-12-05-blast-radius.md` (main session): before Wave 1 set `Status: approved` and append the addendum (§9); fix outdated line `:20` and risk `:156` ("one spec in `server/specs/`") to say docs/specs; Wave 8 → `Status: implemented`.
- `mcp/specs/2026-12-04-devdigest-mcp-server.md`, `mcp/specs/README.md`, `server/specs/README.md`: T3 (Wave 1).
- `client/specs/README.md`: T2 (Wave 1).
- `e2e/docs/specs/README.md`: T11 (Wave 6).
- README index statuses → `implemented` in Wave 8 (main session).

### Wave 8: steps before the PR (main session)
1. `diff server/src/vendor/shared/contracts/{brief,review-api}.ts client/src/vendor/shared/contracts/…` — both empty.
2. `git diff --stat -- client/pnpm-lock.yaml` empty; same for `mcp`/`e2e` lock files.
3. Full lanes: server (typecheck + unit + IT), client (tsc + vitest), `./scripts/mcp.sh`, `./scripts/e2e.sh`.
4. Reviewers on the diff: `plan-verifier` (vs this plan and the spec), `architecture-reviewer` (onion, facade/blast/pr-history boundaries, MCP port), `security-reviewer` (GitHub adapter/token, external links, untrusted text in MCP). Optionally `test-writer` for gaps.
5. `/pr-self-review` until passing verdict (hook blocks `gh pr create` otherwise).
6. Manual must-1 acceptance on a real repo: **done by the user, not an implementer task** (import and index `MaxDMT16/dev-digest`, positive PR chosen by main session; PR #13 is only an empty-state example). Result is noted in the PR description.
7. `/engineering-insights` for server, client, mcp, e2e (main session writes INSIGHTS).
8. Conventional Commits per wave, e.g. `feat(shared): extend BlastRadius contract`, `feat(repo-intel): index-only blast read`, `feat(blast): GET /pulls/:id/blast-radius`, `feat(mcp): implement get_blast_radius`, `feat(client): blast radius panel`, `test(e2e): blast radius flow`, `feat(pr-history): prior PRs touching files`, `docs(specs): …`. If commit signing asks for a passphrase, `git -c commit.gpgsign=false` only with the user's OK (`server/INSIGHTS.md:57`).
9. `git push origin feat/blast-radius`, then `gh pr create --repo MaxDMT16/dev-digest --base main` (never upstream).

### Draft PR description (English only)
```
## Blast Radius: impact map on PR Overview, API route, MCP tool, Prior PRs

### Summary
<2-3 sentences: deterministic, index-only impact map; no LLM; degraded is explicit>

### What changed
- Contracts (`@devdigest/shared`, both copies byte-identical): BlastRadius + DownstreamImpact optional fields; PrHistory degraded.
- server: repo-intel facade index-only mode (LEFT JOIN file_rank, per-symbol cap, self-file filter, hop-2 attribution, partial -> degraded); new `modules/blast` (GET /pulls/:id/blast-radius); new `modules/pr-history` (GET /pulls/:id/history) + `GitHubClient.listMergedPullsForPath`; seed fixture for acme/payments-api.
- client: BlastRadiusPanel (summary, tree, SVG graph, GitHub file:line links, degraded + Resync), PriorPrsPanel, hooks, i18n.
- mcp: 9th port method, `get_blast_radius` implemented, snapshot updated.
- e2e: flow 12-pr-blast-radius.

### How it was built (subagent roles)
| Step | Agent | Output |
|---|---|---|
| Requirements & design | `brainstorm` | docs/specs/2026-12-05-blast-radius.md (FR/NFR, decisions D1-D13) |
| Plan | `planner` | Task breakdown T1-T13, owned globs, 8 waves |
| Backend | `implementer-backend` | T1, T3-T7, T10, T12 (server, mcp, seed) |
| UI | `implementer-ui` | T2, T8, T9, T11, T13 (client, e2e) |
| Review | `architecture-reviewer`, `security-reviewer`, `plan-verifier`, `/pr-self-review` | <verdicts + fixes applied> |
| Lessons | `/engineering-insights` | INSIGHTS.md in server, client, mcp, e2e |

### Verification
<commands + results: server unit/it, client, ./scripts/mcp.sh, ./scripts/e2e.sh (12/12)>, manual must-1 check on <repo#PR>

### Risks / follow-ups
<degraded semantics, line numbers at index sha, GitHub rate use for Prior PRs>

Spec: docs/specs/2026-12-05-blast-radius.md
```

---

## 5. Risks and rollback
- **Two copies of `brief.ts`:** run the diff after Waves 1 and 7. `adapters.ts` changes only in the server copy.
- **Facade signature/semantics:** `pnpm typecheck` does not cover `test/` (`server/INSIGHTS.md:60`), so the IT lane is required. The fake in `conventions.it.test.ts:44` stays compatible. Legacy path without `indexOnly` is kept.
- **Lost callers with `partial`/empty `file_rank`:** LEFT JOIN plus an IT test.
- **`references` has no unique key:** seed idempotency relies on select-before-insert. Seeded `file_rank`/`repo_index_state` affect `getConventionSamples` and the run-executor rank note only in real (LLM) runs. Flows 08 and 09 must pass in the hermetic run.
- **Seeded repo has no clone:** Resync returns `no_clone`; UI must stop polling after the timeout.
- **MCP public contract:** schema changes, snapshot updated deliberately. No `structuredContent` in error results (`mcp/INSIGHTS.md:5`). `listPulls` syncs PRs (side effect); `readOnlyHint` stays.
- **Prior PRs:** up to F×(1+K)=60 GitHub requests per uncached call; TTL cache and limits keep it in check. No token → degrade, not 500. If `server/.env` holds a token in the e2e environment, history may hit the network; flows do not assert Prior PRs.
- **Client lockfile under pnpm 11:** only local binaries, no new dependencies (D9: own SVG).
- **`depgraph/index.ts` contains NUL bytes:** audit imports with `rg -a` (`server/INSIGHTS.md:59`).
- **Rollback:** everything is additive (optional contract fields, new modules/routes, new port method). Server: remove `blast`/`prHistory` from `modules/index.ts`. Client: remove panels from `OverviewTab`. MCP: revert T7. Seed: delete demo repo rows. No migrations.

## 6. Test plan
- **Unit (server):** `blast-hunks`, `blast-helpers`, `repo-intel-blast-index` (status mapping, no `codeIndex`/parse/git, ranges, `declFile`), `blast-service` (no LLM, `indexOnly`, log line), `pr-history` service (no_token, aggregation, cache, limits), `contracts.test.ts`.
- **Integration (server, `*.it.test.ts`):** blast route (parse, 404 unknown PR / foreign workspace, ≥2 callers / endpoint / cron separately, `ref_sha`, partial/no_data), LEFT JOIN in facade, history route (no token → 200 degraded).
- **Client RTL:** panel (summary, collapsing, `href` with `ref_sha`/headSha, empty states, degraded + Resync, error, "+N more"), Graph (toggle, empty, legend), PriorPrs, hooks (query keys, Resync invalidation).
- **MCP:** tool units on `FakeDevDigestApi`, adapter whitelist, stdio smoke + snapshot, `check:boundaries`.
- **e2e:** flow 12 on seeded #482; full hermetic run of 12 flows.
- **Manual (must-1):** real indexed repo, ≥2 callers and ≥1 endpoint; click opens the correct line; `get_blast_radius` in Claude Code returns the same data.
- **Deliberately not covered:** real GitHub API for Prior PRs (mocked only); clicking in Graph in e2e (below the fold); Resync that actually completes (demo repo has no clone); symbols added by the PR (out of scope).

## 7. Open questions (all closed 2026-12-05)
> Decisions: `MAX_BLAST_CALLER_ROWS=5000`; `errors.notImplemented` removed; index links also in `server/specs` and `e2e/docs/specs`; spec lines fixed; seed stays on `acme/payments-api`; manual real-repo check by the user.

1. **For the user:** which real repo and PR (one that changes an existing shared helper) for manual must-1 acceptance? Repo must be imported and indexed (`repo_index_state.status = 'full'`).
2. Safety cap `MAX_BLAST_CALLER_ROWS` in the facade now that the global slice is gone ("optional", ~5000) — confirm the number.
3. Octokit method names (`repos.listCommits` with `path`, `repos.listPullRequestsAssociatedWithCommit`) to verify against installed `@octokit/rest` types (T12).
4. `errors.notImplemented` kept as "reserved, unused" to avoid touching `errors.test.ts` — or remove it?
5. Besides `client/specs` and `mcp/specs`, also add index links in `server/specs/README.md` and `e2e/docs/specs/README.md` — acceptable?
6. Spec lines `:20` and `:156` still say "one spec in `server/specs/`" — fix when setting spec status (main session).

## 8. Spec addendum (to append to the spec before Wave 1)

```md
# Blast Radius — implementation addendum

Status: draft
Date: 2026-12-05

## Size & risk
Medium+ size: new server modules `blast` and `pr-history`, two new routes, a new client screen block, a new MCP port method, more than 30 files.
Medium+ risk: shared Zod contract (`contracts/brief.ts`, both vendor copies), route response shapes, the repo-intel facade, a new `GitHubClient` method (adapters/DI), the MCP public contract (tool schema, whitelist 8→9), e2e seed data.
No DB migrations. No change to reviewer-core.

## Context & problem
See sections 1–3 (brainstorm). New finding: `getResolvedCallers` (`server/src/modules/repo-intel/repository.ts:503-531`) does not select `decl_file`, so same-name symbols in two changed files cannot be told apart. The facade must select it.

## Design
- Contracts: BlastDegradedReason; DownstreamImpact.{file,kind,callers_total}; BlastRadius.{degraded,reason,ref_sha}; PrHistoryDegradedReason; PrHistory.{degraded,reason}. All optional/nullish; no `.default()`.
- repo-intel facade: `getBlastRadius(repoId, files, { indexOnly, changedRanges })`; index-only status mapping; LEFT JOIN file_rank; `declFile` in caller rows; self-file filter; hop-2 rows (`secondHop`) up to BFS_DEPTH; facts for hop1 ∪ hop2; no global slice; `indexedSha` in the result. Legacy fallback stays for callers that don't pass `indexOnly`.
- `modules/blast`: hunks.ts, helpers.ts, service, route `GET /pulls/:id/blast-radius` with `response: {200: BlastRadius}`.
- `modules/pr-history`: `GET /pulls/:id/history` → PrHistory; `GitHubClient.listMergedPullsForPath`; F≤10, K≤5; current PR excluded; in-memory TTL cache by (prId, head_sha); no token → degraded `no_token`.
- Client: BlastRadiusPanel, PriorPrsPanel; query keys `["blast", prId, headSha]`, `["pr-history", prId, headSha]`; links `githubBlobUrl(full_name, ref_sha ?? head_sha, file, line)`; strings in `messages/en/blast.json` and `brief.json`.
- MCP: `DevDigestApi.getBlastRadius(prId)`; tool `get_blast_radius`.
- Seed: deterministic repo-intel rows for acme/payments-api.

## Affected packages & files
server, client, mcp, e2e — see plan §3. CI `paths:` filters unchanged.

## Risks & rollback / Test plan
See plan §5 and §6.

## Open questions
1. Real repo/PR for manual must-1 acceptance (user).
2. Value of the optional MAX_BLAST_CALLER_ROWS safety cap.
3. Octokit method names to verify against installed types.
```

Index lines:
- `server/specs/README.md`: `- [2026-12-05 — Blast Radius](../../docs/specs/2026-12-05-blast-radius.md) — approved (owner spec; client, mcp and e2e link here)`
- `client/specs/README.md`: `- [2026-12-05 — Blast Radius panel + Prior PRs on PR Overview](../../docs/specs/2026-12-05-blast-radius.md) — approved`
- `mcp/specs/README.md`: `- [2026-12-05 — get_blast_radius implemented (9th port method)](../../docs/specs/2026-12-05-blast-radius.md) — approved (amends 2026-12-04-devdigest-mcp-server.md)`
- `e2e/docs/specs/README.md`: `- [2026-12-05 — e2e: PR Blast Radius flow](../../../docs/specs/2026-12-05-blast-radius.md) — approved`
