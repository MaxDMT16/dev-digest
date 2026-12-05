# mcp — `@devdigest/mcp`

Local **stdio MCP server** for DevDigest (bin `devdigest-mcp`). A thin client of the DevDigest HTTP API: it lets a coding agent list reviewer agents, run a review on a PR, read findings and read repo conventions. Standalone package: it does **not** import server code or `@devdigest/shared` (Zod 3 there, Zod 4 here).

## Stack
TypeScript (ESM, Node ≥ 22) · MCP TypeScript SDK (choice recorded in [docs/adr/0001-mcp-sdk-choice.md](docs/adr/0001-mcp-sdk-choice.md)) · Zod 4 · Vitest · **npm** (not pnpm).

## Map
Onion layout, dependency direction points inward (see the spec for the full table):

| Ring | Files in `src/` | May import |
|---|---|---|
| Domain | `domain/*` (types, format, resolve, errors), `constants.ts` | `zod`, domain |
| Port | `ports/devdigest-api.ts` (`DevDigestApi`, whitelist of 9 methods), `ports/logger.ts`, `ports/clock.ts` | domain |
| Application | `tools/*.ts` (shared argument schemas in `tools/args.ts`), `app/wait.ts` | domain, port. No SDK, `fetch`, `process.env` |
| Infrastructure | `adapters/http-devdigest-api.ts`, `adapters/stderr-logger.ts`, `adapters/system-clock.ts` | domain, port, `node:*` |
| Presentation | `mcp/server.ts` (the only SDK user besides `index.ts`) | application, domain |
| Composition root | `index.ts`, `config.ts` (only place with `process.env`) | all |

Tests in `test/` (units with an in-memory `FakeDevDigestApi` in `test/helpers/`, stdio smoke in `test/smoke/`).

## Commands
```sh
npm ci
npm run typecheck
npm test                  # vitest run, hermetic
npm run check:boundaries  # grep script: enforces the boundary rules below
npm run build             # emits dist/ (bin devdigest-mcp -> dist/index.js)
npm run test:smoke        # builds, spawns dist/index.js over stdio against a fake API
npm run start             # node dist/index.js
npm run dev               # run from source
npm run inspector         # MCP Inspector
```
Env: `DEVDIGEST_API_URL` (default `http://127.0.0.1:3001`), `DEVDIGEST_MCP_LOG_LEVEL`, `DEVDIGEST_MCP_POLL_MS`.

## Conventions (non-negotiable)
- **stdout is MCP only.** Never `console.log` or write anything else to stdout; all logs go to stderr (`adapters/stderr-logger.ts`). Never log headers, env values or secrets.
- **Boundaries** (enforced by `npm run check:boundaries`): `@modelcontextprotocol` only in `src/mcp/server.ts` and `src/index.ts`; `fetch(` only in `src/adapters/`; `process.env` only in `src/config.ts`; `src/tools`, `src/domain`, `src/app` never import `adapters/` or `mcp/`.
- **The port is the authority limit.** Only the 9 whitelisted `DevDigestApi` methods exist; no generic `request()`. Adding a method needs a spec update and a whitelist test.
- **Never send an `Origin` header** to the API (the API answers 403).
- **Contract mirrors.** Response schemas in `adapters/` are loose copies of server contracts, each commented with its source (`server/src/vendor/shared/contracts/*:line`). **Changing a server contract mirrored here (platform, review-api, findings, trace, knowledge, brief) requires checking `mcp/`.**
- Tool names are a public contract: snake_case, stable, registered in a fixed order; changing a name or schema is a breaking change (the smoke snapshot must be updated deliberately).
- Every model-visible error is a tool result `isError:true` with a next step, built by the one error mapper. Protocol errors only for protocol problems.
- Tests are hermetic: no real API, LLM or network beyond loopback fakes; no `as any`.

### Principles checklist (review every tool change against it)
1. Result, not operation: the tool returns the outcome (e.g. waits for the review), not a handle.
2. Flat primitive arguments with human identifiers (`owner/name`, PR number, agent name), `.describe()` with example and default.
3. Concise structured output within 25 000 chars (`fitToBudget`), `structuredContent` equals the text JSON.
4. Every error names the next step; read tools carry `readOnlyHint: true`.
5. Domain code limits real powers (whitelisted port); PR-derived text is untrusted.
6. Server `instructions` open with 1-2 sentences on which tasks should make the model search for DevDigest tools.

## Do not touch
- `dist/`, `node_modules/`: generated.
- `package-lock.json`: only via `npm install` / `npm ci`. Don't mix in pnpm/yarn.

## Specs & docs
**Spec first** for any change that is medium+ in size OR risk: write `specs/YYYY-MM-DD-<slug>.md` from the template in [specs/README.md](specs/README.md), link it from that README, and get the user's OK before coding. Update its `Status` when done. Skip for small/low-risk work (typo, copy, single-file bugfix, test-only, rename/refactor without behaviour change).
- Medium+ size: new tool, new port method, ≳3 files or ≳150 changed lines, new dependency.
- Medium+ risk (any one): tool names, descriptions or schemas (public contract); anything that starts LLM runs or spends money; the port whitelist; untrusted-content handling; transport or SDK change.

**Docs:** [docs/README.md](docs/README.md) (best practices, ADRs). Current spec: [specs/2026-12-04-devdigest-mcp-server.md](specs/2026-12-04-devdigest-mcp-server.md).

## Read when
- changing tools, errors, config or the flow → [specs/2026-12-04-devdigest-mcp-server.md](specs/2026-12-04-devdigest-mcp-server.md), then [README.md](README.md)
- writing tool names, descriptions, schemas or responses → [docs/best-practices.md](docs/best-practices.md)
- adding imports, I/O or a port method, or reviewing layering → [../.claude/skills/onion-architecture/SKILL.md](../.claude/skills/onion-architecture/SKILL.md)
- before a medium+ change → [specs/README.md](specs/README.md)
- starting non-trivial work here, or after a surprising gotcha → [INSIGHTS.md](INSIGHTS.md)
- writing or fixing tests / CI → [../TESTING.md](../TESTING.md)
