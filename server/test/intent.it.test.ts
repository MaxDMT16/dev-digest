import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[intent] Docker not available — skipping integration tests.');
}

const OUTPUT = {
  intent: 'Protect the public API from abusive unauthenticated clients.',
  in_scope: ['Rate limit public routes'],
  out_of_scope: ['Authentication changes'],
  risk_areas: ['auth surface'],
  confidence: 'high',
};

d('intent routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let seededPrId: string;
  let bareRepoId: string;
  let bareWorkspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [pr] = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(eq(t.pullRequests.number, 482));
    seededPrId = pr!.id;
    bareRepoId = pr!.repoId;
    bareWorkspaceId = pr!.workspaceId;
  }, 120_000);

  afterAll(async () => {
    await pg?.stop();
  });

  function makeApp(llm: MockLLMProvider) {
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        llm: { openrouter: llm },
        github: new MockGitHubClient(),
        git: new MockGitClient(),
      },
    });
  }
  const newLlm = () =>
    new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: OUTPUT } });
  const structuredCalls = (llm: MockLLMProvider) =>
    llm.calls.filter((c) => c.method === 'completeStructured');

  async function insertBarePull(number: number) {
    const [row] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: bareWorkspaceId,
        repoId: bareRepoId,
        number,
        title: 'Bare PR without intent',
        author: 'x',
        branch: 'feat/bare',
        base: 'main',
        headSha: 'bare-sha',
        body: null,
      })
      .returning();
    return row!.id;
  }

  it('GET returns the seeded intent record for PR #482', async () => {
    const llm = newLlm();
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'GET', url: `/pulls/${seededPrId}/intent` });
    expect(res.statusCode).toBe(200);
    const { intent } = res.json();
    expect(intent.pr_id).toBe(seededPrId);
    expect(intent.confidence).toBe('high');
    expect(intent.cost_usd).toBeNull();
    expect(intent.risk_areas.length).toBeGreaterThan(0);
    expect(structuredCalls(llm)).toHaveLength(0);
    await app.close();
  });

  it('GET returns { intent: null } for a PR without intent', async () => {
    const prId = await insertBarePull(9001);
    const app = await makeApp(newLlm());
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/intent` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ intent: null });
    await app.close();
  });

  it('POST without force reuses the stored row and makes no LLM call', async () => {
    const llm = newLlm();
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'POST', url: `/pulls/${seededPrId}/intent` });
    expect(res.statusCode).toBe(200);
    expect(res.json().pr_id).toBe(seededPrId);
    expect(structuredCalls(llm)).toHaveLength(0);
    await app.close();
  });

  it('POST derives for a PR without intent and persists it', async () => {
    const prId = await insertBarePull(9002);
    const llm = newLlm();
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/intent`, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().intent).toBe(OUTPUT.intent);
    expect(structuredCalls(llm)).toHaveLength(1);
    const get = await app.inject({ method: 'GET', url: `/pulls/${prId}/intent` });
    expect(get.json().intent.intent).toBe(OUTPUT.intent);
    await app.close();
  });

  it('POST force re-derives and persists model, tokens, cost and head sha', async () => {
    const llm = newLlm();
    const app = await makeApp(llm);
    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${seededPrId}/intent`,
      payload: { force: true },
    });
    expect(res.statusCode).toBe(200);
    const rec = res.json();
    expect(rec.intent).toBe(OUTPUT.intent);
    expect(rec.model).toBe('deepseek/deepseek-v4-flash');
    expect(rec.tokens_in).toBe(100);
    expect(rec.tokens_out).toBe(50);
    expect(rec.cost_usd).toBe(0.001);
    expect(rec.head_sha).toBeTruthy();
    expect(structuredCalls(llm)).toHaveLength(1);

    const get = await app.inject({ method: 'GET', url: `/pulls/${seededPrId}/intent` });
    expect(get.json().intent).toMatchObject({ model: 'deepseek/deepseek-v4-flash', tokens_in: 100 });
    await app.close();
  });

  it('a 400-char doc path in the body does not break derivation or the response', async () => {
    const prId = await insertBarePull(9003);
    const longPath = `${'d/'.repeat(200)}x.md`;
    await pg.handle.db
      .update(t.pullRequests)
      .set({ body: `Spec: [plan](${longPath})` })
      .where(eq(t.pullRequests.id, prId));
    const app = await makeApp(newLlm());
    const post = await app.inject({ method: 'POST', url: `/pulls/${prId}/intent`, payload: { force: true } });
    expect(post.statusCode).toBe(200);
    const get = await app.inject({ method: 'GET', url: `/pulls/${prId}/intent` });
    expect(get.statusCode).toBe(200);
    expect(get.json().intent.sources.some((s: { kind: string }) => s.kind === 'doc')).toBe(false);
    await app.close();
  });

  it('returns 404 for an unknown PR on GET and POST', async () => {
    const app = await makeApp(newLlm());
    const id = randomUUID();
    expect((await app.inject({ method: 'GET', url: `/pulls/${id}/intent` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/pulls/${id}/intent` })).statusCode).toBe(404);
    await app.close();
  });
});
