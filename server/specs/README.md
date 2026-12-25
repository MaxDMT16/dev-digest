# server specs

Specs for this package. When a spec is needed: root [AGENTS.md](../../AGENTS.md) ("Specs"). The template, naming, `Spec ID`, status and EARS acceptance criteria are defined once in [docs/specs/README.md](../../docs/specs/README.md); this package's extra medium+ triggers are in [AGENTS.md](../AGENTS.md) under "Specs & docs". Specs here are drafted by `spec-creator` and written in English.

## Package hints

- Describe behaviour at the API boundary: route and payload shape are external contracts and may be stated; tables, modules and DI wiring belong to the plan.

## Index

- [2026-11-28 — Skills: storage, CRUD, import, agent binding, prompt injection](2026-11-28-skills.md) — `implemented` (owner spec; client and e2e specs link here)
- [2026-11-28 — Test Quality Reviewer: built-in agent + seeded skills](2026-11-28-test-quality-reviewer.md) — `implemented`
- [2026-11-28 — Conventions Extractor](2026-11-28-conventions-extractor.md) — `implemented` (owner spec; client and e2e specs link here)
- [2026-11-29 — API Contract Reviewer: built-in agent + four seeded skills](2026-11-29-api-contract-reviewer.md) — `implemented`
- [2026-11-29 — Intent Layer: derive PR motivation, persist, feed the review prompt](2026-11-29-intent-layer.md) — `implemented` (owner spec; client, reviewer-core and e2e specs link here)
- [2026-11-29 — Smart Diff: role-grouped Files changed with review findings inline](2026-11-29-smart-diff.md) — `implemented` (owner spec; client and e2e specs link here)
- [2026-12-05 — Blast Radius](../../docs/specs/2026-12-05-blast-radius.md) — `implemented` (owner spec; client, mcp and e2e link here)
- [2026-12-06 — Project Context](2026-12-06-project-context.md) — `implemented` (owner spec; client and reviewer-core link here)
- [2026-12-06 — PR Brief](2026-12-06-pr-brief.md) — `implemented` (owner spec; client links here)
- [2026-12-12 — Product eval pipeline for reviewer agents](2026-12-12-eval-pipeline.md) — `implemented` (owner spec; client links here)
- [2026-12-19 — Export to CI (GitHub Actions)](2026-12-19-export-to-ci.md) — `approved` (owner spec; client and reviewer-core link here)
- [2026-12-19 — Multi-Agent Review](2026-12-19-multi-agent-review.md) — `approved` (owner spec; client and reviewer-core link here)
