import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpDevDigestApi } from '../src/adapters/http-devdigest-api.js';
import { AbortedError, ToolError } from '../src/domain/errors.js';
import { recordingLogger } from './helpers/context.js';
import { startHttpFake, type HttpFake } from './helpers/http-fake-server.js';

let fake: HttpFake;
let signal: AbortSignal;
const { log } = recordingLogger();
const makeApi = (over: { baseUrl?: string; timeoutMs?: number } = {}) =>
  new HttpDevDigestApi({ baseUrl: over.baseUrl ?? fake.url, log, ...(over.timeoutMs ? { timeoutMs: over.timeoutMs } : {}) });

async function catchError(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected rejection');
}

beforeAll(async () => {
  fake = await startHttpFake();
});
afterAll(async () => {
  await fake.close();
});
beforeEach(() => {
  fake.requests.length = 0;
  signal = new AbortController().signal;
});

describe('HttpDevDigestApi: requests', () => {
  it('sends no Origin header and a loopback Host; maps repos', async () => {
    fake.route('GET', '/repos', { body: [{ id: 'r1', full_name: 'acme/payments-api', extra: 1 }] });
    const repos = await makeApi().listRepos(signal);
    expect(repos).toEqual([{ id: 'r1', fullName: 'acme/payments-api' }]);
    const req = fake.requests[0]!;
    expect(req.headers['origin']).toBeUndefined();
    expect(req.headers['host']).toBe(`127.0.0.1:${fake.port}`);
  });

  it('POSTs JSON with content-type and agentId body', async () => {
    fake.route('POST', '/pulls/p1/review', {
      body: { pr_id: 'p1', runs: [{ run_id: 'run1', agent_id: 'a1', agent_name: 'Sec' }], reviews: [] },
    });
    const runs = await makeApi().startReview('p1', 'a1', signal);
    expect(runs).toEqual([{ runId: 'run1', agentId: 'a1', agentName: 'Sec' }]);
    const req = fake.requests[0]!;
    expect(req.method).toBe('POST');
    expect(req.headers['content-type']).toContain('application/json');
    expect(req.headers['origin']).toBeUndefined();
    expect(req.body).toEqual({ agentId: 'a1' });
  });

  it('maps pulls, agents, runs, active runs, reviews and conventions', async () => {
    fake.route('GET', '/repos/r1/pulls', { body: [{ id: 'p1', number: 482, title: 'T' }, { id: null, number: 1, title: 'x' }] });
    fake.route('GET', '/agents', {
      body: [{ id: 'a1', name: 'Sec', description: 'd', provider: 'openai', model: 'm', enabled: false, skill_count: 2 }],
    });
    fake.route('GET', '/pulls/p1/runs', {
      body: [{ run_id: 'run1', agent_id: 'a1', agent_name: 'Sec', status: 'failed', error: 'boom' }],
    });
    fake.route('GET', '/pulls/p1/runs/active', { body: [{ run_id: 'run2', agent_id: null, agent_name: null, ran_at: null }] });
    fake.route('GET', '/pulls/p1/reviews', {
      body: [
        { id: 'rv0', run_id: null, agent_id: null, kind: 'summary', verdict: null, summary: null, score: null, created_at: 't', findings: [] },
        {
          id: 'rv1', run_id: 'run1', agent_id: 'a1', agent_name: 'Sec', kind: 'review', verdict: 'approve', summary: 's', score: 90, created_at: 't',
          findings: [
            { id: 'f1', severity: 'WARNING', category: 'bug', title: 't', file: 'a.ts', start_line: 3, end_line: 4, rationale: 'r', confidence: 0.5, dismissed_at: '2026-01-01' },
          ],
        },
      ],
    });
    fake.route('GET', '/repos/r1/conventions', {
      body: {
        scan: { id: 's', sample_file_count: 3, source_sha: null, model: 'm', created_at: 'c' },
        candidates: [
          { id: 'c1', rule: 'R', category: 'naming', evidence_path: 'a.ts', evidence_start_line: 1, evidence_end_line: 2, evidence_snippet: '', confidence: 0.7, status: 'accepted' },
        ],
      },
    });
    const api = makeApi();
    expect(await api.listPulls('r1', signal)).toEqual([{ id: 'p1', number: 482, title: 'T' }]);
    expect(await api.listAgents(signal)).toEqual([
      { id: 'a1', name: 'Sec', description: 'd', provider: 'openai', model: 'm', enabled: false },
    ]);
    expect(await api.listRuns('p1', signal)).toEqual([
      { runId: 'run1', agentId: 'a1', agentName: 'Sec', status: 'failed', error: 'boom' },
    ]);
    expect(await api.listActiveRuns('p1', signal)).toEqual([{ runId: 'run2', agentId: null, agentName: null }]);
    const reviews = await api.listReviews('p1', signal);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.findings[0]).toMatchObject({ startLine: 3, endLine: 4, dismissed: true });
    const conv = await api.getConventions('r1', signal);
    expect(conv.scan).toEqual({ createdAt: 'c', model: 'm', sourceSha: null, sampleFileCount: 3 });
    expect(conv.candidates[0]).toMatchObject({ evidencePath: 'a.ts', evidenceStartLine: 1, status: 'accepted' });
  });
});

describe('HttpDevDigestApi: errors', () => {
  it('maps connection refused to api_unreachable', async () => {
    // Port 1 on loopback: nothing listens.
    const err = await catchError(makeApi({ baseUrl: 'http://127.0.0.1:1' }).listRepos(signal));
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe('api_unreachable');
    expect((err as ToolError).message).toContain('http://127.0.0.1:1');
  });

  it('maps a slow response to api_timeout', async () => {
    fake.route('GET', '/repos', { delayMs: 400, body: [] });
    const err = await catchError(makeApi({ timeoutMs: 100 }).listRepos(signal));
    expect((err as ToolError).code).toBe('api_timeout');
    expect((err as ToolError).message).toContain('GET /repos');
  });

  it('maps a caller abort to AbortedError', async () => {
    fake.route('GET', '/repos', { delayMs: 400, body: [] });
    const ctl = new AbortController();
    const p = makeApi().listRepos(ctl.signal);
    setTimeout(() => ctl.abort(), 50);
    expect(await catchError(p)).toBeInstanceOf(AbortedError);
  });

  it('maps 429 with retry-after to rate_limited', async () => {
    fake.route('POST', '/pulls/p1/review', {
      status: 429,
      headers: { 'retry-after': '17' },
      body: { error: { code: 'internal_error', message: 'Rate limit exceeded, retry in 17 seconds' } },
    });
    const err = (await catchError(makeApi().startReview('p1', 'a1', signal))) as ToolError;
    expect(err.code).toBe('rate_limited');
    expect(err.meta['retryAfterSec']).toBe(17);
    expect(err.message).toContain('Retry in 17s');
  });

  it('falls back to 60s when 429 has no retry-after', async () => {
    fake.route('GET', '/repos', { status: 429, body: 'slow down' });
    const err = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(err.meta['retryAfterSec']).toBe(60);
  });

  it('429 on a non-review call does not mention review starts', async () => {
    fake.route('GET', '/pulls/p1/blast-radius', { status: 429, headers: { 'retry-after': '5' }, body: 'slow' });
    const err = (await catchError(makeApi().getBlastRadius('p1', signal))) as ToolError;
    expect(err.code).toBe('rate_limited');
    expect(err.message).not.toContain('review starts');
    expect(err.message).toContain('Retry in 5s');
  });

  it('maps 404 on blast-radius to pr_not_found (not api_validation)', async () => {
    fake.route('GET', '/pulls/p1/blast-radius', {
      status: 404,
      body: { error: { code: 'not_found', message: 'PR not found' } },
    });
    const err = (await catchError(makeApi().getBlastRadius('p1', signal))) as ToolError;
    expect(err.code).toBe('pr_not_found');
    expect(err.message).toContain('GitHub token');
  });

  it('maps a blast-radius body: defaults for optional fields, callers_total fallback', async () => {
    fake.route('GET', '/pulls/p1/blast-radius', {
      body: {
        changed_symbols: [{ name: 'f', file: 'a.ts', kind: 'function', extra: 1 }],
        downstream: [
          {
            symbol: 'f',
            callers: [{ name: 'g', file: 'b.ts', line: 3 }],
            endpoints_affected: ['GET /x'],
            crons_affected: [],
          },
        ],
        summary: 's',
        degraded: true,
        reason: 'index_partial',
        ref_sha: 'abc',
      },
    });
    const res = await makeApi().getBlastRadius('p1', signal);
    expect(res).toEqual({
      changedSymbols: [{ name: 'f', file: 'a.ts', kind: 'function' }],
      downstream: [
        {
          symbol: 'f',
          file: null,
          kind: null,
          callersTotal: 1,
          callers: [{ name: 'g', file: 'b.ts', line: 3 }],
          endpointsAffected: ['GET /x'],
          cronsAffected: [],
        },
      ],
      summary: 's',
      degraded: true,
      reason: 'index_partial',
      refSha: 'abc',
    });
  });

  it('parses the error envelope: 403 forbidden_host', async () => {
    fake.route('GET', '/repos', { status: 403, body: { error: { code: 'forbidden_host', message: 'Host not allowed' } } });
    const err = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(err.code).toBe('forbidden_host');
    expect(err.message).toContain(`127.0.0.1:${fake.port}`);
  });

  it('maps 422 to api_validation with the envelope code and message', async () => {
    fake.route('GET', '/repos', { status: 422, body: { error: { code: 'validation_error', message: 'bad id' } } });
    const err = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(err.code).toBe('api_validation');
    expect(err.message).toContain('validation_error');
    expect(err.message).toContain('bad id');
  });

  it('maps 5xx to api_server_error (also for non-envelope bodies)', async () => {
    fake.route('GET', '/repos', { status: 500, body: { error: { code: 'internal_error', message: 'kaboom' } } });
    const e1 = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(e1.code).toBe('api_server_error');
    expect(e1.message).toContain('500');
    fake.route('GET', '/repos', { status: 502, body: '<html>bad gateway</html>' });
    const e2 = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(e2.code).toBe('api_server_error');
    expect(e2.message).toContain('bad gateway');
  });

  it('maps a malformed JSON body to contract_mismatch', async () => {
    fake.route('GET', '/repos', { body: '{not json' });
    const err = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(err.code).toBe('contract_mismatch');
    expect(err.message).toContain('/repos');
  });

  it('maps a wrong shape to contract_mismatch', async () => {
    fake.route('GET', '/repos', { body: [{ id: 1 }] });
    const err = (await catchError(makeApi().listRepos(signal))) as ToolError;
    expect(err.code).toBe('contract_mismatch');
  });
});

describe('HttpDevDigestApi: whitelist', () => {
  it('only ever issues the 9 allowed method+path pairs', async () => {
    fake.route('GET', '/repos', { body: [] });
    fake.route('GET', '/repos/r%2F1/pulls', { body: [] });
    fake.route('GET', '/agents', { body: [] });
    fake.route('POST', '/pulls/p1/review', { body: { runs: [] } });
    fake.route('GET', '/pulls/p1/runs', { body: [] });
    fake.route('GET', '/pulls/p1/runs/active', { body: [] });
    fake.route('GET', '/pulls/p1/reviews', { body: [] });
    fake.route('GET', '/repos/r%2F1/conventions', { body: { scan: null, candidates: [] } });
    fake.route('GET', '/pulls/p1/blast-radius', {
      body: { changed_symbols: [], downstream: [], summary: 'none' },
    });

    const api = makeApi();
    await api.listRepos(signal);
    await api.listPulls('r/1', signal);
    await api.listAgents(signal);
    await api.startReview('p1', 'a1', signal);
    await api.listRuns('p1', signal);
    await api.listActiveRuns('p1', signal);
    await api.listReviews('p1', signal);
    await api.getConventions('r/1', signal);
    await api.getBlastRadius('p1', signal);

    const seen = fake.requests.map((r) => `${r.method} ${r.path}`);
    expect(seen).toEqual([
      'GET /repos',
      'GET /repos/r%2F1/pulls',
      'GET /agents',
      'POST /pulls/p1/review',
      'GET /pulls/p1/runs',
      'GET /pulls/p1/runs/active',
      'GET /pulls/p1/reviews',
      'GET /repos/r%2F1/conventions',
      'GET /pulls/p1/blast-radius',
    ]);
    const allowed = [
      /^GET \/repos$/,
      /^GET \/repos\/[^/]+\/pulls$/,
      /^GET \/agents$/,
      /^POST \/pulls\/[^/]+\/review$/,
      /^GET \/pulls\/[^/]+\/runs$/,
      /^GET \/pulls\/[^/]+\/runs\/active$/,
      /^GET \/pulls\/[^/]+\/reviews$/,
      /^GET \/repos\/[^/]+\/conventions$/,
      /^GET \/pulls\/[^/]+\/blast-radius$/,
    ];
    for (const s of seen) expect(allowed.some((re) => re.test(s))).toBe(true);
    for (const r of fake.requests) expect(r.headers['origin']).toBeUndefined();
  });

  it('exposes exactly the 9 port methods (no generic request)', () => {
    const proto = Object.getOwnPropertyNames(HttpDevDigestApi.prototype).filter(
      (n) => n !== 'constructor' && !n.startsWith('map') && n !== 'request',
    );
    expect(proto.sort()).toEqual(
      ['getBlastRadius', 'getConventions', 'listActiveRuns', 'listAgents', 'listPulls', 'listRepos', 'listReviews', 'listRuns', 'startReview'].sort(),
    );
  });
});
