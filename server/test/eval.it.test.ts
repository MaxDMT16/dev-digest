import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { addCase, caseBody, createAgent, diffFor, reviewOf } from './helpers/eval.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

d('eval cases, drafts, isolation (integration)', () => {
  let pg: PgFixture;
  let ws: string;
  let llm: ScriptedLLMProvider;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
    llm = new ScriptedLLMProvider(() => reviewOf([{ file: 'src/a.ts', line: 11 }]));
    app = await buildApp({ config: config(), db: pg.handle.db, overrides: { llm: { openrouter: llm } } });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  const db = () => pg.handle.db;
  const version = async (agentId: string) =>
    (await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-cases` })).json().dataset_version as number;

  async function newFinding(
    over: { agentId?: string | null; accepted?: Date | null; dismissed?: Date | null; patch?: string | null; workspaceId?: string } = {},
  ) {
    const workspaceId = over.workspaceId ?? ws;
    const n = ++seq;
    const [repo] = await db()
      .insert(t.repos)
      .values({ workspaceId, owner: 'o', name: `er${n}`, fullName: `o/er${n}` })
      .returning();
    const [pr] = await db()
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: n,
        title: 'PR title',
        author: 'a',
        branch: 'b',
        base: 'main',
        headSha: 'abc',
        body: 'PR body',
      })
      .returning();
    if (over.patch !== null) {
      await db().insert(t.prFiles).values({ prId: pr!.id, path: 'src/a.ts', patch: over.patch ?? '@@ -10,3 +10,4 @@\n a\n+b\n c' });
    }
    const [review] = await db()
      .insert(t.reviews)
      .values({ workspaceId, prId: pr!.id, agentId: over.agentId ?? null, kind: 'review' })
      .returning();
    const [f] = await db()
      .insert(t.findings)
      .values({
        reviewId: review!.id,
        file: 'src/a.ts',
        startLine: 11,
        endLine: 11,
        severity: 'WARNING',
        category: 'bug',
        title: 'Finding title',
        rationale: 'r',
        confidence: 0.9,
        acceptedAt: over.accepted ?? null,
        dismissedAt: over.dismissed ?? null,
      })
      .returning();
    return f!.id;
  }

  it('creates, reads, updates, confirms and deletes a case with dataset version bumps (AC-3..AC-5, AC-24)', async () => {
    const agent = await createAgent(app, `cases-${++seq}`);
    expect(await version(agent.id)).toBe(0);

    const created = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases`, payload: caseBody('one') });
    expect(created.statusCode).toBe(201);
    const c1 = created.json();
    expect(c1).toMatchObject({ name: 'one', draft: false, last_result: null, source_finding_id: null });
    expect(await version(agent.id)).toBe(1);

    const draft = await addCase(app, agent.id, caseBody('drafty', 'src/a.ts', [], { draft: true }));
    expect(draft.draft).toBe(true);
    expect(await version(agent.id)).toBe(1); // adding a draft: no bump

    const upd = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/eval-cases/${draft.id}`,
      payload: { name: 'drafty2', inputs: caseBody('x').inputs, expectations: [] },
    });
    expect(upd.statusCode).toBe(200);
    expect(await version(agent.id)).toBe(1); // editing a draft: no bump

    const confirmed = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases/${draft.id}/confirm` });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().draft).toBe(false);
    expect(await version(agent.id)).toBe(2);

    const edit = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/eval-cases/${c1.id}`,
      payload: { name: 'one-b', inputs: caseBody('x').inputs, expectations: c1.expectations },
    });
    expect(edit.json().name).toBe('one-b');
    expect(await version(agent.id)).toBe(3);

    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases/${c1.id}` })).statusCode).toBe(200);
    const del = await app.inject({ method: 'DELETE', url: `/agents/${agent.id}/eval-cases/${c1.id}` });
    expect(del.statusCode).toBe(204);
    expect(await version(agent.id)).toBe(4);
    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases/${c1.id}` })).statusCode).toBe(404);
  });

  it('rejects duplicates and invalid input with the standard error shape (AC-15, AC-16, AC-52)', async () => {
    const agent = await createAgent(app, `codes-${++seq}`);
    await addCase(app, agent.id, caseBody('dup'));
    const dup = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases`, payload: caseBody('dup') });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('eval_case_name_taken');

    const noHunk = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { ...caseBody('nohunk'), inputs: { diff: '@@ -1 +1 @@\n+x', files: [], pr_title: '', pr_description: '' } },
    });
    expect(noHunk.statusCode).toBe(422);
    expect(noHunk.json().error.code).toBe('eval_invalid_diff');

    const blank = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { ...caseBody('blank'), inputs: { diff: '  ', files: [], pr_title: '', pr_description: '' } },
    });
    expect(blank.statusCode).toBe(422);
    expect(blank.json().error.code).toBe('validation_error');

    const badId = await app.inject({ method: 'GET', url: `/agents/not-a-uuid/eval-cases` });
    expect(badId.statusCode).toBe(422);

    const noFinding = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: caseBody('nf', 'src/a.ts', [], { source_finding_id: crypto.randomUUID() }),
    });
    expect(noFinding.statusCode).toBe(404);
  });

  it('builds a draft from a finding without writing anything (AC-3, AC-4, AC-5, AC-87, D12)', async () => {
    const agent = await createAgent(app, `draft-${++seq}`);
    const accepted = await newFinding({ agentId: agent.id, accepted: new Date() });
    const before = await db().select().from(t.evalCases);
    const beforeDs = await db().select().from(t.evalDatasets);

    const res = await app.inject({ method: 'GET', url: `/findings/${accepted}/eval-case-draft` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.agent).toEqual({ id: agent.id, name: expect.any(String) });
    expect(body.existing_case).toBeNull();
    expect(body.missing_patch).toBe(false);
    expect(body.draft).toMatchObject({ draft: false, source_finding_id: accepted });
    expect(body.draft.expectations[0]).toMatchObject({ kind: 'must_find', file: 'src/a.ts', start_line: 11 });
    expect(body.draft.inputs.diff.startsWith('diff --git a/src/a.ts b/src/a.ts')).toBe(true);
    expect(body.draft.inputs.pr_title).toBe('PR title');

    expect(await db().select().from(t.evalCases)).toHaveLength(before.length);
    expect(await db().select().from(t.evalDatasets)).toHaveLength(beforeDs.length);

    const dismissed = await newFinding({ agentId: agent.id, dismissed: new Date(), patch: null });
    const d2 = (await app.inject({ method: 'GET', url: `/findings/${dismissed}/eval-case-draft` })).json();
    expect(d2.draft).toMatchObject({ draft: true });
    expect(d2.draft.expectations[0].kind).toBe('must_not_flag');
    expect(d2.missing_patch).toBe(true);

    const both = await newFinding({ agentId: agent.id, accepted: new Date(1000), dismissed: new Date(2000) });
    expect((await app.inject({ method: 'GET', url: `/findings/${both}/eval-case-draft` })).json().draft.expectations[0].kind).toBe(
      'must_not_flag',
    );

    const neither = await newFinding({ agentId: agent.id });
    const nj = await app.inject({ method: 'GET', url: `/findings/${neither}/eval-case-draft` });
    expect(nj.statusCode).toBe(422);
    expect(nj.json().error.code).toBe('eval_finding_not_judged');

    // A1: no agent / unknown agent.
    for (const agentId of [null, crypto.randomUUID()]) {
      const f = await newFinding({ agentId, accepted: new Date() });
      const r = await app.inject({ method: 'GET', url: `/findings/${f}/eval-case-draft` });
      expect(r.statusCode).toBe(422);
      expect(r.json().error.code).toBe('eval_agent_unknown');
    }

    // After saving the draft, the endpoint reports the existing case (AC-8) and a second save conflicts.
    const saved = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { ...body.draft, source_finding_id: accepted },
    });
    expect(saved.statusCode).toBe(201);
    const again = (await app.inject({ method: 'GET', url: `/findings/${accepted}/eval-case-draft` })).json();
    expect(again.existing_case.id).toBe(saved.json().id);
    const second = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: { ...body.draft, name: 'other name', source_finding_id: accepted },
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('eval_case_exists_for_finding');
  });

  it('single-case run on a draft stores last_result, keeps the dataset version, makes no run row (AC-19, AC-21, AC-22, AC-88)', async () => {
    const agent = await createAgent(app, `single-${++seq}`);
    const confirmed = await addCase(app, agent.id, caseBody('conf'));
    const draft = await addCase(app, agent.id, caseBody('dr', 'src/a.ts', [], { draft: true }));
    const v = await version(agent.id);
    const calls = llm.calls.length;

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases/${draft.id}/run` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ run_id: null, status: 'fail' }); // empty expectations, one finding returned
    expect(llm.calls.length).toBe(calls + 1);
    expect(llm.calls.at(-1)!.maxRetries).toBe(0);

    const stored = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases/${draft.id}` })).json();
    expect(stored.last_result).toMatchObject({ status: 'fail', run_id: null });
    expect(await version(agent.id)).toBe(v);
    expect(await db().select().from(t.evalRuns).where(eq(t.evalRuns.agentId, agent.id))).toHaveLength(0);

    const ok = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases/${confirmed.id}/run` });
    expect(ok.json().status).toBe('pass');
  });

  it('answers 404 on every route for a foreign workspace and never calls the provider (AC-51)', async () => {
    const [other] = await db().insert(t.workspaces).values({ name: `other-${++seq}` }).returning();
    const [foreign] = await db()
      .insert(t.agents)
      .values({ workspaceId: other!.id, name: 'foreign', provider: 'openrouter', model: 'm', systemPrompt: 'p' })
      .returning();
    const fid = foreign!.id;
    const [fcase] = await db()
      .insert(t.evalCases)
      .values({ workspaceId: other!.id, agentId: fid, name: 'fc', draft: false, inputDiff: diffFor('src/a.ts') })
      .returning();
    const [frun] = await db()
      .insert(t.evalRuns)
      .values({
        workspaceId: other!.id,
        agentId: fid,
        status: 'completed',
        configSnapshot: { config_version: 1, provider: 'openrouter', model: 'm', system_prompt: 'p', skills: null },
        configVersion: 1,
        datasetVersion: 1,
        provider: 'openrouter',
        model: 'm',
        caseCount: 0,
      })
      .returning();
    const foreignFinding = await newFinding({ workspaceId: other!.id, agentId: fid, accepted: new Date() });
    const calls = llm.calls.length;
    const casesBefore = (await db().select().from(t.evalCases)).length;
    const runsBefore = (await db().select().from(t.evalRuns)).length;

    const requests: Array<[string, string, unknown?]> = [
      ['GET', `/agents/${fid}/eval-cases`],
      ['POST', `/agents/${fid}/eval-cases`, caseBody('x')],
      ['GET', `/agents/${fid}/eval-cases/${fcase!.id}`],
      ['PUT', `/agents/${fid}/eval-cases/${fcase!.id}`, { name: 'x', inputs: caseBody('x').inputs, expectations: [] }],
      ['DELETE', `/agents/${fid}/eval-cases/${fcase!.id}`],
      ['POST', `/agents/${fid}/eval-cases/${fcase!.id}/confirm`],
      ['POST', `/agents/${fid}/eval-cases/${fcase!.id}/run`],
      ['GET', `/findings/${foreignFinding}/eval-case-draft`],
      ['POST', `/agents/${fid}/eval-runs`],
      ['GET', `/agents/${fid}/eval-runs/compare?a=${frun!.id}&b=${frun!.id}`],
      ['GET', `/agents/${fid}/eval-runs/${frun!.id}`],
      ['POST', `/agents/${fid}/eval-runs/${frun!.id}/promote`],
      ['GET', `/agents/${fid}/eval-summary`],
    ];
    for (const [method, url, payload] of requests) {
      const res = await app.inject({ method: method as 'GET', url, ...(payload ? { payload: payload as object } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    // A run of the right agent addressed through another agent of this workspace is also a 404.
    const mine = await createAgent(app, `mine-${++seq}`);
    expect((await app.inject({ method: 'GET', url: `/agents/${mine.id}/eval-runs/${frun!.id}` })).statusCode).toBe(404);
    expect(llm.calls.length).toBe(calls);
    expect((await db().select().from(t.evalCases)).length).toBe(casesBefore);
    expect((await db().select().from(t.evalRuns)).length).toBe(runsBefore);

    // The foreign workspace's cases and runs never leak into the dashboard.
    const dash = (await app.inject({ method: 'GET', url: '/eval/dashboard' })).json();
    expect(dash.agents.find((a: { agent_id: string }) => a.agent_id === fid)).toBeUndefined();
    expect(dash.recent_runs.find((r: { id: string }) => r.id === frun!.id)).toBeUndefined();
  });

  it('rejects an oversized body with 413 and stores nothing; other errors keep the parent shape (AC-26)', async () => {
    const agent = await createAgent(app, `big-${++seq}`);
    const huge = 'x'.repeat(1_100_000);
    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ ...caseBody('big'), inputs: { diff: huge, files: [], pr_title: '', pr_description: '' } }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('payload_too_large');
    expect(res.json().error.message).toMatch(/1 MB/);
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, agent.id))).toHaveLength(0);

    // Parent handler behaviour is unchanged for other errors.
    const validation = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases`, payload: { name: '' } });
    expect(validation.statusCode).toBe(422);
    expect(validation.json().error.code).toBe('validation_error');
    expect(validation.json().error.details).toBeDefined();
    const nf = await app.inject({ method: 'GET', url: `/agents/${crypto.randomUUID()}/eval-cases` });
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('not_found');
    const conflict = await addCase(app, agent.id, caseBody('c1'));
    const dup = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases`, payload: caseBody('c1') });
    expect(dup.statusCode).toBe(409);
    expect(conflict.name).toBe('c1');
  });
});
