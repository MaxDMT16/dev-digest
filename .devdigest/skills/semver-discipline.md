<skill name="semver-discipline" type="security" version="1">
Description: Use when reviewing backend changes (server/, reviewer-core/, shared contracts, DB schema) to decide whether they require a MAJOR version bump — trigger on "is this breaking", "does this need a major bump", "semver check", "breaking change check", before releasing or opening a PR that touches routes, Zod contracts, migrations or env config.

# Backend major-version-bump check

Decide whether the changes on this branch break backward compatibility for anyone consuming the backend. Report a verdict with evidence. Read-only: never edit files, bump versions or create tags.

## 1. Establish the diff
- Base = merge-base of HEAD and `main` (`git merge-base HEAD main`). If the user names another base or a tag, use that.
- Collect `git diff --name-status <base>...HEAD` plus uncommitted changes (`git status --porcelain`).
- Keep only backend-relevant paths: `server/src/**`, `server/package.json`, `reviewer-core/src/**`, `server/src/vendor/shared/**`, `server/src/db/**`. If none changed, answer "No backend changes — no bump needed" and stop.
- Read `server/INSIGHTS.md` first.

## 2. What counts as the public surface here
There is no `/v1` prefix and the version is `0.0.0`, so the contract is implicit. Treat these as public:
1. **HTTP API** — every route in `server/src/modules/*/routes.ts`: method, path, params, query, body, response, status codes, auth requirements, error shape.
2. **Zod contracts** in `server/src/vendor/shared/contracts/*` — they define the route schemas. Also check the divergent copy in `client/src/vendor/shared`: a contract change must be compatible with what the client sends/expects.
3. **Persistent data** — Drizzle schema `server/src/db/schema/*` and generated migrations `server/src/db/migrations/*`.
4. **Configuration** — env vars, defaults, ports, `.env.example`.
5. **Cross-package source contracts** — exports of `reviewer-core/src` consumed by server through the `@devdigest/reviewer-core` alias, and the structured findings / review output format.
6. **Runtime requirements** — Node engine range, Postgres/pgvector version, required external tools.

Internal (not breaking on their own): service/repository internals, private helpers, adapters behind the DI container, prompts text, tests, docs, logging, perf. Exception: a prompt or adapter change that alters the *shape* of persisted or returned data is public.

## 3. Classify each change
For every changed item in the public surface, read the actual before/after (not just file names) and label it.

**BREAKING (major):**
- Route removed, renamed, moved, or method changed.
- Request: new required field/param/header; field removed, renamed or retyped; validation tightened (narrower enum, lower max, new `.min`, `.strict()`); optional → required.
- Response: field removed, renamed, retyped, made nullable; enum value removed or semantic meaning changed; status code or error body shape changed; pagination/ordering default changed.
- Auth/permission requirement added or tightened.
- DB: column/table dropped, renamed, retyped, NOT NULL added without default, unique/FK constraint added that existing data may violate, destructive or non-reversible migration, data backfill that changes meaning.
- Config: env var removed/renamed or newly required, default changed in a behaviour-affecting way.
- Runtime: Node/Postgres/pgvector minimum raised.
- `reviewer-core` export removed/changed signature, or findings output schema changed incompatibly.

**NON-BREAKING (minor/patch):**
- New route; new optional request field; new response field; new enum value *only if* consumers can safely ignore it (flag as "risky" if a client switch/exhaustive match exists); validation loosened; new nullable/defaulted column; additive migration; new optional env var with a safe default; bug fix restoring documented behaviour (patch).

**UNCLEAR:** anything you cannot classify from the diff. Do not guess — list it with the specific question that would resolve it.

## 4. Verify, don't assume
- For each BREAKING candidate, grep for consumers: `client/src`, `e2e/`, `reviewer-core`, and docs/README examples. State whether a consumer is affected or the change is unreachable.
- For each migration, open the SQL and check for `DROP`, `RENAME`, `ALTER ... TYPE`, `SET NOT NULL`, new constraints.
- For contract diffs, compare both vendor copies and say which one the package imports.
- Check whether a deprecation path exists (old field kept alongside new). If so, downgrade to non-breaking and say why.
- Check whether the change is behind a flag or only touches unreleased/never-shipped code (new, unmerged-to-main routes added earlier on this same branch are not breaking relative to `main`).

## 5. Verdict rules
- Any confirmed BREAKING item → **MAJOR bump required**.
- No breaking items, but new capabilities → **MINOR**.
- Only fixes/internal → **PATCH** (or none).
- Any UNCLEAR item that could be breaking → **MAJOR (provisional)** — never silently round down.
- Pre-1.0 note: `server/package.json` is `0.0.0`. State the verdict by semver rules, then add one line noting that under 0.x a breaking change conventionally bumps MINOR; let the user decide the policy. Do not choose for them.
</skill>
