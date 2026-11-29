# e2e: PR Smart Diff flow

Status: implemented
Date: 2026-11-29

Behaviour: [server spec](../../../server/specs/2026-11-29-smart-diff.md). UI: [client spec](../../../client/specs/2026-11-29-smart-diff-ui.md).

## Size & risk
Medium: a new flow that relies on seeded `pr_files` for PR #482.

## Goals & non-goals
Goal: deterministically verify grouped Files changed on seeded PR #482 with no model call. Non-goals: Accept/Dismiss (mutates shared seed), real Run review refresh, sticky visuals, asserting absence.

## Design
`e2e/specs/11-pr-smart-diff.flow.json`, deterministic locators only, `wait --text` before every click:
1. Open PR #482 (same prefix as flow 05), click "Files changed", wait `tab=diff`.
2. Wait for: "Smart Diff · grouped by role"; "Core", "Tests", "Wiring", "Docs", "Boilerplate"; "1 file with findings"; "Hardcoded Stripe secret key in commit" (inline under `src/config.ts`); "N+1 query in user list endpoint" and "1 finding outside the diff".
3. Click the "Original order" switch, wait for "src/config.ts".

Relies on the seed additions in the server spec (9 files, `config.ts` patch).

## Affected packages & files
`e2e/specs/11-pr-smart-diff.flow.json`, `e2e/README.md` (coverage row).

## Risks & rollback
Seed drift breaks the flow; delete the flow file to roll back.

## Test plan
`./scripts/e2e.sh` passes all 11 flows.

## Open questions
None.
