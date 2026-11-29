# e2e: PR Overview intent flow

Status: implemented
Date: 2026-11-29

Behaviour: [server spec](../../../server/specs/2026-11-29-intent-layer.md). UI: [client spec](../../../client/specs/2026-11-29-intent-panel-ui.md).

## Size & risk
Small: one new deterministic flow plus a seed row. Risk: flakiness from loading order.

## Context & problem
No flow opens the Overview tab, so the Intent panel has no browser coverage.

## Goals & non-goals
Goals
- Open PR #482 and assert that the seeded intent sentence and a seeded risk-area chip render on the Overview tab.

Non-goals
- Clicking Regenerate (it would call an LLM; the hermetic stack has no keys and flows never trigger model calls).
- Asserting auto-derivation, which needs a model.

## Design
- Flow `e2e/specs/10-pr-overview.flow.json`, same prefix and locator style as flows 02 and 04: open the app, wait for the pulls URL and the PR title, click into the PR, wait for the `/pulls/482` URL, wait for network idle, then `wait --text` on the seeded intent sentence and the risk-area chip. Deterministic locators only; assertions above the fold of the short CI viewport.
- Seed: `server/src/db/seed.ts` upserts a `pr_intent` row for PR #482 with `onConflictDoNothing` on the primary key. Because the GET returns a row, no POST (and no LLM call) happens.

## Affected packages & files
`e2e/specs/10-pr-overview.flow.json`, this spec and its index, and the server seed.

## Risks & rollback
- Flakiness: wait on the element text before asserting; keep assertions above the fold.
- Seed idempotency: an existing dev DB keeps its old row if the seeded text changes later.
- Rollback: delete the flow; the seed row is harmless.

## Test plan
`../../../scripts/e2e.sh` runs all ten flows; flows 02, 04 and 05 must stay unchanged and green.

## Open questions
None.

## Implementation notes
- Flow written as `e2e/specs/10-pr-overview.flow.json`. Executed with `../../../scripts/e2e.sh` (alternate ports via `E2E_PG_PORT`/`E2E_API_PORT`/`E2E_WEB_PORT`, because 5433 was taken on the dev machine): all 10 flows passed, including this one.
- The seed's PR body equals the intent sentence, so the sentence assertion also matches the PR description. The flow additionally asserts panel-only text: an In scope item, the `Auth surface touched` chip and the `High confidence` badge.
- Assertions rely on `wait --text` only (DOM match); the above-the-fold position of the chip in the 1280x577 CI viewport was not measured.
