import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { BlastRadius } from '@devdigest/shared';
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
  console.warn('[blast] Docker not available — skipping integration tests.');
}

d('blast-radius route (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let nextNumber = 8000;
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

  function makeApp() {
    const llm = new MockLLMProvider('openai');
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        llm: { openai: llm, openrouter: llm },
        github: new MockGitHubClient(),
        git: new MockGitClient(),
      },
    });
  }

  async function insertRepo(ws = workspaceId) {
    const n = nextRepo++;
    const [r] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: `blast-${n}`, fullName: `acme/blast-${n}` })
      .returning();
    return r!.id;
  }

  async function insertPull(repoId: string, ws = workspaceId) {
    const [row] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId,
        number: nextNumber++,
        title: 'Blast PR',
        author: 'x',
        branch: 'feat/x',
        base: 'main',
        headSha: 'headsha1',
        body: null,
      })
      .returning();
    return row!.id;
  }

  async function insertFile(prId: string, path: string, patch: string | null) {
    await pg.handle.db.insert(t.prFiles).values({ prId, path, additions: 1, deletions: 1, patch });
  }

  async function indexState(repoId: string, status: 'full' | 'partial') {
    await pg.handle.db.insert(t.repoIndexState).values({
      repoId,
      lastIndexedSha: 'indexed-sha-1',
      indexerVersion: 1,
      status,
    });
  }

  /** lib.ts exports `compute` (lines 1-10); two callers; one endpoint file; one cron file. */
  async function insertIndex(repoId: string) {
    const db = pg.handle.db;
    await db.insert(t.symbols).values([
      { repoId, path: 'src/lib.ts', name: 'compute', kind: 'function', line: 1, endLine: 10, exported: true },
      { repoId, path: 'src/server.ts', name: 'handler', kind: 'function', line: 1, endLine: 20, exported: true },
      { repoId, path: 'src/jobs.ts', name: 'nightly', kind: 'function', line: 1, endLine: 20, exported: true },
    ]);
    await db.insert(t.references).values([
      { repoId, fromPath: 'src/server.ts', toSymbol: 'compute', line: 5, declFile: 'src/lib.ts', contentHash: 'h1' },
      { repoId, fromPath: 'src/jobs.ts', toSymbol: 'compute', line: 7, declFile: 'src/lib.ts', contentHash: 'h2' },
    ]);
    await db.insert(t.fileRank).values({
      repoId,
      filePath: 'src/server.ts',
      pagerank: 0.5,
      hotness: 0,
      rank: 0.5,
      percentile: 90,
    });
    await db.insert(t.fileFacts).values([
      { repoId, filePath: 'src/server.ts', endpoints: ['GET /api/users'], crons: [] },
      { repoId, filePath: 'src/jobs.ts', endpoints: [], crons: ['0 3 * * *'] },
    ]);
  }

  const get = async (prId: string) => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/blast-radius` });
    await app.close();
    return res;
  };

  it('returns callers, endpoint and cron (separately) and ref_sha = last_indexed_sha', async () => {
    const repoId = await insertRepo();
    await insertIndex(repoId);
    await indexState(repoId, 'full');
    const prId = await insertPull(repoId);
    await insertFile(prId, 'src/lib.ts', '@@ -3,1 +3,1 @@\n-old\n+new\n');

    const res = await get(prId);
    expect(res.statusCode).toBe(200);
    const body = BlastRadius.parse(res.json());
    expect(body.degraded).toBeFalsy();
    expect(body.ref_sha).toBe('indexed-sha-1');
    const impact = body.downstream.find((x) => x.symbol === 'compute')!;
    expect(impact.callers.length).toBeGreaterThanOrEqual(2);
    expect(impact.endpoints_affected).toContain('GET /api/users');
    expect(impact.crons_affected).toEqual(['0 3 * * *']);
    expect(impact.endpoints_affected).not.toContain('0 3 * * *');
  });

  it('is 200 degraded/no_data without an index state row', async () => {
    const repoId = await insertRepo();
    const prId = await insertPull(repoId);
    await insertFile(prId, 'src/lib.ts', null);
    const res = await get(prId);
    expect(res.statusCode).toBe(200);
    const body = BlastRadius.parse(res.json());
    expect(body.degraded).toBe(true);
    expect(body.reason).toBe('no_data');
  });

  it('is 200 degraded/index_partial for a partial index, still with data', async () => {
    const repoId = await insertRepo();
    await insertIndex(repoId);
    await indexState(repoId, 'partial');
    const prId = await insertPull(repoId);
    await insertFile(prId, 'src/lib.ts', null);
    const res = await get(prId);
    expect(res.statusCode).toBe(200);
    const body = BlastRadius.parse(res.json());
    expect(body.degraded).toBe(true);
    expect(body.reason).toBe('index_partial');
    expect(body.downstream.length).toBeGreaterThan(0);
  });

  it('404 for an unknown PR', async () => {
    const res = await get('00000000-0000-4000-8000-000000000000');
    expect(res.statusCode).toBe(404);
  });

  it('404 for a PR in another workspace', async () => {
    const [ws] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-blast' }).returning();
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws!.id, owner: 'o', name: 'r', fullName: 'o/r-blast' })
      .returning();
    const foreign = await insertPull(repo!.id, ws!.id);
    const res = await get(foreign);
    expect(res.statusCode).toBe(404);
  });
});
