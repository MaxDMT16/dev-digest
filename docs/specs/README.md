# Specs

The single source of the spec format for the whole repo: where a spec goes, the template and how to write acceptance criteria. When a spec is needed is defined in the root [AGENTS.md](../../AGENTS.md) ("Specs"). Package `specs/README.md` files hold only their package hints and their Index; package `AGENTS.md` files hold only their own medium+ triggers.

This folder also holds owner specs for changes that no single package owns (cross-package features, repo tooling such as agents), with its own Index below.

## What a spec is

A feature spec describes **one behaviour change** and answers **what** the system must do. The **how** (files, modules, schemas, task order) belongs to the plan in [`docs/plans/`](../plans/), produced by `implementation-planner`. Implementation details appear in a spec only when they are part of an external contract (HTTP route and payload shape, MCP tool name and schema, CLI flags).

A spec is as short as the complexity allows. A few pages is a guide, not a limit: if it grows, check whether it mixes several features or contains plan content.

Specs are drafted by the [`spec-creator`](../../.claude/agents/spec-creator.md) agent and are written in **English**.

## Where a spec goes

| Change | Folder |
|--------|--------|
| One package | `<package>/specs/` (`server`, `client`, `reviewer-core`, `mcp`) |
| e2e runner, flows, hermetic stack | `e2e/docs/specs/` (`e2e/specs/` holds executable flows, not specs) |
| Several packages | One owner spec in the package that owns the contract or behaviour; the others only link to it from their Index |
| Several packages, no single owner, or repo tooling | here, `docs/specs/` |

Every spec gets a line in the Index of its folder's `README.md`.

## Naming, ID and status

- File: `YYYY-MM-DD-<kebab-slug>.md`.
- `Spec ID: SPEC-NN`: the next free number across all spec folders (grep for `Spec ID: SPEC-`). Numbering starts at `SPEC-01`; specs written before this format have no ID.
- `Status:` `draft` → `approved` (the user agreed) → `implemented`, or `superseded` (link the replacement in the new spec's `Supersedes:`).

## Template

```md
# Spec: <feature name>
Spec ID: SPEC-NN
Status: draft | approved | implemented
Supersedes: <link, or "none">

## Problem and user
## Goals / Non-goals
## User stories
## Acceptance criteria (EARS)
## Edge cases
## Non-functional requirements
## Inputs and provenance
## Untrusted inputs
## Open questions
```

- **Problem and user:** one concrete user, one problem, why now.
- **Goals / Non-goals:** measurable outcomes; rejected proposals go to Non-goals.
- **User stories:** only where they clarify behaviour.
- **Edge cases:** each maps to an acceptance criterion or to a Non-goal.
- **Non-functional requirements:** only the relevant ones (performance, security, accessibility, observability), each with a number or a verifiable condition.
- **Inputs and provenance:** every input with its source and owner (user text, PR diff, repo files, model output, settings).
- **Untrusted inputs:** which inputs are untrusted and the required behaviour (treated as data, fenced, never followed as instructions, size-limited).
- **Open questions:** `[NEEDS CLARIFICATION] <question>`.

## Acceptance criteria: EARS

Each criterion has an ID (`AC-1`, `AC-2`, …), is one sentence and uses one pattern:

| Pattern | Form |
|---------|------|
| Ubiquitous | `The system shall <response>.` |
| Event-driven | `WHEN <event>, the system shall <response>.` |
| State-driven | `WHILE <state>, the system shall <response>.` |
| Unwanted behaviour | `IF <unwanted condition>, THEN the system shall <response>.` |
| Optional feature | `WHERE <option is enabled>, the system shall <response>.` |

- One criterion, one observable response. Replace "properly", "fast", "robust" with a threshold, a state or a visible result.
- Failures and degradation (model down, module error, timeout) are unwanted-behaviour criteria.
- Project rules from `AGENTS.md` (commit style, files not to touch) are not EARS requirements and do not belong in a spec.
- IDs are never reused or renumbered.

| Vague | Verifiable |
|-------|------------|
| Should work well on large repositories | WHEN the repository exceeds the indexing threshold, the system shall build the overview from deterministic facts only, without reading every file in full. |
| Must not crash if the model is unavailable | IF the structured model call fails, THEN the system shall show the deterministic overview with the degradation reason. |
| Should suggest where to start reading | The system shall order the reading path by file rank in the import graph. |

Specs written before this format (Size & risk / Design / Affected files / Test plan) stay as they are.

## Index

- [2026-11-29 — Subagent roster (minimal write access)](2026-11-29-subagent-roster.md) — `implemented` (repo tooling, previous format)
- [2026-12-05 — Blast Radius](2026-12-05-blast-radius.md) — `implemented` (owner spec; server, client, mcp and e2e link here)
