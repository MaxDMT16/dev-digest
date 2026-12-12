import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { EvalRepository } from '../src/modules/eval/repository.js';
import type { Db } from '../src/db/client.js';
import type { EvalCaseResult, EvalConfigSnapshot, EvalExpectation } from '@devdigest/shared';
import type { EvalCaseSnapshot } from '../src/modules/eval/types.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[eval-repository] Docker not available — skipping integration tests.');
}

const EXP: EvalExpectation[] = [{ kind: 'must_find', file: 'src/a.ts', start_line: 3, end_line: 5 }];
const inputs = (diff = 'diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n+x') => ({
  diff,
  files: [],
  pr_title: 'T',
  pr_description: 'D',
});

function result(status: 'pass' | 'fail' | 'error', runId: string | null = null): EvalCaseResult {
  return {
    status,
    error_reason: status === 'error' ? 'timeout' : null,
    expected_count: 1,
    got_count: status === 'error' ? null : 1,
    counts: null,
    findings: [],
    duration_ms: 5,
    cost_usd: null,
    ran_at: new Date().toISOString(),
    run_id: runId,
  };
}

const config = (version = 1): EvalConfigSnapshot => ({
  config_version: version,
  provider: 'openai',
  model: 'gpt-4o-mini',
  system_prompt: 'p',
  skills: null,
});

d('EvalRepository (integration)', () => {
  let pg: PgFixture;
  let db: Db;
  let repo: EvalRepository;
  let ws: string;
  let otherWs: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    repo = new EvalRepository(db);
    [{ id: ws }] = (await db.insert(t.workspaces).values({ name: 'ws' }).returning()) as [{ id: string }];
    [{ id: otherWs }] = (await db.insert(t.workspaces).values({ name: 'other' }).returning()) as [{ id: string }];
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function newAgent(workspaceId = ws): Promise<string> {
    const [a] = await db
      .insert(t.agents)
      .values({
        workspaceId,
        name: `agent-${++seq}`,
        provider: 'openai',
        model: 'gpt-4o-mini',
        systemPrompt: 'prompt',
      })
      .returning();
    return a!.id;
  }

  async function newFinding(opts: { patch?: string | null; workspaceId?: string } = {}) {
    const workspaceId = opts.workspaceId ?? ws;
    const [repoRow] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'o', name: `r${++seq}`, fullName: `o/r${seq}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repoRow!.id,
        number: 1,
        title: 'PR title',
        author: 'a',
        branch: 'b',
        base: 'main',
        headSha: 'abc',
        body: 'PR body',
      })
      .returning();
    if (opts.patch !== null) {
      await db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/a.ts', patch: opts.patch ?? '@@ -1 +1 @@\n+x' });
    }
    const [review] = await db
      .insert(t.reviews)
      .values({ workspaceId, prId: pr!.id, agentId: crypto.randomUUID(), kind: 'review' })
      .returning();
    const [f] = await db
      .insert(t.findings)
      .values({
        reviewId: review!.id,
        file: 'src/a.ts',
        startLine: 3,
        endLine: 4,
        severity: 'warning',
        category: 'bug',
        title: 'F',
        rationale: 'r',
        confidence: 0.9,
        acceptedAt: new Date(),
      })
      .returning();
    return f!.id;
  }

  const mk = (agentId: string, name: string, draft = false, sourceFindingId: string | null = null) =>
    repo.createCase(ws, { agentId, name, draft, sourceFindingId, inputs: inputs(), expectations: EXP });

  describe('dataset version transitions (AC-24)', () => {
    it('bumps by exactly 1 for confirmed add/edit/delete and draft confirm; never for draft add/edit/delete', async () => {
      const agent = await newAgent();
      expect(await repo.datasetVersion(ws, agent)).toBe(0);

      // draft add: no bump
      const draft = await mk(agent, 'draft', true);
      expect(await repo.datasetVersion(ws, agent)).toBe(0);
      // draft edit: no bump
      await repo.updateCase(ws, agent, draft.id, { name: 'draft2', inputs: inputs(), expectations: EXP });
      expect(await repo.datasetVersion(ws, agent)).toBe(0);
      // draft confirm: +1
      const confirmed = await repo.confirmCase(ws, agent, draft.id);
      expect(confirmed?.draft).toBe(false);
      expect(await repo.datasetVersion(ws, agent)).toBe(1);
      // confirming an already confirmed case: unchanged
      await repo.confirmCase(ws, agent, draft.id);
      expect(await repo.datasetVersion(ws, agent)).toBe(1);
      // confirmed add: +1
      const c2 = await mk(agent, 'c2');
      expect(await repo.datasetVersion(ws, agent)).toBe(2);
      // confirmed edit: +1
      await repo.updateCase(ws, agent, c2.id, { name: 'c2b', inputs: inputs(), expectations: [] });
      expect(await repo.datasetVersion(ws, agent)).toBe(3);
      // confirmed delete: +1
      expect(await repo.deleteCase(ws, agent, c2.id)).toBe(true);
      expect(await repo.datasetVersion(ws, agent)).toBe(4);
      // draft delete: no bump
      const d2 = await mk(agent, 'd2', true);
      expect(await repo.deleteCase(ws, agent, d2.id)).toBe(true);
      expect(await repo.datasetVersion(ws, agent)).toBe(4);
      // deleting a missing case: false and no bump
      expect(await repo.deleteCase(ws, agent, crypto.randomUUID())).toBe(false);
      expect(await repo.datasetVersion(ws, agent)).toBe(4);
    });

    it('a rejected write leaves the dataset version unchanged (one transaction)', async () => {
      const agent = await newAgent();
      await mk(agent, 'dup');
      expect(await repo.datasetVersion(ws, agent)).toBe(1);
      await expect(mk(agent, 'dup')).rejects.toMatchObject({
        statusCode: 409,
        code: 'eval_case_name_taken',
      });
      expect(await repo.datasetVersion(ws, agent)).toBe(1);
    });

    it('maps a second case for the same finding to eval_case_exists_for_finding', async () => {
      const agent = await newAgent();
      const fid = await newFinding();
      await mk(agent, 'from finding', true, fid);
      await expect(mk(agent, 'other name', true, fid)).rejects.toMatchObject({
        statusCode: 409,
        code: 'eval_case_exists_for_finding',
      });
    });

    it('lists confirmed cases without drafts and scopes reads to the workspace', async () => {
      const agent = await newAgent();
      const a = await mk(agent, 'a');
      await mk(agent, 'b', true);
      expect((await repo.listCases(ws, agent)).map((c) => c.name)).toEqual(['a', 'b']);
      expect((await repo.listConfirmedCases(ws, agent)).map((c) => c.name)).toEqual(['a']);
      expect(await repo.listCases(otherWs, agent)).toEqual([]);
      expect(await repo.getCase(otherWs, agent, a.id)).toBeUndefined();
      expect(await repo.getAgent(otherWs, agent)).toBeUndefined();
    });
  });

  describe('finding deletion and case deletion (AC-9, AC-25, AC-40)', () => {
    it('deleting the source finding nulls source_finding_id and keeps the case', async () => {
      const agent = await newAgent();
      const fid = await newFinding();
      const c = await mk(agent, 'sourced', true, fid);
      expect((await repo.getCaseBySourceFinding(ws, fid))?.id).toBe(c.id);
      await db.delete(t.findings).where(eq(t.findings.id, fid));
      const after = await repo.getCase(ws, agent, c.id);
      expect(after).toBeDefined();
      expect(after?.source_finding_id).toBeNull();
    });

    it('deleting a case nulls eval_run_results.case_id and the snapshot stays readable', async () => {
      const agent = await newAgent();
      const c = await mk(agent, 'to-delete');
      const snapshot: EvalCaseSnapshot = { name: c.name, inputs: c.inputs, expectations: c.expectations };
      const run = await repo.createRun(ws, {
        agentId: agent,
        config: config(),
        datasetVersion: 1,
        startedAt: new Date(),
        cases: [{ caseId: c.id, snapshot }],
      });
      await repo.finishRunCase(run.id, 0, result('pass', run.id));
      await repo.deleteCase(ws, agent, c.id);
      const detail = await repo.getRun(ws, run.id);
      expect(detail?.results).toHaveLength(1);
      expect(detail?.results[0]).toMatchObject({ case_id: null, case_name: 'to-delete', status: 'pass' });
      const cases = await repo.runCases(run.id);
      expect(cases[0]?.snapshot?.inputs.diff).toContain('diff --git');
    });

    it('setCaseLastResult is a no-op for a missing case', async () => {
      await expect(repo.setCaseLastResult(crypto.randomUUID(), result('pass'))).resolves.toBeUndefined();
      const agent = await newAgent();
      const c = await mk(agent, 'lr');
      await repo.setCaseLastResult(c.id, result('fail'));
      expect((await repo.getCase(ws, agent, c.id))?.last_result?.status).toBe('fail');
    });
  });

  describe('runs', () => {
    async function startRun(agent: string, n = 2) {
      const cases: Array<{ caseId: string; snapshot: EvalCaseSnapshot }> = [];
      for (let i = 0; i < n; i++) {
        const c = await mk(agent, `rc-${++seq}`);
        cases.push({ caseId: c.id, snapshot: { name: c.name, inputs: c.inputs, expectations: c.expectations } });
      }
      return repo.createRun(ws, {
        agentId: agent,
        config: config(3),
        datasetVersion: await repo.datasetVersion(ws, agent),
        startedAt: new Date(),
        cases,
      });
    }

    it('a second running run of the same agent is rejected (AC-46) and writes nothing', async () => {
      const agent = await newAgent();
      const first = await startRun(agent, 1);
      expect(first.status).toBe('running');
      expect(first.case_count).toBe(1);
      expect(first.config_version).toBe(3);
      await expect(
        repo.createRun(ws, { agentId: agent, config: config(), datasetVersion: 0, startedAt: new Date(), cases: [] }),
      ).rejects.toMatchObject({ statusCode: 409, code: 'eval_run_in_progress' });
      expect((await repo.activeRun(ws, agent))?.id).toBe(first.id);
      // the raw index also rejects it
      await expect(
        db.insert(t.evalRuns).values({ workspaceId: ws, agentId: agent, status: 'running', configSnapshot: {} }),
      ).rejects.toThrow();
      // another agent is unaffected
      const other = await newAgent();
      await expect(startRun(other, 1)).resolves.toBeDefined();
    });

    it('finishRunCase updates the result and counters once; completeRun frees the slot', async () => {
      const agent = await newAgent();
      const run = await startRun(agent, 3);
      await repo.finishRunCase(run.id, 0, result('pass', run.id));
      await repo.finishRunCase(run.id, 0, result('pass', run.id)); // replay: no double count
      await repo.finishRunCase(run.id, 1, result('fail', run.id));
      await repo.finishRunCase(run.id, 2, result('error', run.id));
      await repo.completeRun(
        run.id,
        {
          metrics: { recall: 0.5, precision: null, citation_accuracy: 1, invalid_citations: 2, unexpected_findings: 1 },
          costUsd: null,
          costPartial: false,
        },
        new Date(Date.now() + 1000),
      );
      const detail = await repo.getRun(ws, run.id);
      expect(detail).toMatchObject({
        status: 'completed',
        finished_count: 3,
        passed_count: 1,
        failed_count: 1,
        error_count: 1,
        cost_usd: null,
        metrics: { recall: 0.5, precision: null, citation_accuracy: 1, invalid_citations: 2 },
      });
      expect(detail?.duration_ms).toBeGreaterThanOrEqual(0);
      expect(detail?.results.map((r) => r.status)).toEqual(['pass', 'fail', 'error']);
      expect(await repo.activeRun(ws, agent)).toBeUndefined();
      expect((await repo.latestCompletedRuns(ws, agent, 2)).map((r) => r.id)).toEqual([run.id]);
      expect(await repo.getRun(otherWs, run.id)).toBeUndefined();
      await expect(startRun(agent, 1)).resolves.toBeDefined();
    });

    it('failRun marks a running run failed with the reason', async () => {
      const agent = await newAgent();
      const run = await startRun(agent, 1);
      await repo.failRun(run.id, 'boom', new Date());
      const detail = await repo.getRun(ws, run.id);
      expect(detail).toMatchObject({ status: 'failed', failure_reason: 'boom' });
    });

    it('failRunningRuns marks every running run failed with server_restart (AC-86)', async () => {
      const a1 = await newAgent();
      const a2 = await newAgent();
      const r1 = await startRun(a1, 1);
      const r2 = await startRun(a2, 1);
      const done = await startRun(await newAgent(), 1);
      await repo.completeRun(
        done.id,
        { metrics: { recall: null, precision: null, citation_accuracy: null, invalid_citations: 0, unexpected_findings: 0 }, costUsd: null, costPartial: false },
        new Date(),
      );
      const count = await repo.failRunningRuns(new Date());
      expect(count).toBeGreaterThanOrEqual(2);
      for (const id of [r1.id, r2.id]) {
        expect(await repo.getRun(ws, id)).toMatchObject({ status: 'failed', failure_reason: 'server_restart' });
        expect((await repo.getRun(ws, id))?.finished_at).not.toBeNull();
      }
      expect((await repo.getRun(ws, done.id))?.status).toBe('completed');
      expect(await repo.failRunningRuns(new Date())).toBe(0);
      await expect(startRun(a1, 1)).resolves.toBeDefined();
    });

    it('listRuns filters by since; dashboard reads return agents with cases, trend and recent runs', async () => {
      const agent = await newAgent();
      const run = await startRun(agent, 1);
      await repo.completeRun(
        run.id,
        { metrics: { recall: 1, precision: 1, citation_accuracy: 1, invalid_citations: 0, unexpected_findings: 0 }, costUsd: 0.5, costPartial: false },
        new Date(),
      );
      expect((await repo.listRuns(ws, agent, new Date(Date.now() - 86_400_000))).map((r) => r.id)).toEqual([run.id]);
      expect(await repo.listRuns(ws, agent, new Date(Date.now() + 86_400_000))).toEqual([]);

      const agents = await repo.dashboardAgents(ws);
      const card = agents.find((a) => a.id === agent);
      expect(card).toMatchObject({ casesTotal: 1 });
      expect(card?.latest?.id).toBe(run.id);
      expect(agents.every((a) => a.casesTotal > 0)).toBe(true);
      expect(await repo.dashboardAgents(otherWs)).toEqual([]);

      const trend = await repo.trend(ws, [agent], 10);
      expect(trend.get(agent)?.map((p) => p.run_id)).toEqual([run.id]);
      const recent = await repo.recentRuns(ws, 5);
      expect(recent.find((r) => r.id === run.id)?.agent_name).toMatch(/^agent-/);
      expect(await repo.recentRuns(otherWs, 5)).toEqual([]);
    });
  });

  describe('invalid jsonb degrades instead of throwing', () => {
    it('invalid expectations / last_result / snapshot / config read as empty or null', async () => {
      const agent = await newAgent();
      const c = await mk(agent, 'bad');
      await db
        .update(t.evalCases)
        .set({ expectations: [{ nope: 1 }], lastResult: { nope: 1 } })
        .where(eq(t.evalCases.id, c.id));
      const read = await repo.getCase(ws, agent, c.id);
      expect(read?.expectations).toEqual([]);
      expect(read?.last_result).toBeNull();

      const run = await repo.createRun(ws, {
        agentId: agent,
        config: config(),
        datasetVersion: 1,
        startedAt: new Date(),
        cases: [{ caseId: c.id, snapshot: { name: c.name, inputs: c.inputs, expectations: c.expectations } }],
      });
      await db.update(t.evalRuns).set({ configSnapshot: { nope: 1 } }).where(eq(t.evalRuns.id, run.id));
      await db
        .update(t.evalRunResults)
        .set({ caseSnapshot: { nope: 1 }, result: { nope: 1 } })
        .where(eq(t.evalRunResults.runId, run.id));
      const detail = await repo.getRun(ws, run.id);
      expect(detail?.config).toMatchObject({ config_version: 1, skills: null });
      expect(detail?.results[0]).toMatchObject({ case_name: '', result: null });
      expect((await repo.runCases(run.id))[0]?.snapshot).toBeNull();
    });
  });

  describe('findingDraftSource', () => {
    it('joins finding, review, PR and the stored patch inside the workspace', async () => {
      const fid = await newFinding({ patch: '@@ -1 +1 @@\n+hello' });
      const src = await repo.findingDraftSource(ws, fid);
      expect(src).toMatchObject({
        finding: { id: fid, file: 'src/a.ts', startLine: 3, endLine: 4, severity: 'warning', category: 'bug', title: 'F' },
        pr: { title: 'PR title', body: 'PR body' },
        patch: '@@ -1 +1 @@\n+hello',
      });
      expect(src?.finding.acceptedAt).toBeInstanceOf(Date);
      expect(src?.finding.dismissedAt).toBeNull();
      expect(typeof src?.agentId).toBe('string');
      expect(await repo.findingDraftSource(otherWs, fid)).toBeUndefined();
    });

    it('patch is null when the file has no stored patch', async () => {
      const fid = await newFinding({ patch: null });
      expect((await repo.findingDraftSource(ws, fid))?.patch).toBeNull();
    });
  });

  describe('skillVersions (D15)', () => {
    async function skill(workspaceId: string, name: string, version: number, enabled = true) {
      const [s] = await db
        .insert(t.skills)
        .values({ workspaceId, name, description: 'd', type: 'custom', source: 'manual', body: 'b', enabled, version })
        .returning();
      return s!.id;
    }

    it('returns current versions of linked, disabled and unlinked skills; omits deleted and foreign ids', async () => {
      const agent = await newAgent();
      const linked = await skill(ws, `linked-${++seq}`, 3);
      const disabled = await skill(ws, `disabled-${++seq}`, 2, false);
      const unlinked = await skill(ws, `unlinked-${++seq}`, 5);
      const deleted = await skill(ws, `deleted-${++seq}`, 1);
      const foreign = await skill(otherWs, `foreign-${++seq}`, 9);
      await db.insert(t.agentSkills).values([
        { agentId: agent, skillId: linked, order: 0, enabled: true },
        { agentId: agent, skillId: disabled, order: 1, enabled: false },
      ]);
      await db.delete(t.skills).where(eq(t.skills.id, deleted));

      const rows = await repo.skillVersions(ws, [linked, disabled, unlinked, deleted, foreign]);
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(linked)?.version).toBe(3);
      expect(byId.get(disabled)?.version).toBe(2);
      expect(byId.get(unlinked)?.version).toBe(5);
      expect(byId.has(deleted)).toBe(false);
      expect(byId.has(foreign)).toBe(false);
      expect(rows).toHaveLength(3);
      expect(await repo.skillVersions(ws, [])).toEqual([]);
    });
  });
});
