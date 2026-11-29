import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { SmartDiffResponse } from '@devdigest/shared';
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
  console.warn('[smart-diff] Docker not available — skipping integration tests.');
}

d('smart-diff route (Testcontainers pg)', () => {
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

  function makeApp(llm: MockLLMProvider) {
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

  async function insertPull(ws = workspaceId, repo = repoId) {
    const [row] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId: repo,
        number: nextNumber++,
        title: 'Smart diff PR',
        author: 'x',
        branch: 'feat/x',
        base: 'main',
        headSha: 'sha',
        body: null,
      })
      .returning();
    return row!.id;
  }

  async function insertFiles(prId: string, paths: string[]) {
    await pg.handle.db
      .insert(t.prFiles)
      .values(paths.map((path) => ({ prId, path, additions: 2, deletions: 1 })));
  }

  async function insertReview(prId: string, agentId: string | null, createdAt: Date) {
    const [rv] = await pg.handle.db
      .insert(t.reviews)
      .values({ workspaceId, prId, agentId, kind: 'review', createdAt })
      .returning();
    return rv!.id;
  }

  async function insertFinding(reviewId: string, file: string, line: number, dismissed = false) {
    await pg.handle.db.insert(t.findings).values({
      reviewId,
      file,
      startLine: line,
      endLine: line,
      severity: 'WARNING',
      category: 'bug',
      title: 't',
      rationale: 'r',
      confidence: 0.9,
      dismissedAt: dismissed ? new Date() : null,
    });
  }

  const fileLines = (body: ReturnType<typeof SmartDiffResponse.parse>, path: string) =>
    body.groups.flatMap((g) => g.files).find((x) => x.path === path)?.finding_lines;

  it('returns a valid response with zero reviews, empty finding_lines, no LLM calls', async () => {
    const prId = await insertPull();
    await insertFiles(prId, ['src/a.ts', 'src/a.test.ts', 'src/index.ts', 'README.md', 'yarn.lock']);
    const llm = new MockLLMProvider('openai');
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/smart-diff` });
    expect(res.statusCode).toBe(200);
    const body = SmartDiffResponse.parse(res.json());
    expect(body.groups.map((g) => g.role)).toEqual([
      'core',
      'tests',
      'wiring',
      'docs',
      'boilerplate',
    ]);
    expect(body.groups.map((g) => g.files.length)).toEqual([1, 1, 1, 1, 1]);
    expect(body.groups.flatMap((g) => g.files).every((x) => x.finding_lines.length === 0)).toBe(
      true,
    );
    expect(body.split_suggestion).toEqual({ too_big: false, total_lines: 15, proposed_splits: [] });
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('404 for a PR in another workspace', async () => {
    const [ws] = await pg.handle.db
      .insert(t.workspaces)
      .values({ name: 'other' })
      .returning();
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws!.id, owner: 'o', name: 'r', fullName: 'o/r-sd' })
      .returning();
    const foreignPr = await insertPull(ws!.id, repo!.id);
    const app = await makeApp(new MockLLMProvider('openai'));
    const res = await app.inject({ method: 'GET', url: `/pulls/${foreignPr}/smart-diff` });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('counts only open findings from each agent latest review', async () => {
    const prId = await insertPull();
    await insertFiles(prId, ['src/a.ts', 'src/b.ts']);
    const agentA = randomUUID();
    const agentB = randomUUID();
    const old = await insertReview(prId, agentA, new Date('2026-01-01T00:00:00Z'));
    const latestA = await insertReview(prId, agentA, new Date('2026-01-02T00:00:00Z'));
    const onlyB = await insertReview(prId, agentB, new Date('2026-01-01T12:00:00Z'));
    const anon = await insertReview(prId, null, new Date('2026-01-01T00:00:00Z'));
    await insertFinding(old, 'src/a.ts', 99); // superseded by agent A's newer review
    await insertFinding(latestA, 'src/a.ts', 10);
    await insertFinding(latestA, 'src/a.ts', 5, true); // dismissed
    await insertFinding(onlyB, 'src/a.ts', 10); // duplicate line across agents
    await insertFinding(onlyB, 'src/b.ts', 7);
    await insertFinding(anon, 'src/b.ts', 3);

    const llm = new MockLLMProvider('openai');
    const app = await makeApp(llm);
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/smart-diff` });
    expect(res.statusCode).toBe(200);
    const body = SmartDiffResponse.parse(res.json());
    expect(fileLines(body, 'src/a.ts')).toEqual([10]);
    expect(fileLines(body, 'src/b.ts')).toEqual([3, 7]);
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });
});
