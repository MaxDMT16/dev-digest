# DevDigest (starter)

Local-first AI pull-request review: import a PR from GitHub, run an agent review, get grounded structured findings.
This file is a map. Per-package rules live in `<package>/CLAUDE.md` and load automatically when you work in that folder — don't duplicate them here.

## Layout

**Not a workspace.** There is no root `package.json`: six standalone packages, each with its own deps and lockfile. Always `cd` into a package before running commands. Node ≥ 22; Docker for Postgres only.

| Dir | Package | What | Pkg mgr |
|-----|---------|------|---------|
| `server/` | `@devdigest/api` :3001 | Fastify 5 + Drizzle + Postgres/pgvector | pnpm |
| `client/` | `@devdigest/web` :3000 | Next.js 15 studio UI | pnpm |
| `reviewer-core/` | `@devdigest/reviewer-core` | Pure review engine (diff → prompt → LLM → findings) | npm |
| `e2e/` | `@devdigest/e2e` | Deterministic browser flows (no LLM) | npm |
| `agent-runner/` | `@devdigest/agent-runner` | Bundled CI runner exported to GitHub Actions (`@vercel/ncc`); bundle built by `dev.sh`/`e2e.sh`, not committed | pnpm |
| `mcp/` | `@devdigest/mcp` | Local stdio MCP server; thin client of the API (`.mcp.json`, built by `dev.sh`) | npm |

Each package has the same doc set: `README.md`, `docs/`, `specs/`, `INSIGHTS.md` (`e2e/specs/` holds test flows).

## Commands

```sh
./scripts/dev.sh      # from zero: Postgres + install + migrate + seed + API + web (--no-seed --no-client --db-only)
./scripts/e2e.sh      # hermetic browser e2e on alternate ports; never touches the dev DB
./scripts/mcp.sh      # all mcp/ checks in one run: typecheck, boundaries, units, smoke (--quick --no-install --live)
```

In Claude Code: `/sdd-implement <spec> <plan> [--ui <img>...] [--with-tests] [--no-pr]` runs everything after the approved spec + plan (see Agents).

Before opening a PR run `/pr-self-review`; a hook blocks `gh pr create/merge` without a passing verdict.

Package-level run/test/typecheck commands are in each `<package>/CLAUDE.md`.

## Cross-package gotchas

- Code is shared via **tsconfig path aliases**, not published modules: `@devdigest/reviewer-core` → `../reviewer-core/src`; `@devdigest/shared` → `<pkg>/src/vendor/shared`; `@devdigest/ui` → `client/src/vendor/ui`.
- A change in `reviewer-core/` also affects `server` (it type-checks against that source): run server typecheck + unit tests too.
- `server/src/vendor/shared` and `client/src/vendor/shared` are **separate copies that already differ**. When changing a shared Zod contract, edit the copy the package imports and check the other.
- CI export serves the runner bundle: run `cd agent-runner && pnpm build` (else 503 `ci_runner_bundle_missing`); rebuild after `reviewer-core/` or `server/src/vendor/shared` changes.
- CI is path-filtered per package (`.github/workflows/*.yml`); when adding a cross-package import, update the `paths:` filters.
- Conventional Commits (`feat(reviews): …`, `fix(dev): …`).
- **Never open a PR in the main repo** (`ai-agentic-engineering-neo/dev-digest`, remote `upstream`). Work only through the fork `MaxDMT16/dev-digest` (remote `origin`): push there and always pass `--repo MaxDMT16/dev-digest` to `gh pr create` (plain `gh pr create` targets the parent repo).

## Specs

- **Spec first** for any change that is medium+ in size OR risk: write the spec (usually via `spec-creator`), add it to its folder's Index, and get the user's OK before coding. Update its `Status` when done.
- Medium+ size by default: ≳3 files or ≳150 changed lines, or a new dependency. Each package's `AGENTS.md` ("Specs & docs") adds its own size and risk triggers; any one is enough.
- Skip for small, low-risk work: typo, copy, single-file bugfix, test-only, rename/refactor without behaviour change.
- Format, folder choice, IDs, status and EARS rules: [docs/specs/README.md](docs/specs/README.md). For a cross-package change, write one spec in the package that owns the contract/behaviour; the others link to it.

## Do not touch

- `.env`, `.env.local`, `server/.env`, `client/.env` — git-ignored secrets. Don't read or echo values; edit `.env.example` instead.
- `skills-lock.json`, `.claude/skills/*` — vendored skills; don't edit to fit a feature.
- Lock files and generated dirs: see each package's CLAUDE.md.
- `docker compose down -v` deletes the real dev DB volume (`devdigest_pgdata`). Never use it to "reset".

## Agents (`.claude/agents/`)

- `researcher` — read-only repo/web research.
- `spec-creator` — writer: turns the interview result handed over by `/sdd-spec` (the main session interviews you and analyses design screenshots; a subagent cannot ask questions) into one English feature spec (what, not how; EARS acceptance criteria) in the right `specs/` folder. Writes only spec files and the specs index.
- `implementation-planner` — writer: turns the decisions handed over by `/sdd-plan` (the main session reviews the requirements, asks the clarifying questions and single- vs multi-agent) into the plan saved to `docs/plans/YYYY-MM-DD-<slug>-plan.md` (tasks, owned file globs and waves, or sequential steps, plus an Execution manifest of ready task briefs). Writes only that file (hook-enforced); does not write specs and executes nothing.
- `implementer-backend` (`server/`, `reviewer-core/`, `mcp/`) and `implementer-ui` (`client/`) — implement one planned task each, including the tests for the ACs it covers, in the current checkout; run in parallel only on disjoint globs.
- `plan-verifier` — read-only; runs once after implementation: requirement matrix plus the list of ACs without a test. `test-writer` writes only those missing tests (plus integration/e2e tasks the plan gives it).
- Flow: `/sdd-spec <request> [--ui <img>...]` (main session interviews you, then `spec-creator` writes the spec = what) → user approves the spec → `/sdd-plan <spec>` (main session interviews you, then `implementation-planner` writes the plan = how) → user approves → new chat executes the saved plan: `/sdd-implement <spec> <plan> --ui <screens>` runs: implementers per wave (or one single-agent pass) → `plan-verifier` (Sonnet) → fixes → `architecture-reviewer` (Sonnet) with up to 3 fix iterations → `/pr-self-review` (you run it) → `/engineering-insights` → PR to the fork. `test-writer` is skipped by default (`--with-tests` enables it; untested ACs go back to implementers). The main session writes `INSIGHTS.md`, not the implementers.
- Agents get skills through the `skills:` frontmatter (full text preloaded; keep it to the one or two always needed) or the Skill tool on demand. `@path` lines do **not** work in agent files (only in CLAUDE.md/AGENTS.md); never paste skill text into agent files. If an implementer's skill list changes, update `implementation-planner` too.

## Insights loop

- Before working in a package, read its `INSIGHTS.md` and treat it as high-confidence guidance unless told otherwise.
- When you finish a substantial task, run `/engineering-insights` to append lessons to the touched package's `INSIGHTS.md`. Do not skip this step.
- After a multi-agent run the user runs `/agents-retro` (manual-only): it appends one row (tokens, cost, time, conflicts) to [docs/retros/ledger.md](docs/retros/ledger.md). Never edit that file by hand.

## Read when

- understanding the overall architecture, review flow, or roadmap → [README.md](README.md)
- writing or fixing tests / CI → [TESTING.md](TESTING.md)
- editing the built-in reviewer prompts or choosing a model → [docs/agent-prompts/README.md](docs/agent-prompts/README.md)
- writing or reviewing a spec → [docs/specs/README.md](docs/specs/README.md)
- working inside a package → read its `CLAUDE.md`, then its `README.md`, `docs/`, `specs/`, `INSIGHTS.md` as that file directs
