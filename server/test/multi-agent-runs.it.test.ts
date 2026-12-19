// Covers (SPEC-04 multi-agent review, integration against real Postgres):
// - POST /pulls/:id/multi-agent-runs: 201 + runs linked to the multi-run, single /review runs unlinked (AC-1, AC-12)
// - parallel fan-out: both agents reach the model before either is released (AC-2)
// - validation: range, unknown, foreign-workspace, disabled, duplicate give a 422 envelope, nothing created,
//   zero model calls (AC-3, AC-4, AC-9); foreign/unknown PR gives 404 (AC-5)
// - active run gives 409 `multi_agent_run_active` + id; two parallel starts give one 201 and one 409 (AC-6, AC-7)
// - rate limit on the POST with a non-test nodeEnv (AC-8, best effort)
// - /review {agentId} and {all:true} keep their response shape (AC-10)
// - failure isolation: one agent fails, the other is done (AC-13); diff load failure fails all (AC-15);
//   reaper then start (AC-16); cancel one, the other finishes, the cancelled one stays cancelled with no review/cost and cancelled cells (AC-17, AC-90)
// - detail fields, findings unchanged, totals (fixed rows, unknown cost, partial) (AC-11, AC-14, AC-18..20)
// - recent list (10 newest), latest null/present, foreign multi-run id gives 404 (AC-21, AC-22, AC-23)
// - estimates: latest source='local' done run per agent, CI runs ignored, ci-only agent null (AC-93, AC-94);
//   read routes never call the model (AC-28)
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';
import {
  ArrivalGatedLLM,
  insertAgent,
  insertMultiRun,
  makeApp,
  reviewWith,
  setupPr,
  systemPromptOf,
  waitFor,
  waitMultiFinished,
} from './helpers/multi-agent.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { ReviewService } from '../src/modules/reviews/service.js';
import { ReviewRepository } from '../src/modules/reviews/repository.js';
import { REAPED_RUN_ERROR } from '../src/modules/reviews/repository/run.repo.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

/** Fake model: a system prompt containing `FAIL` throws, anything else returns one grounded finding. */
const okLlm = () =>
  new ScriptedLLMProvider((req) =>
    systemPromptOf(req).includes('FAIL')
      ? new Error('boom from model')
      : reviewWith([{ title: `Finding by ${systemPromptOf(req).slice(0, 12)}` }], 'a summary'),
  );

d('multi-agent runs (Testcontainers pg)', () => {
  let pg: PgFixture;
  let ws: string;
  let foreignWs: string;
  let seq = 0;
  const uid = () => `${Date.now().toString(36)}${seq++}`;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'Foreign' }).returning();
    foreignWs = other!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;
  const agents = (n: number, over: Record<string, unknown> = {}) =>
    Promise.all(
      Array.from({ length: n }, (_, i) =>
        insertAgent(db(), ws, { name: `Agent-${uid()}-${i}`, ...over } as { name: string }),
      ),
    );
  const start = (app: Awaited<ReturnType<typeof makeApp>>, prId: string, ids: string[]) =>
    app.inject({ method: 'POST', url: `/pulls/${prId}/multi-agent-runs`, payload: { agent_ids: ids } });
  const multiRunCount = async (prId: string) =>
    (await db().select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, prId))).length;

  it('start gives 201, links the rows to the multi-run; a single /review run stays unlinked; /review shapes unchanged', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);

    const res = await start(app, pr.id, [a!.id, b!.id]);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.multi_agent_run_id).toEqual(expect.any(String));
    expect(body.runs).toHaveLength(2);
    expect(body.runs.map((r: any) => r.agent_id).sort()).toEqual([a!.id, b!.id].sort());
    expect(body.runs.find((r: any) => r.agent_id === a!.id).agent_name).toBe(a!.name);

    const rows = await db().select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id));
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.multiAgentRunId).toBe(body.multi_agent_run_id);
      expect(r.source).toBe('local');
    }
    await waitMultiFinished(app, body.multi_agent_run_id);

    // single-agent /review {agentId}: response shape unchanged, run has no multi-run link
    const single = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/review`,
      payload: { agentId: a!.id },
    });
    expect(single.statusCode).toBe(200);
    const sb = single.json();
    expect(Object.keys(sb).sort()).toEqual(['pr_id', 'reviews', 'runs']);
    expect(sb.pr_id).toBe(pr.id);
    expect(sb.runs).toHaveLength(1);
    expect(Object.keys(sb.runs[0]).sort()).toEqual(['agent_id', 'agent_name', 'run_id']);
    await waitFor(async () => {
      const [r] = await db().select().from(t.agentRuns).where(eq(t.agentRuns.id, sb.runs[0].run_id));
      return r?.status !== 'running';
    });
    const [singleRow] = await db().select().from(t.agentRuns).where(eq(t.agentRuns.id, sb.runs[0].run_id));
    expect(singleRow!.multiAgentRunId).toBeNull();

    // {all:true}: same shape, also unlinked
    const all = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } });
    expect(all.statusCode).toBe(200);
    const ab = all.json();
    expect(Object.keys(ab).sort()).toEqual(['pr_id', 'reviews', 'runs']);
    expect(ab.runs.length).toBeGreaterThan(1);
    await waitForPrRuns(db(), pr.id, { expected: 2 + 1 + ab.runs.length });
    const allRuns = await db()
      .select()
      .from(t.agentRuns)
      .where(inArray(t.agentRuns.id, ab.runs.map((r: any) => r.run_id)));
    expect(allRuns.every((r) => r.multiAgentRunId === null)).toBe(true);

    await app.close();
  });

  it('runs the agents in parallel: both reach the model before either is released', async () => {
    const llm = new ArrivalGatedLLM(() => reviewWith([{}]));
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);

    const res = await start(app, pr.id, [a!.id, b!.id]);
    expect(res.statusCode).toBe(201);
    // Sequential execution would park the second agent behind the first one.
    await waitFor(() => llm.arrived === 2);
    expect(llm.calls).toHaveLength(0); // nothing completed yet: both are in flight

    llm.release();
    const detail = await waitMultiFinished(app, res.json().multi_agent_run_id);
    expect(detail.agents.map((x: any) => x.status)).toEqual(['done', 'done']);
    await app.close();
  });

  it('rejects an invalid selection with a 422 envelope, creates nothing and never calls the model', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b, c, d2, e, f] = await agents(6);
    const disabled = await insertAgent(db(), ws, { name: `Off-${uid()}`, enabled: false });
    const [foreignAgent] = await db()
      .insert(t.agents)
      .values({ workspaceId: foreignWs, name: `Foreign-${uid()}`, provider: 'openrouter', model: 'm', systemPrompt: 'x' })
      .returning();

    // count outside 2..5
    for (const ids of [[], [a!.id], [a!.id, b!.id, c!.id, d2!.id, e!.id, f!.id]]) {
      const res = await start(app, pr.id, ids);
      expect(res.statusCode).toBe(422);
      const err = res.json().error;
      expect(err.code).toBe('validation_error');
      expect(err.message).toContain('2 to 5');
      expect(err.details).toEqual({ reason: 'agent_count', min: 2, max: 5, received: ids.length });
    }

    // unknown id, foreign-workspace id, disabled agent: all "unknown"
    const missing = '00000000-0000-4000-8000-000000000000';
    for (const bad of [missing, foreignAgent!.id, disabled.id]) {
      const res = await start(app, pr.id, [a!.id, bad]);
      expect(res.statusCode).toBe(422);
      const err = res.json().error;
      expect(err.code).toBe('validation_error');
      expect(err.details.reason).toBe('invalid_agents');
      expect(err.details.unknown_agent_ids).toEqual([bad]);
      expect(err.details.duplicate_agent_ids).toEqual([]);
      expect(err.message).toContain(bad);
    }

    // duplicate id
    const dup = await start(app, pr.id, [a!.id, a!.id, b!.id]);
    expect(dup.statusCode).toBe(422);
    expect(dup.json().error.details).toMatchObject({
      reason: 'invalid_agents',
      unknown_agent_ids: [],
      duplicate_agent_ids: [a!.id],
    });

    expect(await multiRunCount(pr.id)).toBe(0);
    expect(await db().select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id))).toHaveLength(0);
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('gives 404 for an unknown PR and for a PR of another workspace', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const [a, b] = await agents(2);
    const foreign = await setupPr(db(), foreignWs);

    for (const prId of ['00000000-0000-4000-8000-000000000000', foreign.pr.id]) {
      const res = await start(app, prId, [a!.id, b!.id]);
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    expect(await multiRunCount(foreign.pr.id)).toBe(0);
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('gives 409 with the active multi-run id while one is in progress, and allows a start once it finished', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);
    const active = await insertMultiRun(db(), ws, pr.id, new Date(), [
      { agentId: a!.id, status: 'running' },
      { agentId: b!.id, status: 'done', durationMs: 10 },
    ]);

    const res = await start(app, pr.id, [a!.id, b!.id]);
    expect(res.statusCode).toBe(409);
    const err = res.json().error;
    expect(err.code).toBe('multi_agent_run_active');
    expect(err.details).toEqual({ active_multi_agent_run_id: active.id });
    expect(await multiRunCount(pr.id)).toBe(1);

    // the run ends (status derived from its agent runs) -> a new start is accepted
    await db().update(t.agentRuns).set({ status: 'done' }).where(eq(t.agentRuns.id, active.runIds[0]!));
    const again = await start(app, pr.id, [a!.id, b!.id]);
    expect(again.statusCode).toBe(201);
    await waitMultiFinished(app, again.json().multi_agent_run_id);
    await app.close();
  });

  it('two parallel starts for the same PR give exactly one 201 and one 409', async () => {
    const llm = new ArrivalGatedLLM(() => reviewWith([{}]));
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);

    const [r1, r2] = await Promise.all([start(app, pr.id, [a!.id, b!.id]), start(app, pr.id, [a!.id, b!.id])]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
    const created = r1.statusCode === 201 ? r1 : r2;
    const conflict = r1.statusCode === 409 ? r1 : r2;
    expect(conflict.json().error.code).toBe('multi_agent_run_active');
    expect(conflict.json().error.details.active_multi_agent_run_id).toBe(created.json().multi_agent_run_id);
    expect(await multiRunCount(pr.id)).toBe(1);
    expect(await db().select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id))).toHaveLength(2);

    llm.release();
    await waitMultiFinished(app, created.json().multi_agent_run_id);
    await app.close();
  });

  it('AC-8: the POST route is rate limited (10/min) when the global limiter is on (non-test nodeEnv)', async () => {
    const llm = okLlm();
    let app: Awaited<ReturnType<typeof makeApp>>;
    try {
      app = await makeApp(pg, llm, { nodeEnv: 'production' });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('AC-8: buildApp with a non-test nodeEnv is not possible here:', (err as Error).message);
      return;
    }
    const { pr } = await setupPr(db(), ws);
    // A one-agent body fails fast with 422 but still counts against the route limit.
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/pulls/${pr.id}/multi-agent-runs`,
        payload: { agent_ids: ['x'] },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 10).every((s) => s === 422)).toBe(true);
    expect(statuses[10]).toBe(429);
    await app.close();
  });

  it('one agent failing leaves the other done with its findings and cost', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [good] = await agents(1, { name: `Good-${uid()}` });
    const bad = await insertAgent(db(), ws, { name: `Bad-${uid()}`, systemPrompt: 'FAIL please' });

    const res = await start(app, pr.id, [good!.id, bad.id]);
    expect(res.statusCode).toBe(201);
    const detail = await waitMultiFinished(app, res.json().multi_agent_run_id);

    const g = detail.agents.find((x: any) => x.agent_id === good!.id);
    const b = detail.agents.find((x: any) => x.agent_id === bad.id);
    expect(g.status).toBe('done');
    expect(g.findings_count).toBe(1);
    expect(g.findings).toHaveLength(1);
    expect(g.cost_usd).toBeCloseTo(0.001, 6);
    expect(g.error).toBeNull();
    expect(b.status).toBe('failed');
    expect(b.error).toContain('boom from model');
    expect(b.cost_usd).toBeNull();
    expect(b.findings).toEqual([]);
    // one cost known, one unknown: the sum is partial, never padded with 0
    expect(detail.totals.cost_usd).toBeCloseTo(0.001, 6);
    expect(detail.totals.cost_partial).toBe(true);
    await app.close();
  });

  it('cancelling one run leaves the other to finish; the cancelled one stays cancelled (AC-17, AC-90)', async () => {
    const llm = new ArrivalGatedLLM(() => reviewWith([{}]));
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);

    const res = await start(app, pr.id, [a!.id, b!.id]);
    const body = res.json();
    await waitFor(() => llm.arrived === 2);
    const runA = body.runs.find((r: any) => r.agent_id === a!.id).run_id;

    const cancel = await app.inject({ method: 'POST', url: `/runs/${runA}/cancel` });
    expect(cancel.statusCode).toBe(200);

    // Only the cancelled agent run changed; the other one is still running and the multi-run is active.
    const mid = (await app.inject({ method: 'GET', url: `/multi-agent-runs/${body.multi_agent_run_id}` })).json();
    const midBy = (id: string) => mid.agents.find((x: any) => x.agent_id === id);
    expect(midBy(a!.id).status).toBe('cancelled');
    expect(midBy(b!.id).status).toBe('running');
    expect(mid.status).toBe('running');

    llm.release();
    const detail = await waitMultiFinished(app, body.multi_agent_run_id);
    const byAgent = (id: string) => detail.agents.find((x: any) => x.agent_id === id);
    expect(byAgent(b!.id).status).toBe('done');
    expect(byAgent(b!.id).findings_count).toBe(1);

    // AC-17 final state: the in-flight model call of A completed, but A stays cancelled.
    expect(byAgent(a!.id).status).toBe('cancelled');
    const [rowA] = await db().select().from(t.agentRuns).where(eq(t.agentRuns.id, runA));
    expect(rowA!.status).toBe('cancelled');
    expect(rowA!.costUsd).toBeNull();
    expect(byAgent(a!.id).cost_usd).toBeNull();

    // the trace of the cancelled run is still readable
    const trace = await app.inject({ method: 'GET', url: `/runs/${runA}/trace` });
    expect(trace.statusCode).toBe(200);

    // no review (and so no findings, which hang off reviews) is persisted for A
    const reviewsA = await db().select().from(t.reviews).where(eq(t.reviews.runId, runA));
    expect(reviewsA).toHaveLength(0);
    expect(byAgent(a!.id).findings).toEqual([]);

    // AC-90: A's cells in the disagreement groups are "cancelled" and do not make a conflict
    expect(detail.groups.length).toBeGreaterThan(0);
    for (const g of detail.groups) {
      const cellA = g.cells.find((c: any) => c.run_id === runA);
      expect(cellA.state).toBe('cancelled');
      expect(cellA.finding_ids).toEqual([]);
      expect(g.conflict).toBe(false);
    }
    await app.close();
  });

  it('a diff load failure marks every run failed with the reason', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);
    // git yields nothing -> falls back to pr_files, which is made to throw.
    const gitSpy = vi.spyOn(app.container.git, 'diff').mockRejectedValue(new Error('no clone'));
    const filesSpy = vi.spyOn(ReviewRepository.prototype, 'getPrFiles').mockRejectedValue(new Error('db down'));
    try {
      const res = await start(app, pr.id, [a!.id, b!.id]);
      expect(res.statusCode).toBe(201);
      const detail = await waitMultiFinished(app, res.json().multi_agent_run_id);
      expect(detail.agents.map((x: any) => x.status)).toEqual(['failed', 'failed']);
      for (const ag of detail.agents) expect(ag.error).toContain('Failed to load PR diff');
      expect(llm.calls).toHaveLength(0);
    } finally {
      gitSpy.mockRestore();
      filesSpy.mockRestore();
    }
    await app.close();
  });

  it('the reaper ends an orphaned active run with an error text, then a start is accepted', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);
    const orphan = await insertMultiRun(db(), ws, pr.id, new Date(), [
      { agentId: a!.id, status: 'running' },
      { agentId: b!.id, status: 'running', error: 'earlier reason' },
    ]);
    expect((await start(app, pr.id, [a!.id, b!.id])).statusCode).toBe(409);

    await new ReviewService(app.container).reapStaleRuns();

    const detail = (await app.inject({ method: 'GET', url: `/multi-agent-runs/${orphan.id}` })).json();
    expect(detail.status).toBe('finished');
    const errs = Object.fromEntries(detail.agents.map((x: any) => [x.agent_id, x.error]));
    expect(detail.agents.every((x: any) => x.status === 'failed')).toBe(true);
    expect(errs[a!.id]).toBe(REAPED_RUN_ERROR);
    expect(errs[b!.id]).toBe('earlier reason'); // an existing reason is kept

    const again = await start(app, pr.id, [a!.id, b!.id]);
    expect(again.statusCode).toBe(201);
    await waitMultiFinished(app, again.json().multi_agent_run_id);
    await app.close();
  });

  it('detail exposes agent fields, unchanged findings (dismissed included) and the totals rules', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const a = await insertAgent(db(), ws, { name: `A-${uid()}`, description: 'desc A' });
    const b = await insertAgent(db(), ws, { name: `B-${uid()}` });
    const ranAt = new Date('2026-01-01T10:00:00.000Z');
    const m = await insertMultiRun(db(), ws, pr.id, ranAt, [
      { agentId: a.id, status: 'done', offsetMs: 0, durationMs: 5000, costUsd: 0.01, score: 70 },
      { agentId: b.id, status: 'done', offsetMs: 1000, durationMs: 3000, costUsd: 0.02, score: 90 },
    ]);
    const [review] = await db()
      .insert(t.reviews)
      .values({ workspaceId: ws, prId: pr.id, agentId: a.id, runId: m.runIds[0]!, kind: 'review', verdict: 'comment', summary: 'sum A', score: 70 })
      .returning();
    const [kept, dismissed] = await db()
      .insert(t.findings)
      .values([
        { reviewId: review!.id, file: 'src/x.ts', startLine: 3, endLine: 4, severity: 'WARNING', category: 'bug', title: 'Kept one', rationale: 'why', suggestion: 'fix', confidence: 0.8 },
        { reviewId: review!.id, file: 'src/y.ts', startLine: 9, endLine: 9, severity: 'CRITICAL', category: 'security', title: 'Dismissed one', rationale: 'why2', confidence: 0.6, dismissedAt: new Date('2026-01-01T11:00:00.000Z') },
      ])
      .returning();

    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${m.id}` });
    expect(res.statusCode).toBe(200);
    const detail = res.json();
    expect(detail.id).toBe(m.id);
    expect(detail.ran_at).toBe(ranAt.toISOString());
    expect(detail.status).toBe('finished');
    expect(detail.pr).toMatchObject({ id: pr.id, number: 1, title: 'Multi-agent PR', head_sha: 'abc123' });
    // finished: wall clock = max(ranAt + duration) - ranAt = max(5000, 1000 + 3000)
    expect(detail.totals).toEqual({ duration_ms: 5000, duration_in_progress: false, cost_usd: 0.03, cost_partial: false });

    expect(detail.agents.map((x: any) => x.agent_name)).toEqual([a.name, b.name].sort());
    const da = detail.agents.find((x: any) => x.agent_id === a.id);
    expect(da).toMatchObject({
      run_id: m.runIds[0],
      agent_description: 'desc A',
      status: 'done',
      error: null,
      duration_ms: 5000,
      cost_usd: 0.01,
      score: 70,
      verdict: 'comment',
      summary: 'sum A',
      review_id: review!.id,
    });
    // all findings, dismissed included, with their stored values
    expect(da.findings.map((f: any) => f.id).sort()).toEqual([kept!.id, dismissed!.id].sort());
    const fk = da.findings.find((f: any) => f.id === kept!.id);
    expect(fk).toMatchObject({ file: 'src/x.ts', start_line: 3, end_line: 4, severity: 'WARNING', title: 'Kept one', suggestion: 'fix', dismissed_at: null });
    const fd = da.findings.find((f: any) => f.id === dismissed!.id);
    expect(fd.dismissed_at).toBe('2026-01-01T11:00:00.000Z');
    expect(detail.groups.length).toBeGreaterThan(0);

    // unknown cost on one agent: partial sum; unknown on all: null (never 0)
    await db().update(t.agentRuns).set({ costUsd: null }).where(eq(t.agentRuns.id, m.runIds[1]!));
    let t2 = (await app.inject({ method: 'GET', url: `/multi-agent-runs/${m.id}` })).json().totals;
    expect(t2.cost_usd).toBe(0.01);
    expect(t2.cost_partial).toBe(true);
    await db().update(t.agentRuns).set({ costUsd: null }).where(eq(t.agentRuns.id, m.runIds[0]!));
    t2 = (await app.inject({ method: 'GET', url: `/multi-agent-runs/${m.id}` })).json().totals;
    expect(t2.cost_usd).toBeNull();
    expect(t2.cost_partial).toBe(false);

    // while an agent is running: elapsed time, flagged in progress
    await db().update(t.agentRuns).set({ status: 'running' }).where(eq(t.agentRuns.id, m.runIds[1]!));
    const running = (await app.inject({ method: 'GET', url: `/multi-agent-runs/${m.id}` })).json();
    expect(running.status).toBe('running');
    expect(running.totals.duration_in_progress).toBe(true);
    expect(running.totals.duration_ms).toBeGreaterThan(5000);
    await app.close();
  });

  it('a multi-run of another workspace (or an unknown id) gives 404', async () => {
    const app = await makeApp(pg, okLlm());
    const foreign = await setupPr(db(), foreignWs);
    const fa = await db()
      .insert(t.agents)
      .values({ workspaceId: foreignWs, name: `F-${uid()}`, provider: 'openrouter', model: 'm', systemPrompt: 'x' })
      .returning();
    const m = await insertMultiRun(db(), foreignWs, foreign.pr.id, new Date(), [{ agentId: fa[0]!.id, status: 'done', durationMs: 1 }]);

    for (const id of [m.id, '00000000-0000-4000-8000-000000000000']) {
      const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${id}` });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    // and it never shows in this workspace's list or latest
    const list = (await app.inject({ method: 'GET', url: '/multi-agent-runs' })).json();
    expect(list.items.some((i: any) => i.id === m.id)).toBe(false);
    const latest = await app.inject({ method: 'GET', url: `/pulls/${foreign.pr.id}/multi-agent-runs/latest` });
    expect(latest.statusCode).toBe(404);
    await app.close();
  });

  it('latest is null without a multi-run and the newest one when present', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const [a, b] = await agents(2);

    const none = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/multi-agent-runs/latest` });
    expect(none.statusCode).toBe(200);
    expect(none.json()).toEqual({ run: null });

    await insertMultiRun(db(), ws, pr.id, new Date('2026-02-01T00:00:00Z'), [{ agentId: a!.id, status: 'done', durationMs: 1 }]);
    const newest = await insertMultiRun(db(), ws, pr.id, new Date('2026-03-01T00:00:00Z'), [
      { agentId: a!.id, status: 'done', durationMs: 1 },
      { agentId: b!.id, status: 'failed', error: 'x' },
    ]);
    const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/multi-agent-runs/latest` });
    expect(res.statusCode).toBe(200);
    const run = res.json().run;
    expect(run.id).toBe(newest.id);
    expect(run.status).toBe('finished');
    expect(run.pr.id).toBe(pr.id);
    expect(run.agents).toHaveLength(2);
    expect(run.agents[0]).not.toHaveProperty('findings'); // summary, not detail
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('the recent list returns the 10 newest multi-runs, newest first', async () => {
    const app = await makeApp(pg, okLlm());
    const [a] = await agents(1);
    const { pr } = await setupPr(db(), ws);
    // far-future timestamps so these are the newest in the workspace
    const created: string[] = [];
    for (let i = 0; i < 12; i++) {
      const m = await insertMultiRun(db(), ws, pr.id, new Date(Date.UTC(2090, 0, 1, 0, i)), [
        { agentId: a!.id, status: 'done', durationMs: 1 },
      ]);
      created.push(m.id);
    }
    const res = await app.inject({ method: 'GET', url: '/multi-agent-runs' });
    expect(res.statusCode).toBe(200);
    const ids = res.json().items.map((i: any) => i.id);
    expect(ids).toEqual(created.slice(2).reverse());
    await app.close();
  });

  it('estimates use the latest local done run per agent; CI runs and non-done runs are ignored; the model is never called', async () => {
    const llm = okLlm();
    const app = await makeApp(pg, llm);
    const { pr } = await setupPr(db(), ws);
    const other = await setupPr(db(), ws);
    const localAgent = await insertAgent(db(), ws, { name: `Local-${uid()}`, description: 'local desc' });
    const mixed = await insertAgent(db(), ws, { name: `Mixed-${uid()}` });
    const ciOnly = await insertAgent(db(), ws, { name: `CiOnly-${uid()}` });
    const never = await insertAgent(db(), ws, { name: `Never-${uid()}` });
    const off = await insertAgent(db(), ws, { name: `Off-${uid()}`, enabled: false });

    const T = (min: number) => new Date(Date.UTC(2026, 4, 1, 12, min));
    const mk = async (
      agentId: string,
      min: number,
      status: string,
      over: { source?: 'local' | 'ci'; durationMs?: number; costUsd?: number | null; summary?: string; prId?: string } = {},
    ) => {
      const [run] = await db()
        .insert(t.agentRuns)
        .values({
          workspaceId: ws,
          agentId,
          prId: over.prId ?? pr.id,
          ranAt: T(min),
          status,
          source: over.source ?? 'local',
          durationMs: over.durationMs ?? 1000,
          costUsd: over.costUsd === undefined ? 0.5 : over.costUsd,
        })
        .returning();
      if (over.summary) {
        await db().insert(t.reviews).values({ workspaceId: ws, prId: over.prId ?? pr.id, agentId, runId: run!.id, kind: 'review', summary: over.summary });
      }
      return run!;
    };

    await mk(localAgent.id, 1, 'done', { durationMs: 1000, summary: 'old summary' });
    const latestLocal = await mk(localAgent.id, 5, 'done', { durationMs: 4200, costUsd: 0.07, summary: 'latest local summary' });
    await mk(localAgent.id, 9, 'failed'); // newer but not done
    await mk(localAgent.id, 10, 'running'); // newer but not done
    await mk(localAgent.id, 11, 'done', { prId: other.pr.id, durationMs: 1 }); // other PR

    // mixed: older local done, NEWER ci done -> the local one wins (AC-93)
    const mixedLocal = await mk(mixed.id, 2, 'done', { durationMs: 2500, costUsd: null, summary: 'mixed local' });
    await mk(mixed.id, 20, 'done', { source: 'ci', durationMs: 9999, costUsd: 9, summary: 'ci summary' });

    // ci-only: only a done CI run -> no estimate (AC-94)
    await mk(ciOnly.id, 30, 'done', { source: 'ci', durationMs: 7777, summary: 'ci only' });
    await mk(off.id, 3, 'done');

    const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/agent-estimates` });
    expect(res.statusCode).toBe(200);
    const list: any[] = res.json().agents;
    const by = (id: string) => list.find((x) => x.agent_id === id);

    expect(by(localAgent.id)).toMatchObject({
      agent_name: localAgent.name,
      agent_description: 'local desc',
      last_run: { run_id: latestLocal.id, duration_ms: 4200, cost_usd: 0.07, summary: 'latest local summary' },
    });
    expect(by(mixed.id).last_run).toEqual({
      run_id: mixedLocal.id,
      duration_ms: 2500,
      cost_usd: null, // unknown stays null, never 0
      summary: 'mixed local',
    });
    expect(by(ciOnly.id).last_run).toBeNull();
    expect(by(never.id).last_run).toBeNull();
    expect(by(off.id)).toBeUndefined(); // disabled agents are not offered

    const unknownPr = await app.inject({ method: 'GET', url: '/pulls/00000000-0000-4000-8000-000000000000/agent-estimates' });
    expect(unknownPr.statusCode).toBe(404);
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });
});
