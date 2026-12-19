// Covers (SPEC-04 trace additions, integration against real Postgres):
// - a done run's trace lists one model_calls entry per model call with tokens, cost and measured ms (AC-71, AC-73)
// - prompt_block_tokens are estimates labelled `utf8_bytes_div_4`, derived from the assembled prompt (AC-72)
// - grounding_rejected lists the findings grounding dropped, with the reason (AC-71)
// - map-reduce: one call per file in order; tool_calls[i].ms equals the measured call ms (AC-73)
// - a failure on the 2nd call keeps the 1st call in model_calls; no block estimates on the failure path (AC-91)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';
import {
  DIFF_TWO,
  insertAgent,
  makeApp,
  reviewWith,
  setupPr,
  waitMultiFinished,
} from './helpers/multi-agent.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const bytesDiv4 = (s: string) => Math.ceil(new TextEncoder().encode(s).length / 4);

d('multi-agent run traces (Testcontainers pg)', () => {
  let pg: PgFixture;
  let ws: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;
  const name = (p: string) => `${p}-${Date.now().toString(36)}${seq++}`;

  /** Start a 2-agent multi-run and return the trace of `traced` once finished. */
  async function runAndTrace(
    llm: ScriptedLLMProvider,
    opts: { strategy: 'single-pass' | 'map-reduce'; secondPrompt?: string },
  ) {
    const app = await makeApp(pg, llm, { diff: DIFF_TWO });
    const { pr } = await setupPr(db(), ws);
    const traced = await insertAgent(db(), ws, { name: name('Traced'), strategy: opts.strategy, systemPrompt: 'TRACED agent prompt' });
    const second = await insertAgent(db(), ws, { name: name('Second'), systemPrompt: opts.secondPrompt ?? 'SECOND' });
    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/multi-agent-runs`,
      payload: { agent_ids: [traced.id, second.id] },
    });
    expect(res.statusCode).toBe(201);
    const detail = await waitMultiFinished(app, res.json().multi_agent_run_id);
    const runId = res.json().runs.find((r: any) => r.agent_id === traced.id).run_id as string;
    const traceRes = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });
    expect(traceRes.statusCode).toBe(200);
    const result = { app, detail, trace: traceRes.json(), runId, traced };
    return result;
  }

  it('single-pass trace: per-call usage, block estimates and grounding rejections', async () => {
    const llm = new ScriptedLLMProvider(
      () =>
        reviewWith([
          { title: 'Grounded', file: 'src/config.ts', line: 11 },
          { title: 'Phantom line', file: 'src/config.ts', line: 999 },
          { title: 'Phantom file', file: 'src/nope.ts', line: 1 },
        ]),
      { costUsd: 0.002 },
    );
    const { app, trace, detail, traced } = await runAndTrace(llm, { strategy: 'single-pass' });

    // exactly one model call for this agent: label 'all files', usage from the provider
    expect(trace.model_calls).toHaveLength(1);
    const call = trace.model_calls[0];
    expect(call).toMatchObject({ label: 'all files', model: 'm-1', tokens_in: 10, tokens_out: 5, cost_usd: 0.002 });
    expect(Number.isInteger(call.ms)).toBe(true);
    expect(call.ms).toBeGreaterThanOrEqual(0);
    // measured ms is what the tool_calls row shows too (not an even split)
    expect(trace.tool_calls).toHaveLength(1);
    expect(trace.tool_calls[0].ms).toBe(call.ms);
    expect(trace.stats.tokens_in).toBe(10);
    expect(trace.stats.cost_usd).toBe(0.002);

    // block estimates: labelled as estimates, derived from the assembled prompt text
    const b = trace.prompt_block_tokens;
    expect(b.method).toBe('utf8_bytes_div_4');
    expect(b.system).toBe(bytesDiv4(trace.prompt_assembly.system));
    expect(b.user_total).toBe(bytesDiv4(trace.prompt_assembly.user));
    expect(b.system).toBeGreaterThan(0);
    expect(b.diff_and_task).toBeGreaterThan(0);
    expect(b.diff_and_task).toBeLessThanOrEqual(b.user_total);
    // blocks that were not part of this prompt are unknown (null), never 0
    expect(b.skills).toBeNull();
    expect(b.callers).toBeNull();
    expect(b.memory).toBeNull();

    // grounding dropped two findings: both listed with their reason
    expect(trace.grounding_rejected).toHaveLength(2);
    const phantom = trace.grounding_rejected.find((r: any) => r.title === 'Phantom line');
    expect(phantom).toMatchObject({ file: 'src/config.ts', start_line: 999, end_line: 999 });
    expect(phantom.reason).toEqual(expect.any(String));
    expect(phantom.reason.length).toBeGreaterThan(0);
    expect(trace.grounding_rejected.find((r: any) => r.title === 'Phantom file').file).toBe('src/nope.ts');
    // and the kept finding is only the grounded one
    expect(detail.agents.find((x: any) => x.agent_id === traced.id).findings).toHaveLength(1);
    await app.close();
  });

  it('map-reduce trace: one model call per file in order, each with its measured ms', async () => {
    const llm = new ScriptedLLMProvider(() => reviewWith([{}]));
    const { app, trace } = await runAndTrace(llm, { strategy: 'map-reduce' });

    expect(trace.model_calls.map((c: any) => c.label)).toEqual(['src/config.ts', 'src/other.ts']);
    for (const c of trace.model_calls) {
      expect(c).toMatchObject({ tokens_in: 10, tokens_out: 5, cost_usd: 0.001 });
    }
    expect(trace.tool_calls.map((c: any) => c.ms)).toEqual(trace.model_calls.map((c: any) => c.ms));
    expect(trace.stats.tokens_in).toBe(20);
    await app.close();
  });

  it('a throw on the 2nd model call keeps the 1st call in model_calls (failure path)', async () => {
    // The traced agent is the only one using map-reduce; the other agent has one call and
    // must not shift the script, so script by prompt and count the traced agent's calls.
    let tracedCalls = 0;
    const llm = new ScriptedLLMProvider((req) => {
      const sys = req.messages.find((m) => m.role === 'system')?.content as string;
      if (!sys.includes('TRACED')) return reviewWith([{}]);
      tracedCalls += 1;
      return tracedCalls === 2 ? new Error('second call exploded') : reviewWith([{}]);
    });
    const { app, trace, detail, traced } = await runAndTrace(llm, { strategy: 'map-reduce' });

    const run = detail.agents.find((x: any) => x.agent_id === traced.id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('second call exploded');
    // the completed call is listed, the failed one is not
    expect(trace.model_calls).toHaveLength(1);
    expect(trace.model_calls[0]).toMatchObject({ label: 'src/config.ts', tokens_in: 10, tokens_out: 5, cost_usd: 0.001 });
    // failure path writes no block estimates or rejection list ("—" in the UI)
    expect(trace.prompt_block_tokens ?? null).toBeNull();
    expect(trace.grounding_rejected ?? null).toBeNull();
    // run-level cost stays unknown (not 0, not the partial call cost)
    expect(run.cost_usd).toBeNull();
    await app.close();
  });
});
