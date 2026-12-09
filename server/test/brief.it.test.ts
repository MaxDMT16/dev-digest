import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { PrBriefResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import {
  MockGitClient,
  MockGitHubClient,
  MockLLMProvider,
  MockSecretsProvider,
} from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[brief] Docker not available — skipping integration tests.');
}

const PATCH = '@@ -10,2 +10,4 @@ ctx\n ctx\n+const a = 1;\n+const b = 2;\n ctx';

const OUTPUT = {
  summary: 'Adds a limiter to the config.',
  risks: [
    {
      kind: 'security',
      title: 'Config value',
      explanation: 'A new value is read at boot.',
      severity: 'high',
      file_refs: ['src/limiter.ts:11', 'src/invented.ts:3'],
    },
  ],
  review_focus: [
    { file: 'src/limiter.ts', line: 11, reason: 'new key' },
    { file: 'src/invented.ts', line: 3, reason: 'ghost' },
  ],
};

d('brief routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let repoId: string;
  let nextNumber = 7000;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [pr] = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(eq(t.pullRequests.number, 482));
    workspaceId = pr!.workspaceId;
    repoId = pr!.repoId;
  }, 120_000);

  afterAll(async () => {
    await pg?.stop();
  });

  const newLlm = (structured: unknown = OUTPUT) =>
    new MockLLMProvider('openai', { structuredBySchema: { PrBrief: structured } });
  const calls = (llm: MockLLMProvider) => llm.calls.filter((c) => c.method === 'completeStructured');

  function makeApp(llm?: MockLLMProvider) {
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        ...(llm ? { llm: { openai: llm } } : { secrets: new MockSecretsProvider({}) }),
        github: new MockGitHubClient(),
        git: new MockGitClient(),
      },
    });
  }

  /** Own PR (own number, own file rows) per test: server/INSIGHTS.md:49. */
  async function insertPull(opts: { ws?: string; repo?: string } = {}) {
    const [row] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: opts.ws ?? workspaceId,
        repoId: opts.repo ?? repoId,
        number: nextNumber++,
        title: 'Brief PR',
        author: 'x',
        branch: 'feat/brief',
        base: 'main',
        headSha: 'brief-sha-1',
        body: 'Adds a limiter.',
      })
      .returning();
    await pg.handle.db.insert(t.prFiles).values({
      prId: row!.id,
      path: 'src/limiter.ts',
      additions: 2,
      deletions: 0,
      patch: PATCH,
    });
    return row!.id;
  }

  const storedRows = (prId: string) =>
    pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));

  it('GET without a stored brief returns { brief: null, stale: false } and makes no LLM call', async () => {
    const prId = await insertPull();
    const llm = newLlm();
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ brief: null, stale: false });
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('POST generates, stores head sha/model/tokens/cost/generated_at; GET returns it; head change -> stale', async () => {
    const prId = await insertPull();
    const llm = newLlm();
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBe(200);
    const body = PrBriefResponse.parse(res.json());
    expect(body.stale).toBe(false);
    expect(body.brief).toMatchObject({
      head_sha: 'brief-sha-1',
      tokens_in: 100,
      tokens_out: 50,
      cost_usd: 0.001,
    });
    expect(body.brief!.model).toBeTruthy();
    expect(Number.isNaN(Date.parse(body.brief!.generated_at))).toBe(false);
    expect(calls(llm)).toHaveLength(1);

    // grounding end-to-end: the invented path is not stored (AC-21)
    expect(body.brief!.review_focus).toEqual([{ file: 'src/limiter.ts', line: 11, reason: 'new key' }]);
    expect(body.brief!.risks[0]!.file_refs).toEqual(['src/limiter.ts:11']);
    expect(JSON.stringify((await storedRows(prId))[0]!.json)).not.toContain('invented');

    const get = await app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });
    expect(PrBriefResponse.parse(get.json())).toEqual(body);
    expect(calls(llm)).toHaveLength(1); // GET made no call

    await pg.handle.db
      .update(t.pullRequests)
      .set({ headSha: 'brief-sha-2' })
      .where(eq(t.pullRequests.id, prId));
    const stale = await app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });
    expect(stale.json().stale).toBe(true);
    expect(stale.json().brief.head_sha).toBe('brief-sha-1');
    await app.close();
  });

  it('POST with invalid model output: error status, no row; a previous row stays unchanged', async () => {
    const prId = await insertPull();
    const ok = await makeApp(newLlm());
    await ok.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    const before = (await storedRows(prId))[0]!.json;
    await ok.close();

    const bad = await makeApp(newLlm({ ...OUTPUT, summary: '   ' }));
    const res = await bad.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect((await storedRows(prId))[0]!.json).toEqual(before);
    await bad.close();

    const freshId = await insertPull();
    const bad2 = await makeApp(newLlm({ ...OUTPUT, summary: '   ' }));
    const res2 = await bad2.inject({ method: 'POST', url: `/pulls/${freshId}/brief` });
    expect(res2.statusCode).toBeGreaterThanOrEqual(400);
    expect(await storedRows(freshId)).toHaveLength(0);
    await bad2.close();
  });

  it('unknown id and a foreign-workspace PR give 404 on GET and POST, with zero LLM calls', async () => {
    const [foreignWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const [foreignRepo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: foreignWs!.id, owner: 'acme', name: 'foreign-brief', fullName: 'acme/foreign-brief' })
      .returning();
    const foreignPr = await insertPull({ ws: foreignWs!.id, repo: foreignRepo!.id });
    const llm = newLlm();
    const app = await makeApp(llm);
    for (const id of ['00000000-0000-4000-8000-000000000000', foreignPr]) {
      for (const method of ['GET', 'POST'] as const) {
        const res = await app.inject({ method, url: `/pulls/${id}/brief` });
        expect(res.statusCode).toBe(404);
      }
    }
    expect(llm.calls).toHaveLength(0);
    expect(await storedRows(foreignPr)).toHaveLength(0);
    await app.close();
  });

  it('missing model key: config_error naming Risk Brief, no row written', async () => {
    const prId = await insertPull();
    const app = await makeApp(); // empty secrets, no llm override
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.json())).toContain('config_error');
    expect(JSON.stringify(res.json())).toContain('Risk Brief');
    expect(await storedRows(prId)).toHaveLength(0);
    await app.close();
  });

  it('a second POST replaces the stored brief (upsert on pr_id)', async () => {
    const prId = await insertPull();
    const app = await makeApp(newLlm());
    await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(await storedRows(prId)).toHaveLength(1);
    await app.close();
  });
});
