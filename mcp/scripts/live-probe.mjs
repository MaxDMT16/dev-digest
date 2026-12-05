#!/usr/bin/env node
// Read-only live probe of the BUILT MCP server (dist/index.js) over stdio against a
// real DevDigest API. Used only by `./scripts/mcp.sh --live`.
//
// Calls list_agents and get_conventions (both free). NEVER calls run_agent_on_pr (it
// spends money). Skips with a warning (exit 0) when the API is unreachable; exits 1
// on any isError result or protocol failure.
//
// Conventions: no Origin header is ever sent; nothing but tool summaries is printed
// (no env values, headers or secrets). Server stderr is captured and shown only on failure.

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';

const API_URL = process.env.DEVDIGEST_API_URL || 'http://127.0.0.1:3001';
const REPO = process.argv[2] || 'acme/payments-api';
const DIST_ENTRY = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const PKG_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Resolves true if the API answers GET /health with any HTTP response within 3 s. */
function apiReachable() {
  return new Promise((resolve) => {
    let req;
    try {
      req = request(new URL('/health', API_URL), { method: 'GET', timeout: 3000 }, (res) => {
        res.resume();
        resolve(true);
      });
    } catch {
      resolve(false);
      return;
    }
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end();
  });
}

function summarize(result) {
  const first = result.content?.[0];
  const text = first && first.type === 'text' ? first.text : '';
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

if (!(await apiReachable())) {
  console.warn(`! live probe skipped: DevDigest API not reachable at ${API_URL} (start it with ./scripts/dev.sh)`);
  process.exit(0);
}

let stderrText = '';
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [DIST_ENTRY],
  cwd: PKG_ROOT,
  // env replaces the inherited env: pass PATH and the API URL only.
  env: { PATH: process.env.PATH ?? '', DEVDIGEST_API_URL: API_URL, DEVDIGEST_MCP_LOG_LEVEL: 'info' },
  stderr: 'pipe',
});
transport.stderr?.on('data', (chunk) => {
  stderrText += chunk.toString();
});
const client = new Client({ name: 'live-probe', version: '0.0.0' });

let failed = false;
try {
  await client.connect(transport);
  const calls = [
    ['list_agents', {}],
    ['get_conventions', { repo: REPO }],
  ];
  for (const [name, args] of calls) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) {
      failed = true;
      console.error(`FAIL ${name}: ${summarize(result)}`);
    } else {
      console.log(`ok   ${name}: ${summarize(result).replace(/\s+/g, ' ')}`);
    }
  }
} catch (err) {
  failed = true;
  console.error(`FAIL live probe: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await client.close().catch(() => undefined);
  if (transport.pid) {
    try {
      process.kill(transport.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}
if (failed && stderrText) console.error(`--- server stderr ---\n${stderrText.trim()}`);
process.exit(failed ? 1 : 0);
