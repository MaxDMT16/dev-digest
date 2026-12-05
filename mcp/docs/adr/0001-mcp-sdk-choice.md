# ADR 0001: MCP SDK choice (v2 `@modelcontextprotocol/server`)

Status: accepted
Date: 2026-12-04

## Context
The spec (`mcp/specs/2026-12-04-devdigest-mcp-server.md`) says: use the v2 SDK
(`@modelcontextprotocol/server`, needs Zod >= 4.2) if `npm view` shows a stable 2.x; otherwise fall back to
v1 (`@modelcontextprotocol/sdk`).

Checked on 2026-12-04 with `npm view <pkg> dist-tags`:

| Package | `latest` |
|---|---|
| `@modelcontextprotocol/server` | 2.4.0 (2.0.0 shipped as stable; the README calls v2 "the stable release line") |
| `@modelcontextprotocol/client` | 2.4.0 |
| `@modelcontextprotocol/sdk` (v1) | 1.32.2 |
| `zod` | 4.6.7 |

`@modelcontextprotocol/server@2.4.0` depends on `zod ^4.2.0`. v1 1.32.2 accepts Zod 3.25 or 4.

## Decision
- Use **`@modelcontextprotocol/server@2.4.0`** with **`zod@4.6.7`** at runtime.
- Dev only: **`@modelcontextprotocol/client@2.4.0`** (stdio client for the smoke test), `typescript`, `vitest`, `tsx`, `@types/node`.
- Serve stdio with `serveStdio(factory)` from `@modelcontextprotocol/server/stdio`: it picks the protocol era from the opening message, so both 2025-era clients (`initialize` handshake, e.g. Claude Code today) and 2026-07-28 clients work from the same server factory.
- Register tools with `McpServer.registerTool` using `z.strictObject` input and `z.object` output schemas (Standard Schema + JSON, no raw shapes).
- The SDK stays confined to `src/mcp/server.ts` and `src/index.ts` (enforced by `npm run check:boundaries`), so swapping the SDK or falling back to v1 touches two files.
- `@devdigest/shared` is NOT reused: it is Zod 3 and a path alias into `server/`. `adapters/` has narrow, loose Zod 4 response schemas, each citing its source contract.

## Consequences
- Good: current, supported SDK; Zod 4 end to end; `outputSchema` validation of `structuredContent` by the SDK.
- Good: `ctx.mcpReq.signal` and `ctx.mcpReq.notify` give abort handling and progress notifications without extra plumbing.
- Cost: v2 is new and its API differs from most tutorials (v1: `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`, `StdioServerTransport`). Do not mix v1 snippets in.
- Cost: TypeScript >= 6 does not auto-include `@types/*`; `tsconfig.json` sets `"types": ["node"]`.
- Cost: the SDK validates `structuredContent` against `outputSchema`, so error results carry only `content` + `isError` (no `structuredContent`).
- Fallback: if v2 regresses, install `@modelcontextprotocol/sdk@1`, rewrite `src/mcp/server.ts` and the bootstrap in `src/index.ts`; the tools, domain, ports and adapters do not change. Record that in a new ADR.
