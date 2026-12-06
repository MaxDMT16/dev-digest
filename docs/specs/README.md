# Specs

The single source of the spec format for the whole repo: where a spec goes, the template and how to write acceptance criteria. When a spec is needed is defined in the root [AGENTS.md](../../AGENTS.md) ("Specs"). Package `specs/README.md` files hold only their package hints and their Index; package `AGENTS.md` files hold only their own medium+ triggers.

This folder also holds owner specs for changes that no single package owns (cross-package features, repo tooling such as agents), with its own Index below.

## What a spec is

A feature spec describes **one behaviour change** and answers **what** the system must do. The **how** (files, modules, schemas, task order) belongs to the plan in [`docs/plans/`](../plans/), produced by `implementation-planner`. Implementation details appear in a spec only when they are part of an external contract (HTTP route and payload shape, MCP tool name and schema, CLI flags).

A spec is as short as the complexity allows. A few pages is a guide, not a limit: if it grows, check whether it mixes several features or contains plan content.

Specs are drafted by the [`spec-creator`](../../.claude/agents/spec-creator.md) agent after the interview, which the main session runs through the [`/sdd-spec`](../../.claude/skills/sdd-spec/SKILL.md) skill, and are written in **English**.

## Where a spec goes

| Change | Folder |
|--------|--------|
| One package | `<package>/specs/` (`server`, `client`, `reviewer-core`, `mcp`) |
| e2e runner, flows, hermetic stack | `e2e/docs/specs/` (`e2e/specs/` holds executable flows, not specs) |
| Several packages | One owner spec in the package that owns the contract or behaviour; the others only link to it from their Index |
| Several packages, no single owner, or repo tooling | here, `docs/specs/` |

Every spec gets a line in the Index of its folder's `README.md`, in this format:

```md
- [YYYY-MM-DD — <title>](<relative path>) — `<status>` (<note>)
```

The note says how the spec relates to others: `owner spec; <packages> link here`, `behaviour: [owner spec](<path>)` for a package that only links to an owner spec, `amends <spec>`, or `previous format`. Omit the parentheses when there is nothing to say. A package that links to an owner spec in another folder adds the same line format pointing to that file.

## Naming, ID and status

- File: `YYYY-MM-DD-<kebab-slug>.md`.
- `Spec ID: SPEC-NN`: the next free number across all spec folders (grep for `Spec ID: SPEC-`). Numbering starts at `SPEC-01`; specs written before this format have no ID.
- `Status:` `draft` → `approved` (the user agreed) → `implemented`, or `superseded` (link the replacement in the new spec's `Supersedes:`).

## Changing an approved spec

Small changes to the same behaviour amend the spec in place; a different behaviour or a reversed decision gets a new spec with `Supersedes:`.

- New criteria take the next free ID (`AC-7` after `AC-6`), even if they belong to an earlier group.
- A removed criterion stays in place, struck through, with the date and reason: `~~AC-3: …~~ Removed YYYY-MM-DD: <reason>`. Its ID is never reused.
- A changed criterion is removed as above and re-added under a new ID, so plans and tests that cite the old ID stay traceable.
- Add a line to `## Changelog` at the end of the spec: `- YYYY-MM-DD: <what changed and why> (AC-n added, AC-m removed)`.
- `Status` returns to `draft` until the user approves the amendment, then `approved`; it becomes `implemented` again once the amendment ships.
- Specs from another folder that amend this one note `amends <spec>` in their Index line.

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
## Assumptions
## Open questions
## Changelog
```

- **Problem and user:** one concrete user, one problem, why now.
- **Goals / Non-goals:** measurable outcomes; rejected proposals go to Non-goals.
- **User stories:** only where they clarify behaviour.
- **Edge cases:** each maps to an acceptance criterion or to a Non-goal.
- **Non-functional requirements:** only the relevant ones, each with a number or a verifiable condition. Categories: performance, security, accessibility, observability, and **cost**: whether an action starts an LLM run or spends money, which user action triggers it, and the token or spend limit (for example "at most one model call per PR per run", "no model call on page load").
- **Inputs and provenance:** every input with its source and owner (user text, PR diff, repo files, model output, settings).
- **Untrusted inputs:** which inputs are untrusted and the required behaviour (treated as data, fenced, never followed as instructions, size-limited). DevDigest defaults, untrusted unless the spec says otherwise:
  - PR title, description, comments and diff (author-controlled);
  - repository files, commit messages and branch names;
  - model output (findings, intent, summaries, extracted conventions), until validated against its schema and grounded in the diff;
  - convention and skill text imported from a repository or written by a user, when it is fed into a prompt;
  - GitHub API responses and web content;
  - text inside screenshots or uploaded files.

  List only the defaults this feature touches, plus any new input; say why if a default is treated as trusted.
- **Assumptions:** facts the spec relies on but does not require or verify (for example "the repository is already indexed", "a GitHub token is configured"). If an assumption may be false, add an unwanted-behaviour criterion for that case or move it to Open questions.
- **Open questions:** `[NEEDS CLARIFICATION] <question>`.
- **Changelog:** empty until the first amendment after approval (see "Changing an approved spec"). Omit the section in a new draft.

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

- [2026-11-29 — Subagent roster (minimal write access)](2026-11-29-subagent-roster.md) — `approved` (repo tooling, previous format; amended 2026-12-05)
- [2026-12-05 — Blast Radius](2026-12-05-blast-radius.md) — `implemented` (owner spec; server, client, mcp and e2e link here)
