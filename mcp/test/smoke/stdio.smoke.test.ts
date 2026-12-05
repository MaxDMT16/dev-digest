/**
 * Stdio smoke test: spawns the BUILT server (`node dist/index.js`) through the SDK stdio
 * client against a loopback fake of the DevDigest API. Run via `npm run test:smoke`
 * (which builds first); excluded from `npm test`.
 */
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHttpFake, type HttpFake } from '../helpers/http-fake-server.js';

const DIST_ENTRY = fileURLToPath(new URL('../../dist/index.js', import.meta.url));
const PKG_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TOOL_ORDER = ['list_agents', 'run_agent_on_pr', 'get_findings', 'get_conventions', 'get_blast_radius'];
const READERS = ['list_agents', 'get_findings', 'get_conventions', 'get_blast_radius'];

const REPO = { id: 'repo-1', full_name: 'acme/payments-api' };
const PULL = { id: 'pr-1', number: 482, title: 'Add refunds' };
const AGENT = {
  id: 'agent-1',
  name: 'Security Reviewer',
  description: 'Finds security issues',
  provider: 'openai',
  model: 'gpt-4.1',
  enabled: true,
};
const FINDING = {
  id: 'f-1',
  severity: 'WARNING',
  category: 'security',
  title: 'Unvalidated input',
  file: 'src/refunds.ts',
  start_line: 10,
  end_line: 12,
  rationale: 'The amount is not validated.',
  confidence: 0.8,
  dismissed_at: null,
};
const reviewFor = (runId: string, id: string) => ({
  id,
  run_id: runId,
  agent_id: AGENT.id,
  agent_name: AGENT.name,
  kind: 'review',
  verdict: 'comment',
  summary: 'Mostly fine.',
  score: 80,
  created_at: '2026-12-01T10:00:00.000Z',
  findings: [FINDING],
});

const ALLOWED = [
  /^GET \/repos$/,
  /^GET \/repos\/[^/]+\/pulls$/,
  /^GET \/repos\/[^/]+\/conventions$/,
  /^GET \/agents$/,
  /^GET \/pulls\/[^/]+\/runs$/,
  /^GET \/pulls\/[^/]+\/runs\/active$/,
  /^GET \/pulls\/[^/]+\/reviews$/,
  /^POST \/pulls\/[^/]+\/review$/,
  /^GET \/pulls\/[^/]+\/blast-radius$/,
];

function parseText(result: { content: Array<{ type: string; text?: string }> }): unknown {
  const first = result.content[0];
  if (!first || first.type !== 'text' || first.text === undefined) throw new Error('expected text content');
  return JSON.parse(first.text);
}

describe('devdigest-mcp over stdio (built dist)', () => {
  let fake: HttpFake;
  let client: Client;
  let transport: StdioClientTransport;
  let stderrText = '';
  let pid: number | null = null;
  let runPolls = 0;

  beforeAll(async () => {
    fake = await startHttpFake();
    fake.route('GET', '/repos', { body: [REPO] });
    fake.route('GET', `/repos/${REPO.id}/pulls`, { body: [PULL] });
    fake.route('GET', '/agents', { body: [AGENT] });
    fake.route('GET', `/repos/${REPO.id}/conventions`, {
      body: {
        scan: { sample_file_count: 12, source_sha: 'abc123', model: 'gpt-4.1', created_at: '2026-12-01T09:00:00.000Z' },
        candidates: [
          {
            id: 'c-1',
            rule: 'Use named exports',
            category: 'structure',
            evidence_path: 'src/index.ts',
            evidence_start_line: 1,
            evidence_end_line: 5,
            confidence: 0.9,
            status: 'accepted',
          },
        ],
      },
    });
    fake.route('GET', `/pulls/${PULL.id}/runs/active`, { body: [] });
    fake.route('POST', `/pulls/${PULL.id}/review`, {
      body: { pr_id: PULL.id, runs: [{ run_id: 'run-new', agent_id: AGENT.id, agent_name: AGENT.name }], reviews: [] },
    });
    fake.route('GET', `/pulls/${PULL.id}/runs`, () => {
      runPolls += 1;
      const status = runPolls >= 3 ? 'done' : 'running';
      return {
        body: [{ run_id: 'run-new', agent_id: AGENT.id, agent_name: AGENT.name, status, error: null }],
      };
    });
    fake.route('GET', `/pulls/${PULL.id}/reviews`, {
      body: [reviewFor('run-old', 'rev-old'), reviewFor('run-new', 'rev-new')],
    });

    fake.route('GET', `/pulls/${PULL.id}/blast-radius`, {
      body: {
        changed_symbols: [{ name: 'listUsers', file: 'src/users.ts', kind: 'function' }],
        downstream: [
          {
            symbol: 'listUsers',
            callers: [{ name: 'handler', file: 'src/server.ts', line: 14 }],
            endpoints_affected: ['GET /api/users'],
            crons_affected: [],
            callers_total: 1,
          },
        ],
        summary: '1 changed symbol, 1 caller, 1 endpoint',
        degraded: false,
        ref_sha: 'abc1234',
      },
    });

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [DIST_ENTRY],
      cwd: PKG_ROOT,
      env: {
        PATH: process.env['PATH'] ?? '',
        DEVDIGEST_API_URL: fake.url,
        DEVDIGEST_MCP_POLL_MS: '250',
        DEVDIGEST_MCP_LOG_LEVEL: 'info',
      },
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk: Buffer | string) => {
      stderrText += chunk.toString();
    });
    client = new Client({ name: 'smoke-test', version: '0.0.0' });
    await client.connect(transport);
    pid = transport.pid;
  }, 30_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    if (pid !== null) {
      try {
        process.kill(pid, 0);
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    await fake?.close();
  }, 30_000);

  it('keeps stdout JSON-RPC only and logs to stderr', async () => {
    // The client would have failed to connect/parse on stray stdout; prove the session works.
    const res = await client.listTools();
    expect(res.tools.length).toBe(5);
    await expect.poll(() => stderrText, { timeout: 5000 }).toContain('devdigest-mcp started');
  }, 30_000);

  it('lists the 5 tools in order with annotations and a stable snapshot', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_ORDER);

    for (const t of tools) {
      expect(t.description?.length ?? 0).toBeGreaterThan(0);
      expect(t.description?.length ?? 0).toBeLessThan(4000);
      if (READERS.includes(t.name)) expect(t.annotations?.readOnlyHint).toBe(true);
    }
    const run = tools.find((t) => t.name === 'run_agent_on_pr');
    expect(run?.annotations?.readOnlyHint).toBe(false);
    expect(run?.annotations?.openWorldHint).toBe(true);

    const snapshot = tools.map(({ name, description, annotations, inputSchema }) => ({
      name,
      description,
      annotations,
      inputSchema,
    }));
    await expect(JSON.stringify(snapshot, null, 2) + '\n').toMatchFileSnapshot('./tools-list.snapshot.json');
  }, 30_000);

  it('exposes server instructions about reviewing GitHub PRs', () => {
    const instructions = client.getInstructions();
    expect(instructions).toBeTruthy();
    const firstSentence = (instructions ?? '').split('. ')[0] ?? '';
    expect(firstSentence).toMatch(/review/i);
    expect(firstSentence).toMatch(/GitHub pull requests/i);
    expect(firstSentence).toMatch(/AI reviewer agents/i);
  });

  it('list_agents returns the agents', async () => {
    const res = await client.callTool({ name: 'list_agents', arguments: {} });
    expect(res.isError).toBeFalsy();
    const data = parseText(res);
    expect(res.structuredContent).toEqual(data);
    expect(res.structuredContent).toMatchObject({ agents: [{ id: AGENT.id, name: AGENT.name }] });
  }, 30_000);

  it('get_findings returns a completed review', async () => {
    const res = await client.callTool({
      name: 'get_findings',
      arguments: { repo: 'acme/payments-api', pr: 482 },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual(parseText(res));
    expect(res.structuredContent).toMatchObject({ status: 'done', repo: 'acme/payments-api', pr: 482, verdict: 'comment' });
  }, 30_000);

  it('get_conventions returns accepted conventions', async () => {
    const res = await client.callTool({ name: 'get_conventions', arguments: { repo: 'acme/payments-api' } });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual(parseText(res));
    expect(res.structuredContent).toMatchObject({ repo: 'acme/payments-api', conventions: [{ rule: 'Use named exports' }] });
  }, 30_000);

  it('run_agent_on_pr waits for the run and reports progress', async () => {
    runPolls = 0;
    const progress: number[] = [];
    const res = await client.callTool(
      {
        name: 'run_agent_on_pr',
        arguments: { repo: 'acme/payments-api', pr: 482, agent: 'Security Reviewer', wait_seconds: 30 },
      },
      { onprogress: (p) => progress.push(p.progress) },
    );
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual(parseText(res));
    expect(res.structuredContent).toMatchObject({ status: 'done', run_id: 'run-new', reused_run: false, verdict: 'comment' });
    expect(progress.length).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it('get_blast_radius returns the impact map', async () => {
    const res = await client.callTool({ name: 'get_blast_radius', arguments: { repo: 'acme/payments-api', pr: 482 } });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual(parseText(res));
    expect(res.structuredContent).toMatchObject({
      repo: 'acme/payments-api',
      pr: 482,
      ref_sha: 'abc1234',
      degraded: false,
      truncated: false,
      downstream: [{ symbol: 'listUsers', callers_total: 1, endpoints_affected: ['GET /api/users'] }],
    });
  }, 30_000);

  it('maps an unknown repo to an isError result with a next step', async () => {
    const res = await client.callTool({ name: 'get_findings', arguments: { repo: 'nope/missing', pr: 1 } });
    expect(res.isError).toBe(true);
    const text = JSON.stringify(res.content);
    expect(text).toContain('not added to DevDigest');
    expect(text).toContain('Add it in the DevDigest web app');
  }, 30_000);

  it('never sent Origin and only hit whitelisted method+path pairs', () => {
    expect(fake.requests.length).toBeGreaterThan(0);
    for (const r of fake.requests) {
      expect(r.headers['origin']).toBeUndefined();
      expect(ALLOWED.some((re) => re.test(`${r.method} ${r.path}`))).toBe(true);
    }
  });

  it('closing the client ends the child process', async () => {
    expect(pid).not.toBeNull();
    await client.close();
    await expect
      .poll(
        () => {
          try {
            process.kill(pid as number, 0);
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 10_000 },
      )
      .toBe(false);
  }, 30_000);
});
