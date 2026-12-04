# MCP server best practices (DevDigest)

The agreed checklist for this server. Each section says what we do and where it lives. Spec: [../specs/2026-12-04-devdigest-mcp-server.md](../specs/2026-12-04-devdigest-mcp-server.md).

Sources: MCP specification (modelcontextprotocol.io, revisions 2025-11-25 and 2026-07-28) · [Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents) · [anthropics/skills mcp-builder](https://github.com/anthropics/skills) · [Claude Code MCP docs](https://code.claude.com/docs/en/mcp).

## 1. Design & scope
- **Outcome-oriented tools.** A tool returns the result the user wants, not a handle to poll. `run_agent_on_pr` waits and returns findings. Spec: "run_agent_on_pr flow". Code: `src/tools/run-agent-on-pr.ts`, `src/app/wait.ts`.
- **Small tool set.** Exactly 5 tools in a fixed order; each earns its place. Spec: "Goals".
- **Read-mostly.** 4 of 5 tools are read-only; the only writer starts a review. Adding repos, extracting conventions and accepting findings are non-goals. Spec: "Non-goals".

## 2. Names & descriptions
- snake_case, unique, stable names. Descriptions follow: what it does (key words first) → when to call → when not and what instead → side effects, cost, duration → what it returns → how to narrow. Descriptions are verbatim in the spec ("Tool descriptions"); code: `src/tools/*.ts`.
- Say explicitly when NOT to use a tool (`run_agent_on_pr` vs `get_findings`).
- Server `instructions`: the first two sentences are the tool-search signal (which tasks should make the model look for DevDigest tools). Code: `src/mcp/server.ts`. Spec: "Server `instructions`".

## 3. Schemas
- Flat, strict objects with primitive arguments and human identifiers (`owner/name`, PR number, agent name or id); no nested input objects.
- `.describe()` on every field with an example and the default. Spec: "Common arguments".
- `outputSchema` + `structuredContent`, and the same JSON as a text content block for clients that ignore structured content. Smoke test asserts they are equal. Code: `src/mcp/server.ts`.

## 4. Responses & token budget
- Whole response at most 25 000 characters (`CHARACTER_LIMIT`, `src/constants.ts`).
- Concise projection of findings (severity, category, file, line, title, message); no ids, traces, prompts, tokens or costs. Code: `src/domain/format.ts`. Spec: "Finding projection".
- Paging via `limit`/`offset`, severity sorted; `fitToBudget` drops the tail and sets `truncated:true` plus a `next` hint ("Showing N of M; pass min_severity=..., offset=N").
- Long free text truncated (message 500, summary 1000, agent description 200, run error 300).

## 5. Errors
- Failures the model can act on are tool results with `isError:true`, one text line, and the next step. One mapper builds them. Catalogue: spec "Error catalogue"; code `src/domain/errors.ts`.
- JSON-RPC protocol errors only for protocol problems (unknown tool, malformed request).
- Unexpected exceptions are logged to stderr; the model sees a generic line, never a stack trace.

## 6. Long-running operations
- `run_agent_on_pr` waits with progress notifications (`notifications/progress` per poll when the client sends a `progressToken`).
- Bounded wait: `wait_seconds` default 600, max 1800; `0` = start and return.
- Timeout is not an error: return `status:"running"` with `run_id` and `next: get_findings(...)`.
- Abort stops polling and in-flight HTTP but does not cancel the server run; results stay collectable. The client's tool timeout (`MCP_TOOL_TIMEOUT`) may be shorter than the wait; see [../README.md](../README.md). Code: `src/app/wait.ts`.
- Poll the DB-backed run list, not SSE. Spec: flow step 3.

## 7. Security
- PR titles, finding text and convention rules are **untrusted** content that reaches another LLM: say so in `instructions` and in descriptions, return no raw diffs, prompts or traces, truncate.
- The whitelisted port (`src/ports/devdigest-api.ts`, 8 methods, no generic `request()`) limits real powers regardless of what the model asks.
- No secrets in the package: no keys, no logging of headers or env. Provider and GitHub keys stay in the DevDigest server.
- Never send `Origin` (the API's local-only guard rejects it); stdio only, no HTTP listener, so no Origin/DNS-rebinding surface on our side.
- No token passthrough: the server does not forward client credentials to the API (there are none).
- Warn on a non-loopback `DEVDIGEST_API_URL`. Code: `src/config.ts`.

## 8. Testing & evals
- Hermetic units with an in-memory `FakeDevDigestApi` and an injected clock (`test/helpers/`); adapter tested against a loopback `node:http` fake.
- Stdio smoke (`npm run test:smoke`): spawn `dist/index.js`, `tools/list` snapshot, one call per tool, stdout is only JSON-RPC.
- MCP Inspector for manual checks: `npx @modelcontextprotocol/inspector node mcp/dist/index.js`.
- Eval-style questions to try in Claude Code against seeded data (`acme/payments-api`, PR #482): "Which DevDigest reviewers exist?", "What did DevDigest find on PR 482, only critical?", "Re-review PR 482 with the Security Reviewer", "What are the accepted conventions of acme/payments-api?". Check that the right tool is picked, with few calls and a small response.
- Spec: "Test plan".

## 9. Ops
- stdout is MCP only; all logs to stderr, level via `DEVDIGEST_MCP_LOG_LEVEL`. Code: `src/adapters/stderr-logger.ts`.
- Tool names and schemas are a public contract: version deliberately, update the smoke snapshot in the same change, note breaking changes in the spec.
- Mirrored API schemas drift with the server: `contract_mismatch` tells the user to rebuild from the same commit. See `../AGENTS.md`.
