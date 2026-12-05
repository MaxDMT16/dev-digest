# `@devdigest/mcp`: DevDigest MCP server

A local **stdio MCP server** that lets a coding agent (Claude Code, Cursor, MCP Inspector) use DevDigest: list reviewer agents, run a review on a pull request and get the finished findings, read an existing verdict and read a repo's conventions. It is a thin client of the DevDigest HTTP API (`DEVDIGEST_API_URL`, default `http://127.0.0.1:3001`): no DB, no server imports.

Design and decisions: [specs/2026-12-04-devdigest-mcp-server.md](specs/2026-12-04-devdigest-mcp-server.md). Best practices: [docs/best-practices.md](docs/best-practices.md).

## Tools

| Tool | Purpose | Read-only |
|---|---|---|
| `list_agents` | List configured reviewer agents (id, name, description, enabled, model) | yes |
| `run_agent_on_pr` | Run one agent on a PR and wait for the review (verdict, summary, counts, findings). Starts a paid LLM run | **no** |
| `get_findings` | Verdict and findings of reviews already completed on a PR (free, instant) | yes |
| `get_conventions` | Coding conventions extracted for a repo (rule, category, status, evidence) | yes |
| `get_blast_radius` | Impact map of a PR from the existing code index: changed symbols, direct callers (file:line), affected HTTP endpoints and cron jobs; `degraded=true` + `reason` when the index is incomplete (resync the repo in the DevDigest UI). Free, never re-indexes | yes |

Repos are `owner/name` and must already be added in DevDigest; PRs are GitHub numbers.

## Install & build

```sh
cd mcp
npm ci
npm run build        # emits dist/index.js (bin: devdigest-mcp)
```

`./scripts/dev.sh` does this for you (installs deps and builds `mcp/dist`; skip with `--no-mcp`). The server itself is **not** a background process of `dev.sh`: the MCP client launches it over stdio on demand.

## Use it from Claude Code

The repo root contains [`.mcp.json`](../.mcp.json):

```json
{ "mcpServers": { "devdigest": { "type": "stdio", "command": "node", "args": ["mcp/dist/index.js"],
  "env": { "DEVDIGEST_API_URL": "${DEVDIGEST_API_URL:-http://127.0.0.1:3001}" } } } }
```

1. Start the API (`./scripts/dev.sh`) so `mcp/dist` is built and `:3001` is up.
2. Open Claude Code in the repo root (the `args` path is relative to it). Project-scoped servers need approval: accept the `devdigest` prompt, or run `/mcp` to review it.
3. Ask, for example: "What did DevDigest find on PR 482 of acme/payments-api?"

It uses `node` directly, not `npm run`, because npm prints a banner to stdout and stdout must carry MCP only.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | API base URL (http/https; warns on a non-loopback host). Use `127.0.0.1`, not `localhost`: Node may resolve `::1` while the API binds IPv4 |
| `DEVDIGEST_MCP_LOG_LEVEL` | `info` | `error` / `warn` / `info` / `debug`; logs go to stderr |
| `DEVDIGEST_MCP_POLL_MS` | `3000` | Run polling interval (min 250; for tests) |

## Long runs and `MCP_TOOL_TIMEOUT`

`run_agent_on_pr` waits for the review: up to `wait_seconds` (default **600**, max 1800), reporting progress. Claude Code limits a tool call with `MCP_TOOL_TIMEOUT` (milliseconds). If that is shorter than your wait, either raise it (`MCP_TOOL_TIMEOUT=900000 claude`) or pass a smaller `wait_seconds`. Nothing is lost on timeout: the run continues on the server and `get_findings(repo, pr, run_id)` returns it. `wait_seconds: 0` starts the run and returns at once.

## MCP Inspector

```sh
npx @modelcontextprotocol/inspector node mcp/dist/index.js
```

Run it from the repo root with the API up; try the seeded `acme/payments-api`, PR #482.

## Commands

```sh
npm run typecheck
npm test                  # hermetic units
npm run check:boundaries  # onion boundary rules
npm run build
npm run test:smoke        # stdio smoke against a fake API
./scripts/mcp.sh           # (repo root) all of the above in one run; --quick, --no-install, --live
```

## Troubleshooting

- **"DevDigest API not reachable"**: the API is down. Run `./scripts/dev.sh` (or set `DEVDIGEST_API_URL`).
- **"rejected host" (403 forbidden_host)**: use `http://127.0.0.1:3001`, or add the hostname to `API_ALLOWED_HOSTS` in the server env.
- **429 / "rate limit"**: starting reviews is limited to 10 per minute (other calls may also be rate limited); wait the `retry-after` seconds shown.
- **"Repository ... is not added" / "PR #N not found"**: add the repo in the web app; PRs sync from GitHub, so check the number and that a GitHub token is set in Settings.
- **Review failed**: often a missing provider key in DevDigest Settings.
- **Tools missing in Claude Code**: `mcp/dist` is not built (`cd mcp && npm run build`), the project server was not approved, or Claude Code was not started in the repo root.
- **Garbage on the protocol**: something wrote to stdout. Logs must go to stderr only.
