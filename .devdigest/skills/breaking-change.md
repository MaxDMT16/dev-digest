<skill name="breaking-change" type="security" version="2">
Description: Use when a backend change might break callers of the public API surface — "will this break clients", "is this a breaking change", "can I rename/remove this route or field", "breaking change check", "перевір на breaking changes" — or before a PR touching routes, request validation, auth, error codes, SSE events, DB schema/migrations, or vendor/shared contracts. Finds changed request and response surfaces, classifies each as breaking / risky / compatible, traces affected consumers in client/ and e2e/, and proposes a safe migration path.

# Breaking Change Check

Find backend changes that break callers of the public API surface, and say how to ship them safely. Report only; do not edit code.

## Repo facts (read first)
- There is no `/v1` prefix and no declared API version, so the contract is implicit: routes, Zod contracts in `server/src/vendor/shared/contracts/*.ts` (imported as `@devdigest/shared`), SSE events, the error envelope `body.error.{code,message,details}`, and the persisted data shape.
- The client has a separate copy of the contracts in `client/src/vendor/shared/` that may already differ. Per `AGENTS.md`, edit the copy the package imports and check the other.
- Consumers live in `client/src` (hooks in `client/src/lib/hooks/*`, `apiFetch<T>`) and `e2e/` flows. Read `server/INSIGHTS.md` before starting.

## Workflow

1. **Scope the diff.** Compare against the base branch (`git diff main...HEAD --stat`, then the full diff for backend paths). Ignore tests, docs, logging and refactors with identical observable behaviour.

2. **List changed surfaces, requests and responses alike.**
   - Routes: removed, renamed or moved path; changed method; changed status codes.
   - Requests: new required body field, query param or header; removed or renamed field; narrower enum, tighter validation (`.min`, `.max`, `.strict()`); optional becoming required.
   - Auth: a permission or workspace-scoping requirement added or tightened.
   - Errors: changed `code`, status or envelope.
   - SSE: renamed or removed event, changed payload.
   - Data: a dropped, renamed or retyped column, a new NOT NULL or unique constraint existing rows may violate, a destructive migration.
   - Config: a renamed or newly required env var, a changed default.

3. **Classify each change.**
   - **Breaking:** an existing caller that worked before now fails or misreads data.
   - **Risky:** shape unchanged but behaviour or meaning shifted, or a caller-side `switch` or exhaustive match may not cope (new enum value, units, ordering, defaults).
   - **Compatible:** purely additive (new route, new optional field, loosened validation).

4. **Trace consumers.** For each Breaking or Risky item, grep `client/src` and `e2e/` for the path, the `@devdigest/shared` type name and the field names. Report the consumers with `file:line`. If no consumer depends on the old behaviour, say so; do not assert breakage you cannot trace.

5. **Propose a safe migration path.** For every Breaking item, say whether it can be made non-breaking:
   - make the change additive (keep the old field or route, add the new one);
   - deprecate the old surface following the `deprecation-policy` skill (mark it, date it, name the replacement) instead of removing it;
   - if it must break, say it needs a version decision per the `semver-discipline` skill;
   - otherwise update the client and both contract copies in the same change.

6. **Response shape details.** For field-by-field before/after tables of response shapes, apply the `response-schema` skill rather than repeating it here.

## Output
Follow the output format and severity scale defined by the agent's own instructions; this skill defines none of its own. For each finding give: the surface (`METHOD /path`, event or column), the old and new behaviour, the class (Breaking, Risky or Compatible) as evidence, the traced consumers, and the suggested safe path.

If nothing in the diff touches the public surface, say so and list the files you checked and ruled out. Do not pad.

## Rules
- Evidence over guesses: cite `file:line` for every claim and read the code rather than inferring from names.
- Because responses are not validated at runtime, "typecheck passes" is not evidence that behaviour is unchanged.
- Do not edit code, contracts, lock files or other vendored skills. Suggest changes only.
- A shared-contract or route-shape change needs a spec first per `server/AGENTS.md`; mention it if the branch has none.
</skill>
