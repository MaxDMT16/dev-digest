
## What Doesn't Work
- **SSE (`GET /runs/:id/events`) as the "wait for the run" signal.** `RunEventKind` has no terminal event (`server/src/vendor/shared/contracts/trace.ts:9`) and the stream hangs for a run the in-memory bus doesn't know (e.g. after an API restart, `server/src/platform/sse.ts:90-99`). Poll `GET /pulls/:id/runs` instead; the DB row is the truth.
- **Reading `.env`-style settings anywhere but `src/config.ts`.** `npm run check:boundaries` fails on `process.env` outside it. Same for `fetch(` outside `src/adapters/` and `@modelcontextprotocol` outside `src/mcp/server.ts` / `src/index.ts`.
- **`structuredContent` on error results.** The SDK validates `structuredContent` against the tool's `outputSchema`, so an `isError` result carrying a different shape fails. Error results carry only `content`.

## Codebase Patterns
- **`.mcp.json` must launch `node mcp/dist/index.js`, never `npm run …`.** npm prints a banner to stdout, which corrupts the stdio JSON-RPC stream. It also assumes cwd = repo root and a built `mcp/dist` (`./scripts/dev.sh` builds it; `--no-mcp` skips).
- **Review flow over the API:** `POST /pulls/:id/review` is fire-and-forget (returns `{runs, reviews: []}` at once). The review row is inserted *before* the run is marked `done` (`server/src/modules/reviews/run-executor.ts:262-298`), so after `done`, `GET /pulls/:id/reviews` already has the review with the matching `run_id`.
- **`GET /repos/:id/pulls` writes to the local DB** (syncs PRs from GitHub when a token is set, `server/src/modules/pulls/routes.ts:36-114`). The MCP read tools therefore have this side effect; `readOnlyHint:true` is kept on purpose (it refreshes a local mirror).
- **Tools signal failure two ways.** `resolve*` helpers *throw* `ToolError`; handlers may also return `fail(...)`. Tests must use `rejects.toMatchObject({code})` for thrown errors and `outcome.ok === false` for returned ones.
- **`fitToBudget`'s default `next` is findings-specific.** A tool with other narrowing options (e.g. `get_conventions`) builds its own hint inside the `render` callback. Compute `has_more`/`next` inside that callback so they match what was actually emitted.
- **`ReviewRecord` has no `kind`.** The HTTP adapter already drops `kind: 'summary'` rows; tools must not expect them. Test that filtering in `test/http-adapter.test.ts`, not in tool tests.
- **`AbortSignal.any([callerSignal, AbortSignal.timeout(ms)])`:** after a failed fetch, check `callerSignal.aborted` first, then `timeoutSignal.aborted`, to tell abort / timeout / connect failure apart.
- **`check:boundaries` is comment-aware** (skips lines starting `//`, `*`, `/*`); code samples in comments would otherwise trip the `fetch(` rule.
- **The adapter must never send an `Origin` header.** The API accepts Origin-less clients (`server/src/platform/local-only.ts`) but would 403 `forbidden_origin` otherwise; a unit test and the smoke test both assert it. Default URL is `http://127.0.0.1:3001`, not `localhost` (Node may resolve `::1`; the API binds `127.0.0.1`).

## Tool & Library Notes
- **`@modelcontextprotocol/server` v2 (2.4.0) is the stable line** (needs Zod ≥ 4.2; v1 `@modelcontextprotocol/sdk` is maintenance-only). Use `serveStdio(factory)` from `@modelcontextprotocol/server/stdio`; it handles both the 2025 `initialize` and the 2026 openings. In handlers: `ctx.mcpReq.signal`, `ctx.mcpReq._meta?.progressToken`, `ctx.mcpReq.notify({method:'notifications/progress', params})`. `registerTool` wants `z.object` schemas (raw shapes are deprecated).
- **Client side (`@modelcontextprotocol/client`):** stdio lives at `@modelcontextprotocol/client/stdio`. Pass `stderr:'pipe'` and attach `transport.stderr.on('data')` *before* `connect`. The `env` you pass **replaces** the inherited env — include `PATH`. `callTool(params, { onprogress })` sets the `progressToken` itself.
- **stdio EOF drops in-flight requests unanswered.** Manual `printf … | node dist/index.js` checks must keep stdin open until responses arrive.
- **TypeScript ≥ 6 no longer auto-includes `@types/node`.** `tsconfig.json` needs `"types": ["node"]`, otherwise the SDK's `.d.mts` (uses `Buffer`) fails to typecheck.
- **`toMatchFileSnapshot('./tools-list.snapshot.json')`** keeps the `tools/list` contract as a reviewable file. CI runs vitest in CI mode and does not write missing snapshots, so the snapshot file must be committed.

## Recurring Errors & Fixes
- **`./scripts/dev.sh --help` prints `sed -n '2,Np'` of the header comment.** Adding a flag line without bumping `N` silently truncates the help.
- **macOS BSD `sed` rejects a pattern with a Unicode en-dash** (`unterminated substitute pattern`). Use the Edit tool for text containing `–`.
- **`waitForRun` calls `onProgress` after every poll that still sees the run running, including the first at 0 s.** A progress test expects `[0s, 3s, …]`. With `FakeClock`, `clock.onSleep = () => ctl.abort()` is the reliable way to test abort inside the loop (exactly one `listRuns` call).
- `tools-list.snapshot.json` must be regenerated with `npm run build && npx vitest run test/smoke -u`: `-u` does not rebuild, so without `build` the snapshot reflects a stale `dist/`. After regenerating, the diff should touch only the changed tool.
- When a shared error needs context only the tool has (PR number, repo), the adapter raises a generic same-code error (`errors.prGone()`, code `pr_not_found`, for a 404 on `GET /pulls/:id/blast-radius`) and the tool catches it and re-throws `errors.prNotFound(number, repo)`. The default 429 text is generic now; the "10 review starts" wording is used only for `startReview` through `RequestSpec.rateLimitScope`.

## Session Notes
- **2026-12-04 — MCP server built (spec `specs/2026-12-04-devdigest-mcp-server.md`).** Waves: T0 spec + agent defs → T1 core ‖ T5 docs/dev.sh/CI → T2 ‖ T3 ‖ T4 tools → T6 stdio smoke. 117 unit + 11 smoke tests green; no changes in `server/`, `client/`, `reviewer-core/`, `e2e/`. Subagents that skipped Step 0 (read INSIGHTS/AGENTS) produced nothing wrong here, but the brief should name the files explicitly.
- 2026-12-05: `get_blast_radius` implemented (9th port method `getBlastRadius`, spec amended in `mcp/specs/2026-12-04-devdigest-mcp-server.md`). `errors.notImplemented` and the `not_implemented` code were removed. The tool builds its own `next` (the default of `fitToBudget` talks about findings): truncation note, resync advice when `degraded`, and a pointer to `get_findings`. `./scripts/mcp.sh` passes (125 unit, 11 smoke).

## Open Questions
- **Claude Code's `MCP_TOOL_TIMEOUT` default is unverified.** `run_agent_on_pr` waits up to 600 s by default; if the client timeout is shorter, lower the default (`DEFAULT_WAIT_SECONDS` in `src/constants.ts`) and the spec.
- **429 body from `@fastify/rate-limit` through the app error handler is unverified.** The adapter keys on HTTP status + `retry-after` header and falls back to 60 s.
- **`run_agent_on_pr`: when `limit` cuts the list but the 25 000-char budget doesn't, `truncated` is `false` and there is no `next`** (only `returned < total` signals it). Add a hint if agents miss it.
- **Spec status stays `approved`** until a manual run (`./scripts/dev.sh` + MCP Inspector on the seeded `acme/payments-api` PR #482) confirms the tools end to end.
