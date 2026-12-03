import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { and, eq } from 'drizzle-orm';
import { IntentRepository, type PrIntentUpsert } from '../src/modules/intent/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[intent-repository] Docker not available — skipping integration tests.');
}

const FULL: PrIntentUpsert = {
  intent: 'Add rate limiting to public endpoints.',
  in_scope: ['middleware', 'routes'],
  out_of_scope: ['auth'],
  risk_areas: ['new dependency'],
  confidence: 'medium',
  sources: [
    { kind: 'title', ref: 'title', status: 'used' },
    { kind: 'issue', ref: '#12', status: 'truncated' },
  ],
  model: 'test/model',
  tokens_in: 1200,
  tokens_out: 340,
  cost_usd: 0.0123,
  head_sha: 'abc123',
};

d('IntentRepository (integration)', () => {
  let pg: PgFixture;
  let repo: IntentRepository;
  let workspaceId: string;
  let prId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    repo = new IntentRepository(pg.handle.db);
    const [pr] = await pg.handle.db
      .select()
      .from(t.pullRequests)
      .where(eq(t.pullRequests.number, 482));
    prId = pr!.id;
    workspaceId = pr!.workspaceId;
  }, 120_000);

  afterAll(async () => {
    await pg?.stop();
  });

  it('returns the seeded intent row with unknown cost as null', async () => {
    const rec = await repo.get(prId);
    expect(rec).not.toBeNull();
    expect(rec!.confidence).toBe('high');
    expect(rec!.cost_usd).toBeNull();
    expect(rec!.risk_areas).toHaveLength(3);
  });

  it('round-trips every field', async () => {
    const saved = await repo.upsert(prId, FULL);
    const got = await repo.get(prId);
    expect(got).toEqual(saved);
    expect(got).toMatchObject({ ...FULL, pr_id: prId });
    expect(new Date(got!.derived_at).getTime()).not.toBeNaN();
  });

  it('keeps cost_usd null (never 0) when unknown', async () => {
    await repo.upsert(prId, { ...FULL, cost_usd: null, tokens_in: null, tokens_out: null });
    const got = await repo.get(prId);
    expect(got!.cost_usd).toBeNull();
    expect(got!.tokens_in).toBeNull();
    expect(got!.tokens_out).toBeNull();
  });

  it('upserting twice updates the single row and refreshes derived_at', async () => {
    const first = await repo.upsert(prId, FULL);
    await new Promise((r) => setTimeout(r, 15));
    const second = await repo.upsert(prId, { ...FULL, intent: 'Changed.', confidence: 'low' });
    expect(second.intent).toBe('Changed.');
    expect(second.confidence).toBe('low');
    expect(new Date(second.derived_at).getTime()).toBeGreaterThan(
      new Date(first.derived_at).getTime(),
    );
    const rows = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
    expect(rows).toHaveLength(1);
  });

  it('get returns null for an unknown pr', async () => {
    expect(await repo.get('00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('getPullContext returns pull, repo, files and commits', async () => {
    const ctx = await repo.getPullContext(workspaceId, prId);
    expect(ctx).not.toBeNull();
    expect(ctx!.pull.number).toBe(482);
    expect(ctx!.pull.headSha).toBeTruthy();
    expect(ctx!.repo.fullName).toBe('acme/payments-api');
    expect(ctx!.repo.owner).toBe('acme');
    expect(ctx!.files.length).toBeGreaterThan(0);
    expect(ctx!.files[0]).toHaveProperty('patch');
    expect(ctx!.commits.length).toBeGreaterThan(0);
    expect(typeof ctx!.commits[0]!.message).toBe('string');
  });

  it('pullInWorkspace is workspace-scoped', async () => {
    expect(await repo.pullInWorkspace(workspaceId, prId)).toBe(true);
    expect(await repo.pullInWorkspace('00000000-0000-0000-0000-000000000000', prId)).toBe(false);
    expect(await repo.pullInWorkspace(workspaceId, '00000000-0000-0000-0000-000000000000')).toBe(false);
  });

  it('getPullContext is workspace-scoped', async () => {
    expect(
      await repo.getPullContext('00000000-0000-0000-0000-000000000000', prId),
    ).toBeNull();
    expect(
      await repo.getPullContext(workspaceId, '00000000-0000-0000-0000-000000000000'),
    ).toBeNull();
    // sanity: the scoped lookup really keys on workspace_id
    const [row] = await pg.handle.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.id, prId), eq(t.pullRequests.workspaceId, workspaceId)));
    expect(row?.id).toBe(prId);
  });
});
