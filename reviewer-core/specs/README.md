# reviewer-core specs

Specs for this package. When a spec is needed: root [AGENTS.md](../../AGENTS.md) ("Specs"). The template, naming, `Spec ID`, status and EARS acceptance criteria are defined once in [docs/specs/README.md](../../docs/specs/README.md); this package's extra medium+ triggers are in [AGENTS.md](../AGENTS.md) under "Specs & docs". Specs here are drafted by `spec-creator` and written in English.

## Package hints

- State the observable effect on findings, score, grounding and untrusted-content handling; pipeline stages and prompt wording belong to the plan.
- Say explicitly if `server` behaviour changes (it type-checks against this source).

## Index

- [2026-11-29 — PR intent prompt section](2026-11-29-pr-intent-prompt-section.md) — `implemented` (owner: [server spec](../../server/specs/2026-11-29-intent-layer.md))
- [2026-12-06 — Project Context](../../server/specs/2026-12-06-project-context.md) — `implemented` (behaviour: [owner spec](../../server/specs/2026-12-06-project-context.md))
- [2026-12-19 — Export to CI (GitHub Actions)](../../server/specs/2026-12-19-export-to-ci.md) — `approved` (behaviour: [owner spec](../../server/specs/2026-12-19-export-to-ci.md))
- [2026-12-19 — Multi-Agent Review](../../server/specs/2026-12-19-multi-agent-review.md) — `approved` (behaviour: [owner spec](../../server/specs/2026-12-19-multi-agent-review.md))
