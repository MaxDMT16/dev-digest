# client specs

Specs for this package. When a spec is needed: root [AGENTS.md](../../AGENTS.md) ("Specs"). The template, naming, `Spec ID`, status and EARS acceptance criteria are defined once in [docs/specs/README.md](../../docs/specs/README.md); this package's extra medium+ triggers are in [AGENTS.md](../AGENTS.md) under "Specs & docs". Specs here are drafted by `spec-creator` and written in English.

## Package hints

- Describe what the user sees and can do; components, hooks, query keys and i18n keys belong to the plan.
- Cover screen states (empty, loading, error, partial data), accessibility and i18n where relevant.
- When the behaviour is owned by a server or cross-package spec, link to it instead of repeating it.

## Index

- [2026-11-28 — Skills UI: section, editor, import, agent Skills tab](2026-11-28-skills-ui.md) — `implemented` (contracts and behaviour: [server spec](../../server/specs/2026-11-28-skills.md))
- [2026-11-28 — Conventions UI: review candidates, create skill from accepted set](2026-11-28-conventions-ui.md) — `implemented` (contracts and behaviour: [server spec](../../server/specs/2026-11-28-conventions-extractor.md))
- [2026-11-29 — Skill card: version badge and confirm modal](2026-11-29-skill-card-version-and-confirm-modal.md) — `implemented` (client-only, no contract change)
- [2026-11-29 — Intent panel on PR Overview (auto-derive, regenerate)](2026-11-29-intent-panel-ui.md) — `implemented` (contracts and behaviour: [server spec](../../server/specs/2026-11-29-intent-layer.md))
- [2026-11-29 — Smart Diff UI: grouped Files changed, inline findings](2026-11-29-smart-diff-ui.md) — `implemented` (contracts and behaviour: [server spec](../../server/specs/2026-11-29-smart-diff.md))
- [2026-12-05 — Blast Radius panel + Prior PRs on PR Overview](../../docs/specs/2026-12-05-blast-radius.md) — `implemented` (contracts and behaviour: owner spec in docs/specs)
- [2026-12-06 — Project Context](../../server/specs/2026-12-06-project-context.md) — `implemented` (behaviour: [owner spec](../../server/specs/2026-12-06-project-context.md))
- [2026-12-06 — PR Brief](../../server/specs/2026-12-06-pr-brief.md) — `implemented` (behaviour: [owner spec](../../server/specs/2026-12-06-pr-brief.md))
- [2026-12-12 — Product eval pipeline for reviewer agents](../../server/specs/2026-12-12-eval-pipeline.md) — `implemented` (behaviour: [owner spec](../../server/specs/2026-12-12-eval-pipeline.md))
- [2026-12-19 — Export to CI (GitHub Actions)](../../server/specs/2026-12-19-export-to-ci.md) — `approved` (behaviour: [owner spec](../../server/specs/2026-12-19-export-to-ci.md))
- [2026-12-19 — Multi-Agent Review](../../server/specs/2026-12-19-multi-agent-review.md) — `approved` (behaviour: [owner spec](../../server/specs/2026-12-19-multi-agent-review.md))
