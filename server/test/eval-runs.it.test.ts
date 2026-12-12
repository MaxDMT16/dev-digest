import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { addCase, caseBody, createAgent, GatedLLM, reviewOf, waitForEvalRun } from './helpers/eval.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockSecretsProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

type App = Awaited<ReturnType<typeof buildApp>>;

d('eval runs, compare, promote, summary, dashboard (integration)', () => {
  let pg: PgFixture;
  let ws: string;
  let llm: ScriptedLLMProvider;
  let app: App;
  let seq = 0;
  const db = () => pg.handle.db;
  const hit = () => reviewOf([{ file: 'src/a.ts', line: 11 }]);

  beforeAll(async () => {
    pg = await startPg();
    await seed(db());
    ws = (await db().select().from(t.workspaces))[0]!.id;
    llm = new ScriptedLLMProvider(hit);
    app = await buildApp({ config: config(), db: db(), overrides: { llm: { openrouter: llm } } });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  const start = (a: App, agentId: string) => a.inject({ method: 'POST', url: `/agents/${agentId}/eval-runs` });
  async function runToEnd(agentId: string, a: App = app) {
    const res = await start(a, agentId);
    expect(res.statusCode).toBe(202);
    return waitForEvalRun(a, agentId, res.json().id);
  }
  async function agentWithCases(n = 2, over: Record<string, unknown> = {}) {
    const agent = await createAgent(app, `ag-${++seq}`, over);
    for (let i = 0; i < n; i++) {
      await addCase(app, agent.id, caseBody(`case-${i}`, i === 0 ? 'src/a.ts' : 'src/b.ts', [
        { kind: 'must_find', file: i === 0 ? 'src/a.ts' : 'src/b.ts', start_line: 11, end_line: 11 },
      ]));
    }
    return agent;
  }
  async function insertRun(agentId: string, over: Partial<typeof t.evalRuns.$inferInsert> = {}) {
    const [r] = await db()
      .insert(t.evalRuns)
      .values({
        workspaceId: ws,
        agentId,
        status: 'completed',
        configSnapshot: { config_version: 1, provider: 'openrouter', model: 'm-1', system_prompt: 'Review.', skills: [] },
        configVersion: 1,
        datasetVersion: 1,
        provider: 'openrouter',
        model: 'm-1',
        caseCount: 2,
        finishedCount: 2,
        finishedAt: new Date(),
        ...over,
      })
      .returning();
    return r!;
  }

  it('starts, polls and completes a run with every AC-41 field; drafts are excluded (AC-39..AC-43, AC-47..AC-50)', async () => {
    const agent = await agentWithCases(2);
    await addCase(app, agent.id, caseBody('draft-one', 'src/a.ts', [], { draft: true }));
    const calls = llm.calls.length;
    const res = await start(app, agent.id);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: 'running', case_count: 2, finished_count: 0, dataset_version: 2 });

    const run = await waitForEvalRun(app, agent.id, res.json().id);
    expect(run.status).toBe('completed');
    expect(llm.calls.length - calls).toBe(2); // one model call per confirmed case
    expect(llm.calls.slice(calls).every((c) => c.maxRetries === 0)).toBe(true);
    expect(run).toMatchObject({
      case_count: 2,
      finished_count: 2,
      passed_count: 1,
      failed_count: 1,
      error_count: 0,
      dataset_version: 2,
      config_version: 1,
      provider: 'openrouter',
      model: 'm-1',
      cost_partial: false,
      failure_reason: null,
      config: { system_prompt: 'Review.', skills: [] },
    });
    expect(run.cost_usd).toBeCloseTo(0.002);
    expect(run.metrics.recall).toBeCloseTo(0.5);
    expect(run.metrics.precision).toBe(1);
    expect(typeof run.started_at).toBe('string');
    expect(typeof run.finished_at).toBe('string');
    expect(run.duration_ms).toBeGreaterThanOrEqual(0);
    expect(run.results.map((r: { status: string }) => r.status)).toEqual(['pass', 'fail']);
    expect(run.results[0]).toMatchObject({ position: 0, case_name: 'case-0', result: { run_id: run.id } });

    // AC-56: the last result lands on the case.
    const list = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json();
    const c0 = list.cases.find((c: { name: string }) => c.name === 'case-0');
    expect(c0.last_result).toMatchObject({ status: 'pass', run_id: run.id });
  });

  it('refuses a run with no cases or more than 20, without a model call (AC-44, AC-45)', async () => {
    const empty = await createAgent(app, `empty-${++seq}`);
    const calls = llm.calls.length;
    const none = await start(app, empty.id);
    expect(none.statusCode).toBe(422);
    expect(none.json().error.code).toBe('eval_no_cases');

    const many = await createAgent(app, `many-${++seq}`);
    for (let i = 0; i < 21; i++) await addCase(app, many.id, caseBody(`c${i}`));
    const tooMany = await start(app, many.id);
    expect(tooMany.statusCode).toBe(422);
    expect(tooMany.json().error).toMatchObject({ code: 'eval_too_many_cases', details: { max: 20, confirmed: 21 } });
    expect(llm.calls.length).toBe(calls);
    expect(await db().select().from(t.evalRuns).where(eq(t.evalRuns.agentId, many.id))).toHaveLength(0);
  });

  it('answers 409 while a run is active and keeps results frozen when cases change (AC-15, AC-40, AC-46, AC-58)', async () => {
    const gated = new GatedLLM(hit);
    const a2 = await buildApp({ config: config(), db: db(), overrides: { llm: { openrouter: gated } } });
    const agent = await agentWithCases(3);
    const res = await start(a2, agent.id);
    expect(res.statusCode).toBe(202);
    const runId = res.json().id as string;

    const second = await start(a2, agent.id);
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('eval_run_in_progress');
    const cases = (await a2.inject({ method: 'GET', url: `/agents/${agent.id}/eval-cases` })).json().cases;
    const single = await a2.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases/${cases[0].id}/run` });
    expect(single.statusCode).toBe(409);
    expect(single.json().error.code).toBe('eval_run_in_progress');
    const active = (await a2.inject({ method: 'GET', url: `/agents/${agent.id}/eval-summary` })).json();
    expect(active.active_run.id).toBe(runId);

    // Edit case 2 and delete case 3 while the run is blocked.
    await a2.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/eval-cases/${cases[1].id}`,
      payload: { name: 'renamed', inputs: caseBody('x', 'src/zzz.ts').inputs, expectations: [] },
    });
    await a2.inject({ method: 'DELETE', url: `/agents/${agent.id}/eval-cases/${cases[2].id}` });
    gated.release();
    const run = await waitForEvalRun(a2, agent.id, runId);
    expect(run.status).toBe('completed');
    expect(run.case_count).toBe(3);
    expect(run.results.map((r: { case_name: string }) => r.case_name)).toEqual(['case-0', 'case-1', 'case-2']);
    expect(run.results[2].case_id).toBeNull(); // deleted case stays readable (AC-25)
    expect(run.results[1].result.expected_count).toBe(1); // frozen expectations, not the edited ones
    await a2.close();
  });

  it('records a failing case as error, continues, and marks cost partial (AC-47, AC-48, AC-50)', async () => {
    const flaky = new ScriptedLLMProvider(
      (_req, i) => (i === 0 ? new Error('boom') : hit()),
      { costUsd: (i) => (i === 2 ? null : 0.002) },
    );
    const a2 = await buildApp({ config: config(), db: db(), overrides: { llm: { openrouter: flaky } } });
    const agent = await agentWithCases(3);
    const run = await runToEnd(agent.id, a2);
    expect(run.status).toBe('completed');
    expect(run).toMatchObject({ error_count: 1, finished_count: 3, cost_partial: true });
    expect(run.cost_usd).toBeCloseTo(0.002);
    expect(run.results[0]).toMatchObject({ status: 'error', result: { error_reason: 'provider_error: boom', cost_usd: null } });
    expect(flaky.calls).toHaveLength(3); // no retry
    await a2.close();
  });

  it('fails with config_error before writing anything when the key is missing', async () => {
    const a2 = await buildApp({ config: config(), db: db(), overrides: { secrets: new MockSecretsProvider({}) } });
    const agent = await createAgent(a2, `nokey-${++seq}`, { provider: 'openai', model: 'gpt-4o-mini' });
    await addCase(a2, agent.id, caseBody('c'));
    const res = await start(a2, agent.id);
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('config_error');
    expect(await db().select().from(t.evalRuns).where(eq(t.evalRuns.agentId, agent.id))).toHaveLength(0);
    await a2.close();
  });

  it('compares two runs, ordered old/new, with config diffs and promotes (AC-71..AC-75, AC-89, AC-90)', async () => {
    const agent = await agentWithCases(1);
    const skill = (
      await app.inject({
        method: 'POST',
        url: '/skills',
        payload: { name: `cmp-skill-${++seq}`, description: 'd', type: 'custom', body: 'be careful' },
      })
    ).json();
    const run1 = await runToEnd(agent.id);
    // Change prompt + model, link a skill, add a case (dataset version changes).
    await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { system_prompt: 'Review harder.', model: 'm-2' } });
    await app.inject({ method: 'PUT', url: `/agents/${agent.id}/skills`, payload: { items: [{ skill_id: skill.id, enabled: true }] } });
    await addCase(app, agent.id, caseBody('extra', 'src/b.ts'));
    const run2 = await runToEnd(agent.id);

    // The query order (a, b) does not matter.
    const cmp = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs/compare?a=${run2.id}&b=${run1.id}` })).json();
    expect(cmp.old.run.id).toBe(run1.id);
    expect(cmp.new.run.id).toBe(run2.id);
    expect(cmp.model_changed).toBe(true);
    expect(cmp.provider_changed).toBe(false);
    expect(cmp.dataset_mismatch).toBe(true);
    expect(cmp.skill_changes).toEqual([
      { id: skill.id, name: skill.name, change: 'added', old_version: null, new_version: 1 },
    ]);
    expect(cmp.old.config.system_prompt).toBe('Review.');
    expect(cmp.new.config.system_prompt).toBe('Review harder.');
    expect(cmp.promote).toMatchObject({ run_id: run2.id, is_current_config: true, skills_recorded: true, skill_drift: [] });
    expect(cmp.deltas.cost_usd).toBeCloseTo(0.001);

    // Promote of the current config is refused (AC-90).
    const same = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs/${run2.id}/promote` });
    expect(same.statusCode).toBe(409);
    expect(same.json().error.code).toBe('eval_already_current');

    // Promote the OLD run: new agent version N+1 with its prompt and model (AC-75); skills reset to the snapshot's.
    const before = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/versions` })).json();
    const latestVersion = Math.max(...before.map((v: { version: number }) => v.version));
    const promoted = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs/${run1.id}/promote` });
    expect(promoted.statusCode).toBe(200);
    expect(promoted.json()).toMatchObject({ agent_id: agent.id, version: latestVersion + 1, skills_kept_current: false, skipped_skills: [] });
    const after = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/versions` })).json();
    expect(after[0]).toMatchObject({ version: latestVersion + 1, config: { model: 'm-1', system_prompt: 'Review.' } });
    expect(after).toHaveLength(before.length + 1); // history untouched
    const links = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/skills` })).json();
    expect(links.find((l: { skill_id?: string; id?: string }) => (l.skill_id ?? l.id) === skill.id)).toMatchObject({ enabled: false });

    // Now run1 matches the current config, so promoting it again is a 409.
    const again = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs/${run1.id}/promote` });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('eval_already_current');
    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs/compare?a=${run1.id}&b=${run2.id}` })).json().promote.is_current_config).toBe(false);
  });

  it('lists skill drift on promote when a skill changed or was deleted (D15)', async () => {
    const agent = await agentWithCases(1);
    const mk = async (label: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/skills',
          payload: { name: `drift-${label}-${++seq}`, description: 'd', type: 'custom', body: 'v1 body' },
        })
      ).json();
    const s1 = await mk('a');
    const s2 = await mk('b');
    await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/skills`,
      payload: { items: [{ skill_id: s1.id, enabled: true }, { skill_id: s2.id, enabled: true }] },
    });
    const run = await runToEnd(agent.id);
    expect(run.config.skills.map((s: { id: string }) => s.id)).toEqual([s1.id, s2.id]);
    const compareSelf = async (id: string) =>
      (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs/compare?a=${id}&b=${id}` })).json();
    expect((await compareSelf(run.id)).promote.skill_drift).toEqual([]);

    const edit = await app.inject({ method: 'PUT', url: `/skills/${s1.id}`, payload: { body: 'v2 body' } });
    expect(edit.json().version).toBe(2);
    expect((await app.inject({ method: 'DELETE', url: `/skills/${s2.id}` })).statusCode).toBeLessThan(300);

    const drift = (await compareSelf(run.id)).promote.skill_drift;
    expect(drift).toEqual([
      { id: s1.id, name: s1.name, run_version: 1, current_version: 2 },
      { id: s2.id, name: s2.name, run_version: 1, current_version: null },
    ]);

    // Promote names the skipped (deleted) skill (A6).
    await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { system_prompt: 'changed' } });
    const promoted = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs/${run.id}/promote` });
    expect(promoted.statusCode).toBe(200);
    expect(promoted.json().skipped_skills).toEqual([s2.id]);

    // A snapshot without recorded skills has no drift, keeps links, and says so (AC-91).
    const legacy = await insertRun(agent.id, {
      configSnapshot: { config_version: 1, provider: 'openrouter', model: 'm-9', system_prompt: 'old', skills: null },
    });
    const c = await compareSelf(legacy.id);
    expect(c.promote).toMatchObject({ skills_recorded: false, skill_drift: [] });
    expect(c.skill_changes).toBeNull();
    const linksBefore = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/skills` })).json();
    const p = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs/${legacy.id}/promote` });
    expect(p.statusCode).toBe(200);
    expect(p.json().skills_kept_current).toBe(true);
    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}/skills` })).json()).toEqual(linksBefore);

    // Only completed runs can be promoted.
    const other = await createAgent(app, `run-${++seq}`);
    const running = await insertRun(other.id, { status: 'running', finishedAt: null });
    const np = await app.inject({ method: 'POST', url: `/agents/${other.id}/eval-runs/${running.id}/promote` });
    expect(np.statusCode).toBe(409);
    expect(np.json().error.code).toBe('eval_run_not_completed');
  });

  it('summarises with a days filter, deltas and regressions (AC-54, AC-67, AC-69, AC-70)', async () => {
    const agent = await agentWithCases(2);
    const day = 86_400_000;
    const metrics = (recall: number | null) => ({ recall, precision: 0.9, citationAccuracy: 1 });
    await insertRun(agent.id, { startedAt: new Date(Date.now() - 40 * day), ...metrics(1), datasetVersion: 2 });
    await insertRun(agent.id, { startedAt: new Date(Date.now() - 10 * day), ...metrics(0.9), datasetVersion: 2 });
    const latest = await insertRun(agent.id, { startedAt: new Date(Date.now() - 1 * day), ...metrics(0.5), datasetVersion: 2, costUsd: 0.05 });

    const get = async (q = '') => app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-summary${q}` });
    const s30 = (await get()).json();
    expect(s30.runs).toHaveLength(2); // default 30 days excludes the 40-day-old run
    expect(s30.runs[0].id).toBe(latest.id); // newest first
    expect(s30.latest.id).toBe(latest.id);
    expect(s30.previous.metrics.recall).toBeCloseTo(0.9);
    expect(s30.deltas.recall).toBeCloseTo(-0.4);
    expect(s30.deltas.precision).toBeCloseTo(0);
    expect(s30.regressions).toEqual([{ metric: 'recall', drop_pp: 40 }]);
    expect(s30).toMatchObject({ cases_total: 2, confirmed_cases: 2, dataset_version: 2, estimated_cost_usd: 0.05, active_run: null });
    expect((await get('?days=7')).json().runs).toHaveLength(1);
    expect((await get('?days=90')).json().runs).toHaveLength(3);
    expect((await get('?days=5')).statusCode).toBe(422);

    // Different dataset versions: no regression (AC-70).
    const other = await agentWithCases(1);
    await insertRun(other.id, { startedAt: new Date(Date.now() - 2 * day), ...metrics(1), datasetVersion: 1 });
    await insertRun(other.id, { startedAt: new Date(Date.now() - 1 * day), ...metrics(0.1), datasetVersion: 2 });
    const so = (await app.inject({ method: 'GET', url: `/agents/${other.id}/eval-summary` })).json();
    expect(so.regressions).toEqual([]);
    expect(so.deltas.recall).toBeCloseTo(-0.9);

    // An agent with no runs.
    const fresh = await agentWithCases(1);
    const sf = (await app.inject({ method: 'GET', url: `/agents/${fresh.id}/eval-summary` })).json();
    expect(sf).toMatchObject({ latest: null, previous: null, deltas: null, regressions: [], estimated_cost_usd: null, runs: [] });
  });

  it('builds dashboard cards only for agents with cases and lists recent runs newest first (AC-61, AC-62, AC-64)', async () => {
    const withRun = await agentWithCases(1);
    const noCases = await createAgent(app, `nocases-${++seq}`);
    const r1 = await insertRun(withRun.id, { startedAt: new Date(Date.now() - 5000), recall: 0.5 });
    const r2 = await insertRun(withRun.id, { startedAt: new Date(Date.now() - 1000), recall: 0.7 });
    const dash = (await app.inject({ method: 'GET', url: '/eval/dashboard' })).json();
    const ids = dash.agents.map((a: { agent_id: string }) => a.agent_id);
    expect(ids).toContain(withRun.id);
    expect(ids).not.toContain(noCases.id);
    const card = dash.agents.find((a: { agent_id: string }) => a.agent_id === withRun.id);
    expect(card.latest.id).toBe(r2.id);
    expect(card.trend.map((p: { run_id: string }) => p.run_id)).toEqual([r1.id, r2.id]); // oldest first
    // The seeded Security Reviewer has cases but no run: "never run" card.
    const sec = dash.agents.find((a: { name: string }) => a.name === 'Security Reviewer');
    expect(sec).toMatchObject({ latest: null, trend: [] });
    expect(sec.cases_total).toBeGreaterThanOrEqual(8);
    const times = dash.recent_runs.map((r: { started_at: string }) => Date.parse(r.started_at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(dash.recent_runs[0].agent_name).toBeDefined();
    expect(dash.recent_runs.length).toBeLessThanOrEqual(20);
  });

  it('runs the seeded Security Reviewer dataset through the injected provider (AC-77)', async () => {
    const agents = (await app.inject({ method: 'GET', url: '/agents' })).json();
    const sec = agents.find((a: { name: string }) => a.name === 'Security Reviewer');
    const calls = llm.calls.length;
    const run = await runToEnd(sec.id);
    expect(run.status).toBe('completed');
    expect(llm.calls.length - calls).toBe(run.case_count);
    expect(run.config.skills).not.toBeNull();
  });

  it('reaps running runs on boot so a new run can start (AC-86)', async () => {
    const agent = await agentWithCases(1);
    const stuck = await insertRun(agent.id, { status: 'running', finishedAt: null });
    expect((await start(app, agent.id)).statusCode).toBe(409);

    const a2 = await buildApp({ config: config(), db: db(), overrides: { llm: { openrouter: llm } } });
    const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, stuck.id));
    expect(row).toMatchObject({ status: 'failed', failureReason: 'server_restart' });
    expect(row!.finishedAt).not.toBeNull();
    const run = await runToEnd(agent.id, a2);
    expect(run.status).toBe('completed');
    await a2.close();
  });
});
