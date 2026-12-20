<skill name="response-schema" type="security" version="1">
Description: Use when backend changes in server/ might alter an HTTP or SSE response shape — "will this break the API", "check response schema", "breaking change in the backend", "contract check", "перевір контракт відповіді" — or before a PR touching routes, helpers/DTO mappers, repositories, DB schema/migrations, or vendor/shared contracts. Diffs the branch against its base, finds every response shape that changed, classifies each change as breaking / compatible, and traces affected client consumers

# Response Contract Check

Find backend changes that alter what an endpoint returns, and say whether the client will break. Report only; do not edit code.

## Repo facts (read first)
- Response contracts are Zod schemas in `server/src/vendor/shared/contracts/*.ts`, imported as `@devdigest/shared`. The client has a separate copy in `client/src/vendor/shared/contracts/*.ts` that may already differ.
- No route declares `schema.response`. Responses are NOT validated or stripped at runtime. A handler can return any shape and the compiler accepts it as long as its return annotation matches. So the drift to catch is mostly **a mapper, repository or service that returns something other than the contract describes**, not a schema edit.
- Client reads responses with `apiFetch<T>` (`client/src/lib/api.ts`), which only casts `res.json() as T`. SSE events are cast in `client/src/lib/hooks/reviews.ts`. A wrong shape fails silently at runtime in the UI, not at parse time.
- Errors are normalized to `body.error.{code,message,details}`. Treat that envelope as a contract too.
- Read `server/INSIGHTS.md` before starting and treat it as high-confidence guidance.

## Workflow

1. **Scope the diff.** Compare against the base branch (`git diff main...HEAD --stat`, then the full diff for backend paths). Ignore files that cannot affect a response: tests, docs, logging, pure internal refactors with identical output.

2. **List changed response surfaces.** For each hit, record `METHOD /path` or the SSE stream, plus the contract/type it returns. Look at:
   - `server/src/modules/*/routes.ts`: path, method, status codes, handler return annotation, new or removed routes, reply codes or `reply.send` shapes.
   - `modules/*/helpers.ts`, `findings.ts`, `status.ts` and other DTO mappers (`toXDto`): added, removed, renamed, retyped or re-nullable fields.
   - `modules/*/repository*.ts` and `service.ts`: changed selected columns, joins, defaults, ordering, pagination, or what is returned on not-found.
   - `server/src/db` schema and migrations: a dropped, renamed or retyped column that a mapper passes straight through.
   - `server/src/vendor/shared/contracts/**`: any Zod change.
   - `reviewer-core/src/**`: changes to `Finding`, `Review` or trace shapes that the server returns as-is.
   - `platform/errors.ts` and the error handler: changed `code`, status or envelope.
   - SSE/event emitters: event names or payload shapes.

3. **Compute before and after.** For each surface, write the old and new shape as a short field table (name, type, optional or nullable, enum values). Take the old shape from `git show main:<file>`. Take the new shape from the contract plus what the mapper actually returns. If they disagree, the contract is stale or the code is wrong; flag that.

4. **Classify each change.**
   - **Breaking:** field removed or renamed; type changed (including `string` → `string | null`, number → string, scalar → object, object → array); optional → required in a response the client builds from; enum value removed or renamed; status code or error `code` changed; route or SSE event removed or renamed; array → paginated object; changed ordering or default filter the UI depends on; changed null vs `[]` vs 404 on empty.
   - **Risky:** enum value added (client `switch` with no default); a new nullable field; a contract tightened with `.strict()`; behavior change with an identical shape (units, timezone, casing, ID format).
   - **Compatible:** new optional field; new route; new enum value with a client default branch; a loosened contract.

5. **Trace consumers.** For each Breaking or Risky item, grep `client/src` and `e2e/` for the path (`api.get('/…')`, hooks in `client/src/lib/hooks/*`), the type name from `@devdigest/shared`, and the field names. Report which components, hooks or e2e flows read the changed field, with `file:line`.

6. **Check the contract copies.** Run `diff -rq server/src/vendor/shared client/src/vendor/shared`. If the diff touches a contract, say whether the client copy was updated to match. Per `AGENTS.md`, edit the copy the package imports and check the other.

7. **Check coverage.** Say whether `server/test/contracts.test.ts` or an integration test (`*.it.test.ts`) covers the changed route's real output. Fixture-only tests do not count. If nothing covers it, recommend a test that calls the route (`app.inject`) and `Schema.parse`s the body.

8. **Optionally verify.** If a quick, read-only check is possible, run `cd server && pnpm typecheck && pnpm test`. If the client copy changed, run the client typecheck as well. Report the real output. Do not claim a pass you did not run.

## Output

```
## Response contract check — <branch> vs <base>

Verdict: BREAKING | RISKY | COMPATIBLE | NO RESPONSE CHANGES

| # | Endpoint / stream | Change | Class | Client impact (file:line) |
|---|-------------------|--------|-------|---------------------------|

### Details
For each Breaking/Risky row: old shape → new shape, why it is classified so, affected consumers, suggested fix (restore the field, add a compatibility alias, version the route, or update client + both contract copies in the same change).

### Gaps
- Contract copies out of sync: …
- No test covering real output of: …
- Contract and mapper disagree: …
```

If there are no response-affecting changes, say `NO RESPONSE CHANGES` and list the files you checked and ruled out. Do not pad.

## Rules
- Evidence over guesses: cite `file:line` for every claim, and read the code rather than inferring from names.
- A change that is only in the contract but not in the mapper's real output (or the reverse) is still a finding.
- Because nothing validates at runtime, "typecheck passes" is NOT evidence that the shape is unchanged. Say so when it matters.
- Do not edit code, contracts, lock files or other vendored skills. Suggest changes only.
- Medium or higher changes (shared contract, route request/response shape) need a spec first per `server/AGENTS.md`; mention it if the branch has none.
</skill>
