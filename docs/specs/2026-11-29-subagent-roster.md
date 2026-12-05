# Subagent roster (minimal write access)

**Status:** approved (amended 2026-12-05; see Changelog)

## Size & risk
Medium: six new agent files plus edits to `planner.md`, the agents README and `.claude/settings.json`. Risk trigger: permissions (Bash allowlist).

## Context & problem
`.claude/agents/` has `researcher`, `planner`, `implementer-backend`, `implementer-ui` and a README. We need the full set of 9 roles: researcher, planner, implementer, brainstorm, test-writer, architecture-reviewer, security-reviewer, plan-verifier, doc-writer. Principle: `Edit`/`Write`/`Bash` only where the role cannot work without them, each exception justified. Inputs: four `researcher` reports (repo + official Claude Code docs).

## Goals & non-goals
**Goals**
- Add the missing roles with the smallest tool set each needs.
- Reuse existing skills (preloaded through the agent's `skills:` frontmatter or loaded on demand through the Skill tool; `@path` lines are not expanded in agent files) and the finding schema and severity scale from `pr-self-review`.
- Document the flow in the agents README.

**Non-goals**
- No generic `implementer` (the `-backend`/`-ui` pair already covers it).
- No hook scripts for path scoping, except the one on `implementation-planner` (see Changelog); other path limits are prompt-level.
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
| planner | exists, extend (since renamed `implementation-planner`) | opus | Read, Grep, Glob, Skill, AskUserQuestion, Write, Edit | Originally no Write/Edit. Amended: Write/Edit only for `docs/plans/*.md`, enforced by a frontmatter `PreToolUse` hook, so the plan survives into a new chat. Specs come from `spec-creator` |
| implementer | no generic one | n/a | n/a | `implementer-backend`/`-ui` keep `Read, Edit, Write, Grep, Glob, Bash, Skill`: Edit changes files, Write creates modules, Bash runs typecheck/tests |
| brainstorm | new | opus | Read, Grep, Glob, WebSearch, WebFetch, Skill | Read-only; the main session saves any ADR/spec |
| test-writer | new | sonnet | Read, Grep, Glob, Edit, Write, Bash | Write: new tests. Edit: extend tests. Bash: run the new tests (Skill added to load the testing skill). Paths limited in the prompt |
| architecture-reviewer | new | opus | Read, Grep, Glob, Skill | Read-only; diff supplied by the main session |
| security-reviewer | new | opus | Read, Grep, Glob, Skill | Read-only; no Bash |
| plan-verifier | new | opus | Read, Grep, Glob | Read-only; diff supplied by the main session |
| doc-writer | new | sonnet | Read, Grep, Glob, Edit, Write | Edit: update docs and Index. Write: new docs. No Bash |

Enforcement
1. Bash allowlist for `test-writer` and the implementers in `.claude/settings.json` `permissions.allow`: `pnpm typecheck`, `pnpm test`, `pnpm exec vitest run *`, `npm run typecheck`, `npm test`. The existing gate hook stays.
2. Path scoping for `test-writer` and `doc-writer` is prompt-level only (amended: `implementation-planner` is hook-enforced, see Changelog). A violation is not blocked mechanically. Edit/Write deny rules would not catch arbitrary subprocess writes anyway; `doc-writer` has no Bash.

Flow (amended): `brainstorm → spec-creator → implementation-planner → implementer → plan-verifier → fixes → (test-writer ∥ architecture-reviewer)`; the current flow is in `.claude/agents/README.md`. `security-reviewer`, `doc-writer` and `researcher` are invoked on demand.

## Affected packages & files
- New: `.claude/agents/{brainstorm,test-writer,architecture-reviewer,security-reviewer,plan-verifier,doc-writer}.md`
- Edit: `.claude/agents/planner.md`, `.claude/agents/README.md`, `.claude/settings.json`

## Risks & rollback
- Prompt-level path scoping can be ignored by the model. Mitigation: the plan-verifier flags changes outside allowed paths. Rollback: delete the new agent files.
- A wrong Bash allowlist can block checks or allow too much. Rollback: revert `.claude/settings.json`.

## Test plan
- Each agent file has valid frontmatter and every skill named in `skills:` or listed for on-demand loading exists in `.claude/skills/`; a probe agent with no tools quotes the first heading of each preloaded skill.
- Run each reviewer on a small diff and check the output is valid JSON per `reviewer-prompt.md`.
- Ask `test-writer` and `doc-writer` for out-of-scope writes and confirm they refuse.
- Run `pnpm typecheck` through an implementer and confirm no permission prompt.

## Open questions
- Does `AskUserQuestion` actually work inside `researcher`? Docs say no; unverified.
- Should path scoping later move to a `PreToolUse` hook if prompt-level proves insufficient?

## Changelog
- 2026-12-05: skills are no longer `@`-imported in agent files (verified: the agent sees the lines as literal text, so the skills never loaded); they go in `skills:` frontmatter or are loaded through the Skill tool. `implementation-planner` may write `docs/plans/*.md`, hook-enforced (`.claude/hooks/allow-paths.mjs`). `test-writer` no longer proves red/green and gets `Skill`. Flow reordered: `plan-verifier` runs once, before `test-writer`. Previous-format spec, so no AC ids were added or removed.
