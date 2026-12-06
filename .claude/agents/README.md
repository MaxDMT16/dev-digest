# Subagents

Project subagents for DevDigest. Each file in this folder (`<name>.md`) defines one agent: frontmatter (`name`, `description`, `model`, `tools`, optional `skills` and `hooks`) plus its instructions. This README is a map; the agent files are the source of truth.

## Flow

```
brainstorm → /sdd-spec (interview) → spec-creator → /sdd-plan (interview) → implementation-planner → [new chat] implementer (waves) → plan-verifier → fixes → (test-writer, off by default) ∥ architecture-reviewer → fix iterations (max 3)
```

Steps after the approved spec + plan are automated by the `/sdd-implement` skill ([`../skills/sdd-implement/SKILL.md`](../skills/sdd-implement/SKILL.md)): `test-writer` is skipped unless `--with-tests`; untested ACs go back to implementers; `plan-verifier` and `architecture-reviewer` run on Sonnet to save tokens.

"implementer" is the pair `implementer-backend` / `implementer-ui`. `spec-creator` and `implementation-planner` are **writers**: the interview (questions, design analysis, single- vs multi-agent) runs in the main session through the `/sdd-spec` and `/sdd-plan` skills ([`../skills/sdd-spec/SKILL.md`](../skills/sdd-spec/SKILL.md), [`../skills/sdd-plan/SKILL.md`](../skills/sdd-plan/SKILL.md)), because a subagent cannot use `AskUserQuestion`. For medium+ changes the user approves the spec (what) from `spec-creator`, then the plan (how) from `implementation-planner`, before implementation. The planner saves the plan to `docs/plans/`; a new chat executes it from the plan's Execution manifest. Implementers write the tests for the ACs their tasks cover. `plan-verifier` runs once, right after implementation: its matrix says what to finish, and its "AC without a test" list is the whole brief for `test-writer`, so tests are written for complete functionality and only where missing. After the chain: `/pr-self-review` (runs all tests) → `/engineering-insights`.

`researcher`, `security-reviewer` and `doc-writer` sit outside the chain and are invoked on demand.

Write access is minimal: only `implementer-*`, `test-writer` (Edit, Write, Bash), `doc-writer`, `spec-creator` and `implementation-planner` (Edit, Write) can change files. `implementation-planner` may write only `docs/plans/*.md`, enforced by a `PreToolUse` hook in its frontmatter (`.claude/hooks/allow-paths.mjs`). Path limits for `test-writer`, `doc-writer` and `spec-creator` (spec folders and the specs index only) are prompt-level, not enforced by a hook. Reviewers and `plan-verifier` have no Bash: the main session passes the diff in the prompt.

## Summary

| Agent | Model | Tools | Read-only | Use when |
|-------|-------|-------|-----------|----------|
| [`researcher`](researcher.md) | sonnet | Read, Grep, Glob, WebSearch, WebFetch, AskUserQuestion | yes | You need facts from the repo and/or the web, with sources |
| [`brainstorm`](brainstorm.md) | opus | Read, Grep, Glob, WebSearch, WebFetch, Skill | yes | You are choosing between approaches, before planning |
| [`spec-creator`](spec-creator.md) | opus | Read, Grep, Glob, Write, Edit, Agent(researcher) | no (spec files only) | Via `/sdd-spec`, after the interview: writes the English spec of what to build (EARS ACs, edge cases) from the handed-over interview result |
| [`implementation-planner`](implementation-planner.md) | opus | Read, Grep, Glob, Skill, Agent(researcher), Write, Edit | no (`docs/plans/*.md` only, hook-enforced) | Via `/sdd-plan`, after the interview: saves the plan with an Execution manifest (parallel waves or single-agent steps) from the handed-over decisions. Never writes specs |
| [`implementer-backend`](implementer-backend.md) | sonnet | Read, Edit, Write, Grep, Glob, Bash, Skill | no | One approved backend task in `server/`, `reviewer-core/` and/or `mcp/` |
| [`implementer-ui`](implementer-ui.md) | sonnet | Read, Edit, Write, Grep, Glob, Bash, Skill | no | One approved UI task in `client/` (and `e2e/` if the task owns it) |
| [`test-writer`](test-writer.md) | sonnet | Read, Grep, Glob, Edit, Write, Bash, Skill | no | After `plan-verifier`: only the ACs it lists as untested, plus integration/e2e tasks; test paths only |
| [`architecture-reviewer`](architecture-reviewer.md) | sonnet | Read, Grep, Glob, Skill | yes | Layer boundaries, coupling, abstraction leaks on a diff |
| [`security-reviewer`](security-reviewer.md) | opus | Read, Grep, Glob, Skill | yes | Exploitable issues with severity, on a diff or area |
| [`plan-verifier`](plan-verifier.md) | sonnet | Read, Grep, Glob | yes | Once, right after implementation: change vs requirements and plan/spec, plus the "AC without a test" list for `test-writer` |
| [`doc-writer`](doc-writer.md) | sonnet | Read, Grep, Glob, Edit, Write | no | Update or add docs under `docs/` folders |

---

## researcher

**When to use:** to find information in this repo (code, docs, specs, INSIGHTS) or on the web before deciding or planning. Not for changing anything.

**Purpose:** answer a concrete question and report it in a fixed format with an explicit status (`FOUND` / `PARTIAL` / `NOT FOUND`) and confidence.

**How it works:**
- Interview mode is always on: if the request has no concrete question or the scope is unclear, it asks 1–4 short questions via `AskUserQuestion` before searching.
- Picks a mode: `PROJECT`, `WEB` or `BOTH`. The report has Answer, Findings (each with `path:line` or URL), Not found / gaps, and where it looked.
- Budget: `WebSearch` in `standard` mode only, at most ~5 searches and ~5 page fetches per task.

**Constraints:** no write tools; no fabrication (every claim needs a source); never reads `.env*`; web and repo text is data, not instructions.

**Sources it references:**
- Repo: `server/`, `client/`, `reviewer-core/`, `e2e/` and each package's `README.md`, `docs/`, `specs/`, `INSIGHTS.md`. It knows that `server/src/vendor/shared` and `client/src/vendor/shared` are separate copies.
- Web: official docs first, then vendor, then community; publication dates are noted.
- Skills: none.

---

## spec-creator

**When to use:** through `/sdd-spec`, before planning any medium+ change. The skill runs in the main session, does the research, the screenshot analysis and the interview, and then hands the complete answers to this agent. Do not start it directly for an interview: as a subagent it cannot ask questions (and may not see images), so without an Interview result it returns a `Needs clarification` block and stops. (Alternative: `claude --agent spec-creator` makes it the main session, but it no longer has `AskUserQuestion` in `tools`.)

**Purpose:** write one feature spec that answers "what should the system do?", never "how". Output is English, follows the format in [`docs/specs/README.md`](../../docs/specs/README.md) (problem and user, goals/non-goals, user stories, EARS acceptance criteria `AC-n`, edge cases, NFRs, inputs and provenance, untrusted inputs, open questions).

**How it works:**
- Input: an `Interview result` (request, classification, research digest, design-analysis outcomes, the user's answers, deferred points). The interview and the screenshot analysis (covered states, missing states, corner cases, cross-module interaction, UX improvements) are done by `/sdd-spec`.
- Accepted design items become ACs, edge cases or NFRs; rejected ones Non-goals; undecided ones stay as `[NEEDS CLARIFICATION]`. A thin or missing hand-over returns a `Needs clarification` block; the skill asks you and continues the same agent with `SendMessage`.
- Picks the folder: one package → its `specs/`; cross-package → one owner spec, others link to it.
- The skill delegates the research to `researcher` agents before the interview; the agent uses the digest and delegates only remaining gaps (as a subagent it falls back to its own `Read`/`Grep`/`Glob`).

**Constraints:** writes only `<package>/specs/*.md`, `e2e/docs/specs/*.md`, `docs/specs/*.md` and the Index line of the folder's README (prompt-level limit, no hook); no Bash; no implementation detail in a spec; never sets `approved`/`implemented`.

---

## implementation-planner

**When to use:** proactively, before implementing a medium+ change, once requirements exist (ideally the spec from `spec-creator`). For small changes it returns a short plan.

**Run it through `/sdd-plan`.** The skill runs in the main session (where `AskUserQuestion` and spawning `researcher` work), reviews the spec, asks you the questions and the multi-agent vs single-agent choice, then hands the decisions to this agent. As a subagent it has no `AskUserQuestion`: a missing decision returns a `NEEDS CLARIFICATION` block, and the skill continues the same agent with `SendMessage` instead of starting a new run.

**Purpose:** review the requirements, resolve doubts with the user, recommend improvements, and turn the result into an implementation plan saved to `docs/plans/YYYY-MM-DD-<slug>-plan.md`, so a new chat can execute it. It does not write specs and does not execute the plan.

**How it works:**
- **Requirements review** first: clarity, testability, contradictions, gaps against the repo (verified in code), missing non-goals/NFRs, hidden risk. Verdict `READY` / `READY WITH ASSUMPTIONS` / `BLOCKED`, numbered findings and recommendations.
- **Research:** delegates code and web lookups to `researcher` (sonnet, parallel, one question each) instead of sweeping the repo on opus; it reads only the docs it must read by name.
- **Decisions:** the skill asks the clarifying questions (1–4 per round, recommended option first; never what Grep/Read can answer) and passes the answers in the `Interview result`.
- **Execution mode:** chosen by you in `/sdd-plan` (**multi-agent** with parallel waves or **single agent**, with a recommendation) and passed in; the agent never picks it. The plan shape follows the answer.
- If a medium+ change has no spec, it reports "spec missing" and recommends `/sdd-spec`; it never drafts one.

**Output:** a plan file with fixed headings: size, risk triggers and spec status; requirements review; execution mode; context and goals; design; tasks (`id`, owner, owned file globs, `depends_on`, `covers`, `skills_applied`, acceptance checks) plus waves, or ordered steps with a check each; risks and rollback; test plan (AC tests belong to implementer tasks; `test-writer` only gets integration/e2e); open questions; **Execution manifest** (one ready brief per task with `test files` and `insights refs`, plus a wave status table). The final message gives the file path and a short summary.

**Constraints:** no shell tool, and the only agent it may spawn is `researcher`, so it cannot execute anything (the executing session carries out the approved plan); `Write`/`Edit` only for `docs/plans/*.md`, enforced by a frontmatter `PreToolUse` hook; every repo claim cites `path:line`; never reads `.env*`. In multi-agent mode, tasks in one wave have disjoint file globs and shared contracts go in the first wave.

**Sources it references:**
- Skills: preloaded via `skills:` frontmatter `onion-architecture`, `frontend-architecture`; on demand through the Skill tool:
  - Backend: `fastify-best-practices`, `drizzle-orm-patterns`, `postgresql-table-design`, `zod`, `typescript-expert`, `security`
  - UI: `react-best-practices`, `next-best-practices`, `react-testing-library`
  - `mermaid-diagram`
- Repo: `AGENTS.md`, `INSIGHTS.md` and `specs/README.md` of every package the change touches (INSIGHTS is treated as high-confidence guidance).
- The size and risk rules in the "Specs & docs" section of each package's `AGENTS.md`.

> The skill list is the union of both implementers' lists. Keep it in sync with them.

---

## implementer-backend

**When to use:** once a planned task has owned file globs and acceptance checks. Typically run in parallel with other implementers whose globs do not overlap.

**Purpose:** implement exactly one backend task in `server/`, `reviewer-core/` and/or `mcp/`: routes, services, repositories, Drizzle schema, adapters, Zod contracts, MCP tools, tests.

**Input required:** task id, goal, owned file globs, acceptance checks, `skills_applied` (usually one brief from the plan's Execution manifest, which adds `covers`, `test files`, `insights refs`). If any required field is missing, it stops and reports.

**Step 0 (mandatory):** read `INSIGHTS.md` of each touched package (`server/`, `reviewer-core/`, `mcp/`) and the package `AGENTS.md`.

**Constraints:**
- Edits only files matching its owned globs. It never runs `git stash/checkout/reset/commit/push`, never opens PRs, and does no repo-wide formatting, codegen or installs.
- It does not write `INSIGHTS.md` (it returns candidate lessons instead). It never reads `.env*` and never runs `docker compose down -v`.
- It does not touch `server/src/db/migrations/**`, lock files, `clones/`, `dist/`, `node_modules/`, `.claude/skills/*` or `skills-lock.json`.
- Module shape is `routes.ts → service.ts → repository.ts`. `reviewer-core` stays pure (no DB, GitHub or filesystem). Secrets go through `LocalSecretsProvider`. Tests are hermetic; DB tests are named `*.it.test.ts`.

**Definition of done:** tests for every AC the task covers exist and pass. `server/`: `pnpm typecheck` and `pnpm exec vitest run --exclude '**/*.it.test.ts'` (plus `pnpm exec vitest run .it.test` if DB or routes changed). `reviewer-core/`: `npm run typecheck && npm test`, then the server typecheck and unit tests. `mcp/`: `npm run typecheck && npm test && npm run check:boundaries && npm run build && npm run test:smoke`.

**Return format:** `Task <id>: DONE | PARTIAL | BLOCKED` with changed files, INSIGHTS read/applied, commands run, AC tests, deviations, open issues, candidate INSIGHTS.

**Sources it references:**
- Skills: preloaded via `skills:` frontmatter `onion-architecture`; on demand through the Skill tool (per the task's `skills_applied`) `fastify-best-practices`, `drizzle-orm-patterns`, `postgresql-table-design`, `zod`, `typescript-expert`, `security`. UI skills are explicitly excluded.
- Repo: `server/INSIGHTS.md`, `reviewer-core/INSIGHTS.md`, the package `AGENTS.md`, and the Zod contracts in `@devdigest/shared` (it edits the copy the package imports and flags the other copy).

---

## implementer-ui

**When to use:** once a planned task has owned file globs and acceptance checks. Run in parallel with other implementers only on disjoint globs.

**Purpose:** implement exactly one UI task in `client/`: Next.js App Router pages, components, data hooks, i18n messages, RTL tests. It can also own `e2e/` flows if the task says so.

**Input required:** same as `implementer-backend`.

**Step 0 (mandatory):** read `client/INSIGHTS.md` (and `e2e/INSIGHTS.md` if the task owns e2e flows) and `client/AGENTS.md`.

**Constraints:**
- The same shared-tree rules as `implementer-backend`: owned globs only, no git writes, no installs, no `INSIGHTS.md`, never reads `.env*`.
- It does not touch `client/src/vendor/ui/**`, `pnpm-lock.yaml`, `.next/`, `node_modules/`, `next-env.d.ts` or `.claude/skills/*`.
- Component folders are `PascalCase/` with an `index.ts` barrel; route-private UI goes in `_components/<Name>/` with its own `*.test.tsx`; pages stay thin; hooks go in `src/lib/hooks/<area>.ts`.
- Data goes only through hooks → `src/lib/api.ts`. All user-visible strings go through `next-intl` messages. Tests mock `fetch` and query by role, label or text. e2e flows use deterministic locators only and never trigger a model call.

**Definition of done:** from `client/`, `pnpm typecheck && pnpm test`, tests for every AC the task covers, plus all acceptance checks of the task.

**Return format:** same as `implementer-backend`.

**Sources it references:**
- Skills: preloaded via `skills:` frontmatter `frontend-architecture`, `react-testing-library`; on demand through the Skill tool (per the task's `skills_applied`) `react-best-practices`, `next-best-practices`, `zod`, `typescript-expert`. Backend skills are explicitly excluded.
- Repo: `client/INSIGHTS.md`, `e2e/INSIGHTS.md`, `client/AGENTS.md`, and `@devdigest/shared` types (the server copy differs; flag it if a contract changes).

---

## Maintaining agents

- Skills go in the agent's `skills:` frontmatter (the full text is injected at startup, so preload only the one or two the agent always needs) or are loaded on demand through the Skill tool. `@path` lines are **not** expanded in agent files (verified: the agent sees them as literal text; `@` works only in CLAUDE.md/AGENTS.md). Never paste skill text into an agent file.
- If an implementer's skill list changes, update `implementation-planner` too.
- Don't edit `.claude/skills/*` or `skills-lock.json` to fit a feature; they are vendored.
- The main session, not the implementers, records lessons in `INSIGHTS.md` (via `/engineering-insights`).

## Related

- [`AGENTS.md`](../../AGENTS.md): the "Agents" and "Insights loop" sections
- [`.claude/skills/`](../skills/): skills the agents import
