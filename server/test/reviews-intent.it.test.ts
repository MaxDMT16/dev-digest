import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type { Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  limit: 100,
   redisUrl: x,`;

const REVIEW: Review = { verdict: 'approve', summary: 'Looks fine.', score: 90, findings: [] };

const INTENT_SENTENCE = 'Add rate limiting to public API endpoints to prevent abuse.';

let seq = 0;
async function setupPr(db: PgFixture['handle']['db'], workspaceId: string, withIntent: boolean) {
  const name = `intent-api-${seq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 900 + seq,
      title: 'Add rate limiting',
      author: 'dev',
      branch: 'feat/rl',
      base: 'main',
      headSha: 'abc12345',
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
      body: 'Add rate limiting.',
    })
    .returning();
  await db.insert(t.prFiles).values({
    prId: pr!.id,
    path: 'src/config.ts',
    additions: 1,
    deletions: 0,
    patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  limit: 100,\n   redisUrl: x,',
  });
  if (withIntent) {
    await db.insert(t.prIntent).values({
      prId: pr!.id,
      intent: INTENT_SENTENCE,
      inScope: ['Add limiter middleware'],
      outOfScope: ['Authentication changes'],
      riskAreas: ['New Redis round-trip'],
      confidence: 'high',
      sources: [{ kind: 'title', ref: 'title', status: 'used' }],
    });
  }
  return pr!;
}

d('review run consumes stored PR intent (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function runOnce(withIntent: boolean, prep?: (app: Awaited<ReturnType<typeof buildApp>>) => void) {
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
    prep?.(app);
    const pr = await setupPr(pg.handle.db, workspaceId, withIntent);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: `A${seq}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'sys' },
      })
    ).json();
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    expect(res.statusCode).toBe(200);
    const runId = res.json().runs[0].run_id as string;
    const runs = await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const trace = (await app.inject({ method: 'GET', url: `/runs/${runId}/trace` })).json();
    return { llm, trace, runs };
  }

  it('attaches the stored intent to the prompt and trace', async () => {
    const { trace, runs } = await runOnce(true);
    expect(runs[0]!.status).toBe('done');
    expect(trace.prompt_assembly.intent).not.toBeNull();
    expect(trace.prompt_assembly.user).toContain('## PR intent');
    expect(trace.prompt_assembly.user).toContain(INTENT_SENTENCE);
    const msgs = trace.log.map((e: { msg: string }) => e.msg);
    expect(msgs).toContain('PR intent attached (confidence: high)');
  });

  it('omits the section and makes no extra LLM call when no intent is stored', async () => {
    const { llm, trace, runs } = await runOnce(false);
    expect(runs[0]!.status).toBe('done');
    expect(trace.prompt_assembly.intent ?? null).toBeNull();
    expect(trace.prompt_assembly.user).not.toContain('## PR intent');
    expect(trace.log.map((e: { msg: string }) => e.msg)).toContain('No stored PR intent — reviewing without it');
    // Baseline: exactly one structured call for the single agent (single-pass).
    expect(llm.calls.filter((c) => c.method !== 'listModels')).toHaveLength(1);
  });

  it('completes without intent when reading it fails', async () => {
    const { trace, runs } = await runOnce(true, (app) => {
      vi.spyOn(app.container.intentRepo, 'get').mockRejectedValue(new Error('db down'));
    });
    expect(runs[0]!.status).toBe('done');
    expect(trace.prompt_assembly.intent ?? null).toBeNull();
    expect(trace.prompt_assembly.user).not.toContain('## PR intent');
  });
});
