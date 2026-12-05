# DevDigest (starter)

Local-first AI pull-request review: import a PR from GitHub, run an agent review, get grounded structured findings.
This file is a map. Per-package rules live in `<package>/CLAUDE.md` and load automatically when you work in that folder — don't duplicate them here.

## Layout

**Not a workspace.** There is no root `package.json`: five standalone packages, each with its own deps and lockfile. Always `cd` into a package before running commands. Node ≥ 22; Docker for Postgres only.

| Dir | Package | What | Pkg mgr |
|-----|---------|------|---------|
| `server/` | `@devdigest/api` :3001 | Fastify 5 + Drizzle + Postgres/pgvector | pnpm |
| `client/` | `@devdigest/web` :3000 | Next.js 15 studio UI | pnpm |
| `reviewer-core/` | `@devdigest/reviewer-core` | Pure review engine (diff → prompt → LLM → findings) | npm |
| `e2e/` | `@devdigest/e2e` | Deterministic browser flows (no LLM) | npm |
| `mcp/` | `@devdigest/mcp` | Local stdio MCP server; thin client of the API (`.mcp.json`, built by `dev.sh`) | npm |

Each package has the same doc set: `README.md`, `docs/`, `specs/`, `INSIGHTS.md` (`e2e/specs/` holds test flows).

## Commands

```sh
./scripts/dev.sh      # from zero: Postgres + install + migrate + seed + API + web (--no-seed --no-client --db-only)
./scripts/e2e.sh      # hermetic browser e2e on alternate ports; never touches the dev DB
./scripts/mcp.sh      # all mcp/ checks in one run: typecheck, boundaries, units, smoke (--quick --no-install --live)
```

Before opening a PR run `/pr-self-review`; a hook blocks `gh pr create/merge` without a passing verdict.

Package-level run/test/typecheck commands are in each `<package>/CLAUDE.md`.

## Cross-package gotchas

- Code is shared via **tsconfig path aliases**, not published modules: `@devdigest/reviewer-core` → `../reviewer-core/src`; `@devdigest/shared` → `<pkg>/src/vendor/shared`; `@devdigest/ui` → `client/src/vendor/ui`.
- A change in `reviewer-core/` also affects `server` (it type-checks against that source): run server typecheck + unit tests too.
- `server/src/vendor/shared` and `client/src/vendor/shared` are **separate copies that already differ**. When changing a shared Zod contract, edit the copy the package imports and check the other.
- CI is path-filtered per package (`.github/workflows/*.yml`); when adding a cross-package import, update the `paths:` filters.
- Medium+ size/risk changes need a spec first (rule in each `<package>/CLAUDE.md`). For a cross-package change, write one spec in the package that owns the contract/behaviour; the others link to it.
- Conventional Commits (`feat(reviews): …`, `fix(dev): …`).
- **Never open a PR in the main repo** (`ai-agentic-engineering-neo/dev-digest`, remote `upstream`). Work only through the fork `MaxDMT16/dev-digest` (remote `origin`): push there and always pass `--repo MaxDMT16/dev-digest` to `gh pr create` (plain `gh pr create` targets the parent repo).

## Do not touch

- `.env`, `.env.local`, `server/.env`, `client/.env` — git-ignored secrets. Don't read or echo values; edit `.env.example` instead.
- `skills-lock.json`, `.claude/skills/*` — vendored skills; don't edit to fit a feature.
- Lock files and generated dirs: see each package's CLAUDE.md.
- `docker compose down -v` deletes the real dev DB volume (`devdigest_pgdata`). Never use it to "reset".

## Agents (`.claude/agents/`)

- `researcher` — read-only repo/web research.
- `planner` — read-only; returns a structured Development Plan with tasks, owned file globs and parallel waves.
- `implementer-backend` (`server/`, `reviewer-core/`, `mcp/`) and `implementer-ui` (`client/`) — implement one planned task each, in the current checkout; run in parallel only on disjoint globs.
- Flow: `planner` → user approves → save a spec if medium+ → implementers per wave → `/pr-self-review` → `/engineering-insights` (the main session writes `INSIGHTS.md`, not the implementers).
- Skills are `@`-imported from `.claude/skills/*/SKILL.md` in each agent; never paste skill text into agent files. If an implementer's skill list changes, update `planner` too.

## Insights loop

- Before working in a package, read its `INSIGHTS.md` and treat it as high-confidence guidance unless told otherwise.
- When you finish a substantial task, run `/engineering-insights` to append lessons to the touched package's `INSIGHTS.md`. Do not skip this step.

## Read when

- understanding the overall architecture, review flow, or roadmap → [README.md](README.md)
- writing or fixing tests / CI → [TESTING.md](TESTING.md)
- editing the built-in reviewer prompts or choosing a model → [docs/agent-prompts/README.md](docs/agent-prompts/README.md)
- working inside a package → read its `CLAUDE.md`, then its `README.md`, `docs/`, `specs/`, `INSIGHTS.md` as that file directs
