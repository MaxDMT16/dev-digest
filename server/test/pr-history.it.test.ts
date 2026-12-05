import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { PrHistory } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockGitHubClient, MockLLMProvider, MockSecretsProvider } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[pr-history] Docker not available — skipping integration tests.');
}

d('pr-history route (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let nextNumber = 9000;
  let nextRepo = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [pr] = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(eq(t.pullRequests.number, 482));
    workspaceId = pr!.workspaceId;
  }, 120_000);

  afterAll(async () => {
    await pg?.stop();
  });

  function makeApp(github?: MockGitHubClient) {
    const llm = new MockLLMProvider('openai');
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        llm: { openai: llm, openrouter: llm },
        git: new MockGitClient(),
        // No `github` override and an empty secrets store => no token (ConfigError).
        ...(github ? { github } : { secrets: new MockSecretsProvider({}) }),
      },
    });
  }

  async function insertPull(ws = workspaceId, repoWs = ws) {
    const n = nextRepo++;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: repoWs, owner: 'acme', name: `hist-${n}`, fullName: `acme/hist-${n}` })
      .returning();
    const [row] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId: repo!.id,
        number: nextNumber++,
        title: 'History PR',
        author: 'x',
        branch: 'feat/x',
        base: 'main',
        headSha: 'headsha1',
        body: null,
      })
      .returning();
    return { id: row!.id, number: row!.number };
  }

  async function insertFile(prId: string, path: string) {
    await pg.handle.db.insert(t.prFiles).values({ prId, path, additions: 1, deletions: 1, patch: null });
  }

  const get = async (prId: string, github?: MockGitHubClient) => {
    const app = await makeApp(github);
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/history` });
    await app.close();
    return res;
  };

  it('with GitHub: non-empty PrHistory, current PR excluded', async () => {
    const pull = await insertPull();
    await insertFile(pull.id, 'src/lib.ts');
    const gh = new MockGitHubClient({
      pathPulls: [
        { number: 11, title: 'Older', author: 'a', mergedAt: '2026-02-01T00:00:00Z' },
        { number: pull.number, title: 'self', author: 'a', mergedAt: '2026-03-01T00:00:00Z' },
      ],
    });
    const res = await get(pull.id, gh);
    expect(res.statusCode).toBe(200);
    const body = PrHistory.parse(res.json());
    expect(body.degraded).toBeFalsy();
    expect(body.history.map((h) => h.pr_number)).toEqual([11]);
    expect(body.history[0]!.files_overlap).toEqual(['src/lib.ts']);
  });

  it('without a token: 200 degraded no_token, not 500', async () => {
    const pull = await insertPull();
    await insertFile(pull.id, 'src/lib.ts');
    const res = await get(pull.id);
    expect(res.statusCode).toBe(200);
    const body = PrHistory.parse(res.json());
    expect(body).toMatchObject({ history: [], degraded: true, reason: 'no_token' });
  });

  it('PR without files: degraded no_files', async () => {
    const pull = await insertPull();
    const res = await get(pull.id, new MockGitHubClient());
    expect(res.statusCode).toBe(200);
    expect(PrHistory.parse(res.json()).reason).toBe('no_files');
  });

  it('404 for an unknown PR', async () => {
    const res = await get('00000000-0000-4000-8000-000000000000');
    expect(res.statusCode).toBe(404);
  });

  it('404 for a PR in another workspace', async () => {
    const [ws] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-hist' }).returning();
    const foreign = await insertPull(ws!.id);
    const res = await get(foreign.id);
    expect(res.statusCode).toBe(404);
  });
});
