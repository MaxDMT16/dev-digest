import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, and, sql } from 'drizzle-orm';
import { EvalExpectations } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[seed-evals] Docker not available — skipping integration tests.');
}

d('seed: eval cases + demo PR link', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    ({ workspaceId } = await seed(pg.handle.db));
  }, 120_000);
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;
  const count = async (table: any) => {
    const [r] = await db().select({ n: sql<number>`count(*)::int` }).from(table);
    return r!.n;
  };

  async function securityId() {
    const [a] = await db()
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'Security Reviewer')));
    return a!.id;
  }
  async function pr482() {
    const [p] = await db().select().from(t.pullRequests).where(eq(t.pullRequests.number, 482));
    return p!;
  }
  async function perfId() {
    const [a] = await db()
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'Performance Reviewer')));
    return a!.id;
  }
  // The seed also holds a Performance Reviewer review/run (multi-agent demo); these helpers
  // return the original single-agent seed rows (the ones that start unlinked).
  async function seedReview() {
    const pr = await pr482();
    const perf = await perfId();
    const rows = await db()
      .select()
      .from(t.reviews)
      .where(and(eq(t.reviews.prId, pr.id), eq(t.reviews.kind, 'review'), eq(t.reviews.model, 'seed')));
    return rows.find((r) => r.agentId !== perf)!;
  }
  async function seedRun() {
    const pr = await pr482();
    const perf = await perfId();
    const rows = await db()
      .select()
      .from(t.agentRuns)
      .where(and(eq(t.agentRuns.prId, pr.id), eq(t.agentRuns.provider, 'seed')));
    return rows.find((r) => r.agentId !== perf)!;
  }

  it('is idempotent and leaves skills, agents and conventions untouched', async () => {
    const before = {
      cases: await count(t.evalCases),
      datasets: await count(t.evalDatasets),
      skills: await count(t.skills),
      agents: await count(t.agents),
      conventions: await count(t.conventions),
    };
    await seed(db());
    // expected: a second seed adds nothing anywhere.
    expect(await count(t.evalCases)).toBe(before.cases);
    expect(await count(t.evalDatasets)).toBe(before.datasets);
    expect(await count(t.skills)).toBe(before.skills);
    expect(await count(t.agents)).toBe(before.agents);
    expect(await count(t.conventions)).toBe(before.conventions);
    // expected: Security Reviewer dataset exists at version 1.
    const [ds] = await db().select().from(t.evalDatasets).where(eq(t.evalDatasets.agentId, await securityId()));
    expect(ds!.version).toBe(1);
  });

  it('seeds a well-formed curated dataset (AC-77)', async () => {
    const rows = await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, await securityId()));
    // expected: size within the 8..20 band, all confirmed.
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(rows.length).toBeLessThanOrEqual(20);
    expect(rows.every((r) => r.draft === false)).toBe(true);

    const all = rows.flatMap((r) => EvalExpectations.parse(r.expectations));
    expect(all.some((e) => e.kind === 'must_find')).toBe(true);
    expect(all.some((e) => e.kind === 'must_not_flag')).toBe(true);
    // expected: exactly one case with no expectations.
    expect(rows.filter((r) => (r.expectations as unknown[]).length === 0)).toHaveLength(1);

    for (const r of rows) {
      const parsed = parseUnifiedDiff(r.inputDiff);
      for (const e of EvalExpectations.parse(r.expectations)) {
        const file = parsed.files.find((f) => f.path === e.file);
        // expected: every expectation lies inside a new-side hunk of its file.
        expect(file, `${r.name}: file ${e.file}`).toBeDefined();
        const lines = new Set(file!.hunks.flatMap((h) => h.newLineNumbers));
        const end = e.end_line ?? e.start_line;
        expect(lines.has(e.start_line), `${r.name}: start ${e.start_line}`).toBe(true);
        expect(lines.has(end), `${r.name}: end ${end}`).toBe(true);
      }
    }
  });

  it('links the seeded PR #482 review and run to the Security Reviewer (D14)', async () => {
    const sec = await securityId();
    expect((await seedReview()).agentId).toBe(sec);
    expect((await seedRun()).agentId).toBe(sec);
  });

  it('restores the link after a reset, leaves real rows and data untouched (D14)', async () => {
    const sec = await securityId();
    const pr = await pr482();
    const reviewBefore = await seedReview();
    const runBefore = await seedRun();
    const findingsBefore = await db().select().from(t.findings).where(eq(t.findings.reviewId, reviewBefore.id));

    // a non-seed review of the same PR with a null agent
    const [real] = await db()
      .insert(t.reviews)
      .values({ workspaceId, prId: pr.id, kind: 'review', verdict: 'comment', summary: 'real', score: 50, model: 'gpt-real' })
      .returning();

    await db().update(t.reviews).set({ agentId: null }).where(eq(t.reviews.id, reviewBefore.id));
    await db().update(t.agentRuns).set({ agentId: null }).where(eq(t.agentRuns.id, runBefore.id));

    await seed(db());

    // expected: seed rows relinked.
    expect((await seedReview()).agentId).toBe(sec);
    expect((await seedRun()).agentId).toBe(sec);
    // expected: the non-seed review stays unlinked.
    const [realAfter] = await db().select().from(t.reviews).where(eq(t.reviews.id, real!.id));
    expect(realAfter!.agentId).toBeNull();
    // expected: findings and run cost/tokens unchanged.
    const findingsAfter = await db().select().from(t.findings).where(eq(t.findings.reviewId, reviewBefore.id));
    expect(findingsAfter.map((f) => f.id).sort()).toEqual(findingsBefore.map((f) => f.id).sort());
    const runAfter = await seedRun();
    expect([runAfter.costUsd, runAfter.tokensIn, runAfter.tokensOut]).toEqual([
      runBefore.costUsd,
      runBefore.tokensIn,
      runBefore.tokensOut,
    ]);
  });
});
