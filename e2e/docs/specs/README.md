# e2e specs

Specs for this package. When a spec is needed: root [AGENTS.md](../../../AGENTS.md) ("Specs"). The template, naming, `Spec ID`, status and EARS acceptance criteria are defined once in [docs/specs/README.md](../../../docs/specs/README.md); this package's extra medium+ triggers are in [AGENTS.md](../../AGENTS.md) under "Specs & docs". Specs here are drafted by `spec-creator` and written in English.

## Package hints

- This folder holds specs only. The executable flows stay in [../../specs/](../../specs/) (`NN-name.flow.json`), which the runner reads.
- Name the user journeys the flows must prove and the determinism constraints (no LLM, no clock or network dependence) as requirements; flow file names and run order belong to the plan.

## Index

- [2026-11-28 — e2e: Skills flow](2026-11-28-skills-flow.md) — `implemented` (behaviour: [server spec](../../../server/specs/2026-11-28-skills.md))
- [2026-11-28 — e2e: Conventions flow](2026-11-28-conventions-flow.md) — `implemented` (behaviour: [server spec](../../../server/specs/2026-11-28-conventions-extractor.md), UI: [client spec](../../../client/specs/2026-11-28-conventions-ui.md))
- [2026-11-29 — e2e: PR Overview intent flow](2026-11-29-pr-overview-intent-flow.md) — `implemented` (behaviour: [server spec](../../../server/specs/2026-11-29-intent-layer.md), UI: [client spec](../../../client/specs/2026-11-29-intent-panel-ui.md))
- [2026-11-29 — e2e: PR Smart Diff flow](2026-11-29-pr-smart-diff-flow.md) — `implemented` (behaviour: [server spec](../../../server/specs/2026-11-29-smart-diff.md), UI: [client spec](../../../client/specs/2026-11-29-smart-diff-ui.md))
- [2026-12-05 — e2e: PR Blast Radius flow](../../../docs/specs/2026-12-05-blast-radius.md) — `implemented`
- [2026-12-06 — e2e: PR Brief flow](../../../server/specs/2026-12-06-pr-brief.md) — `implemented`
- [2026-12-19 — e2e: CI Runs + Export to CI flow](../../../server/specs/2026-12-19-export-to-ci.md) — SPEC-04 (flow 14), `implemented` once `14-ci-export` passes
- [2026-12-19 — e2e: Multi-Agent Review flow](../../../server/specs/2026-12-19-multi-agent-review.md) — `approved` (behaviour: [owner spec](../../../server/specs/2026-12-19-multi-agent-review.md); flow `14-multi-agent-review`)
