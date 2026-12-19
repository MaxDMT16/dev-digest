// Covers (AC-77):
// - seeding twice leaves multi_agent_runs / agent_runs / reviews / findings / run_traces counts unchanged
// - GET /multi-agent-runs/:id for the seeded PR #482 run returns 2 agents (Performance, Security)
// - the src/api/users.ts:45 group is an agreement (not a conflict); the src/config.ts:12 group is a
//   conflict where Performance Reviewer's cell is `did_not_flag`
// - totals: duration from the multi-run start to the last agent end, and summed cost
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { MultiAgentRunDetail } from '@devdigest/shared';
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
  console.warn('[seed-multi-agent] Docker not available — skipping integration tests.');
}

d('seed: multi-agent demo run (Testcontainers pg)', () => {
  let pg: PgFixture;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  }, 120_000);
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;
  const count = async (table: any) => {
    const [r] = await db().select({ n: sql<number>`count(*)::int` }).from(table);
    return r!.n;
  };
  const counts = async () => ({
    multi: await count(t.multiAgentRuns),
    runs: await count(t.agentRuns),
    reviews: await count(t.reviews),
    findings: await count(t.findings),
    traces: await count(t.runTraces),
  });

  it('is idempotent: a second seed adds no rows', async () => {
    const before = await counts();
    // expected: exactly one multi-agent run is seeded.
    expect(before.multi).toBe(1);
    await seed(db());
    // expected: identical counts after re-seeding.
    expect(await counts()).toEqual(before);
  });

  it('serves the seeded run with an agreement, a conflict and the expected totals', async () => {
    const [multi] = await db().select().from(t.multiAgentRuns);
    const app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: db(),
      overrides: {
        llm: { openai: new MockLLMProvider('openai'), openrouter: new MockLLMProvider('openai') },
        github: new MockGitHubClient(),
        git: new MockGitClient(),
      },
    });
    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${multi!.id}` });
    await app.close();
    // expected: the detail route answers 200 with a contract-valid body.
    expect(res.statusCode).toBe(200);
    const detail = MultiAgentRunDetail.parse(res.json());

    // expected: two agents, finished.
    expect(detail.agents.map((a) => a.agent_name)).toEqual(['Performance Reviewer', 'Security Reviewer']);
    expect(detail.status).toBe('finished');
    const perf = detail.agents.find((a) => a.agent_name === 'Performance Reviewer')!;
    const sec = detail.agents.find((a) => a.agent_name === 'Security Reviewer')!;

    // expected: users.ts:45 is flagged by both agents, so not a conflict.
    const users = detail.groups.find((g) => g.file === 'src/api/users.ts' && g.start_line === 45);
    expect(users).toBeDefined();
    expect(users!.conflict).toBe(false);
    expect(users!.cells.map((c) => c.state)).toEqual(['flagged', 'flagged']);

    // expected: config.ts:12 is a conflict; Performance did not flag it, Security did.
    const config = detail.groups.find((g) => g.file === 'src/config.ts' && g.start_line === 12);
    expect(config).toBeDefined();
    expect(config!.conflict).toBe(true);
    expect(config!.cells.find((c) => c.run_id === perf.run_id)!.state).toBe('did_not_flag');
    expect(config!.cells.find((c) => c.run_id === sec.run_id)!.state).toBe('flagged');

    // expected: totals are 9200 ms (wall clock) and 0.025 USD (sum), nothing in progress.
    expect(detail.totals.duration_ms).toBe(9200);
    expect(detail.totals.cost_usd).toBeCloseTo(0.025, 6);
    expect(detail.totals.duration_in_progress).toBe(false);
    expect(detail.totals.cost_partial).toBe(false);
  });
});
