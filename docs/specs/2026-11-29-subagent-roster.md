# Subagent roster (minimal write access)

**Status:** implemented

## Size & risk
Medium: six new agent files plus edits to `planner.md`, the agents README and `.claude/settings.json`. Risk trigger: permissions (Bash allowlist).

## Context & problem
`.claude/agents/` has `researcher`, `planner`, `implementer-backend`, `implementer-ui` and a README. We need the full set of 9 roles: researcher, planner, implementer, brainstorm, test-writer, architecture-reviewer, security-reviewer, plan-verifier, doc-writer. Principle: `Edit`/`Write`/`Bash` only where the role cannot work without them, each exception justified. Inputs: four `researcher` reports (repo + official Claude Code docs).

## Goals & non-goals
**Goals**
- Add the missing roles with the smallest tool set each needs.
- Reuse existing skills (`@`-imports) and the finding schema and severity scale from `pr-self-review`.
- Document the flow in the agents README.

**Non-goals**
- No generic `implementer` (the `-backend`/`-ui` pair already covers it).
- No hook scripts for path scoping; path limits are prompt-level.
- No edits to `.claude/skills/*`, `skills-lock.json`, `.env*`.

## Design

Key findings
- `tools` in frontmatter does not support `Bash(pattern)`; narrowing Bash or paths needs a `PreToolUse` hook or `permissions` rules in settings.
- Official docs reportedly strip `AskUserQuestion` from subagents (not verified here); `researcher.md` is left as is by user decision.
- Reusable assets: `.claude/skills/pr-self-review/{reviewer-prompt,severity}.md`, spec template in `server/specs/README.md`.
- The only existing hook is `gate.mjs` on Bash (`.claude/settings.json`); it stays untouched.

Roster

| Agent | Status | Model | Tools | Write/Edit/Bash justification |
|---|---|---|---|---|
| researcher | exists, unchanged | sonnet | Read, Grep, Glob, WebSearch, WebFetch, AskUserQuestion | No change. No write need |
| planner | exists, extend | opus | Read, Grep, Glob, Skill | No Write/Edit: add a "Spec draft" section; the main session saves the file |
| implementer | no generic one | n/a | n/a | `implementer-backend`/`-ui` keep `Read, Edit, Write, Grep, Glob, Bash, Skill`: Edit changes files, Write creates modules, Bash runs typecheck/tests |
| brainstorm | new | opus | Read, Grep, Glob, WebSearch, WebFetch, Skill | Read-only; the main session saves any ADR/spec |
| test-writer | new | sonnet | Read, Grep, Glob, Edit, Write, Bash | Write: new tests. Edit: extend tests. Bash: confirm red/green. Paths limited in the prompt |
| architecture-reviewer | new | opus | Read, Grep, Glob, Skill | Read-only; diff supplied by the main session |
| security-reviewer | new | opus | Read, Grep, Glob, Skill | Read-only; no Bash |
| plan-verifier | new | opus | Read, Grep, Glob | Read-only; diff supplied by the main session |
| doc-writer | new | sonnet | Read, Grep, Glob, Edit, Write | Edit: update docs and Index. Write: new docs. No Bash |

Enforcement
1. Bash allowlist for `test-writer` and the implementers in `.claude/settings.json` `permissions.allow`: `pnpm typecheck`, `pnpm test`, `pnpm exec vitest run *`, `npm run typecheck`, `npm test`. The existing gate hook stays.
2. Path scoping for `test-writer` and `doc-writer` is prompt-level only. A violation is not blocked mechanically. Edit/Write deny rules would not catch arbitrary subprocess writes anyway; `doc-writer` has no Bash.

Flow: `brainstorm → planner → implementer → (architecture-reviewer ∥ test-writer) → plan-verifier`. `security-reviewer`, `doc-writer` and `researcher` are invoked on demand.

## Affected packages & files
- New: `.claude/agents/{brainstorm,test-writer,architecture-reviewer,security-reviewer,plan-verifier,doc-writer}.md`
- Edit: `.claude/agents/planner.md`, `.claude/agents/README.md`, `.claude/settings.json`

## Risks & rollback
- Prompt-level path scoping can be ignored by the model. Mitigation: the plan-verifier flags changes outside allowed paths. Rollback: delete the new agent files.
- A wrong Bash allowlist can block checks or allow too much. Rollback: revert `.claude/settings.json`.

## Test plan
- Each agent file has valid frontmatter and every `@../skills/<x>/SKILL.md` import resolves.
- Run each reviewer on a small diff and check the output is valid JSON per `reviewer-prompt.md`.
- Ask `test-writer` and `doc-writer` for out-of-scope writes and confirm they refuse.
- Run `pnpm typecheck` through an implementer and confirm no permission prompt.

## Open questions
- Does `AskUserQuestion` actually work inside `researcher`? Docs say no; unverified.
- Should path scoping later move to a `PreToolUse` hook if prompt-level proves insufficient?
