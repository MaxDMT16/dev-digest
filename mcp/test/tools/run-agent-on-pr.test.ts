import { describe, expect, it } from 'vitest';
import { ToolError, errors } from '../../src/domain/errors.js';
import type { RunInfo } from '../../src/domain/types.js';
import { runAgentOnPr } from '../../src/tools/run-agent-on-pr.js';
import type { ToolOutcome } from '../../src/tools/types.js';
import { makeAgent, makeFinding, makePull, makeRepo, makeReview } from '../helpers/builders.js';
import { makeCtx } from '../helpers/context.js';
import { FakeDevDigestApi, type FakeData } from '../helpers/fake-api.js';

const repo = makeRepo({ id: 'repo-x', fullName: 'acme/payments-api' });
const pull = makePull({ id: 'pr-x', number: 482 });
const agent = makeAgent({ id: 'ag-1', name: 'Security Reviewer' });
const RUN = 'run-started-1';

const run = (status: string, error: string | null = null): RunInfo => ({
  runId: RUN,
  agentId: agent.id,
  agentName: agent.name,
  status,
  error,
});

function setup(extra: FakeData = {}) {
  return new FakeDevDigestApi({
    repos: [repo],
    pulls: { [repo.id]: [pull] },
    agents: [agent],
    ...extra,
  });
}

const args = { repo: 'acme/payments-api', pr: 482, agent: 'Security Reviewer' };

function data(outcome: ToolOutcome): Record<string, unknown> {
  if (!outcome.ok) throw new Error(`expected success, got ${outcome.error.code}`);
  return outcome.data;
}

function failure(outcome: ToolOutcome): ToolError {
  if (outcome.ok) throw new Error('expected failure');
  return outcome.error;
}

describe('run_agent_on_pr', () => {
  it('happy path: resolves, starts, polls, returns projected findings', async () => {
    const review = makeReview({
      runId: RUN,
      verdict: 'request_changes',
      score: 40,
      summary: 'Bad stuff',
      findings: [
        makeFinding({ severity: 'SUGGESTION', title: 's' }),
        makeFinding({ severity: 'CRITICAL', title: 'c', confidence: 0.9 }),
        makeFinding({ severity: 'WARNING', title: 'w' }),
      ],
    });
    const api = setup({
      runsScript: (_p, call) => [run(call >= 2 ? 'done' : 'running')],
      reviews: { [pull.id]: [makeReview({ runId: 'other' }), review] },
    });
    const out = data(await runAgentOnPr.run(args, makeCtx(api).ctx));
    expect(out).toMatchObject({
      status: 'done',
      repo: 'acme/payments-api',
      pr: 482,
      agent: 'Security Reviewer',
      agent_enabled: true,
      run_id: RUN,
      reused_run: false,
      verdict: 'request_changes',
      score: 40,
      summary: 'Bad stuff',
      counts: { CRITICAL: 1, WARNING: 1, SUGGESTION: 1 },
      total: 3,
      returned: 3,
      truncated: false,
    });
    expect((out.findings as { title: string }[]).map((f) => f.title)).toEqual(['c', 'w', 's']);
    expect(api.count('startReview')).toBe(1);
  });

  it('timeout returns status running with run_id and a get_findings next step', async () => {
    const api = setup({ runsScript: () => [run('running')] });
    const out = data(await runAgentOnPr.run({ ...args, wait_seconds: 10 }, makeCtx(api, { pollMs: 3000 }).ctx));
    expect(out.status).toBe('running');
    expect(out.run_id).toBe(RUN);
    expect(out.next).toContain('get_findings');
    expect(out.next).toContain(RUN);
  });

  it('attaches to an active run of the same agent without starting a new one', async () => {
    const api = setup({
      activeRuns: { [pull.id]: [{ runId: 'run-active', agentId: agent.id, agentName: agent.name }] },
      runsScript: () => [{ ...run('done'), runId: 'run-active' }],
      reviews: { [pull.id]: [makeReview({ runId: 'run-active' })] },
    });
    const out = data(await runAgentOnPr.run(args, makeCtx(api).ctx));
    expect(api.count('startReview')).toBe(0);
    expect(out).toMatchObject({ status: 'done', run_id: 'run-active', reused_run: true });
  });

  it('ignores an active run of a different agent', async () => {
    const api = setup({
      activeRuns: { [pull.id]: [{ runId: 'run-other', agentId: 'someone-else', agentName: 'X' }] },
      runsScript: () => [run('running')],
    });
    const out = data(await runAgentOnPr.run({ ...args, wait_seconds: 0 }, makeCtx(api).ctx));
    expect(api.count('startReview')).toBe(1);
    expect(out.reused_run).toBe(false);
  });

  it('failed run is a run_failed ToolError with a capped error and next step', async () => {
    const api = setup({ runsScript: () => [run('failed', 'x'.repeat(1000))] });
    const err = failure(await runAgentOnPr.run(args, makeCtx(api).ctx));
    expect(err.code).toBe('run_failed');
    expect(err.message.length).toBeLessThan(700);
    expect(err.message).not.toContain('x'.repeat(301));
    expect(err.next).toContain('run_agent_on_pr');
  });

  it('cancelled run returns status cancelled with next', async () => {
    const api = setup({ runsScript: () => [run('cancelled')] });
    const out = data(await runAgentOnPr.run(args, makeCtx(api).ctx));
    expect(out.status).toBe('cancelled');
    expect(out.next).toEqual(expect.stringContaining('run_agent_on_pr'));
  });

  it('propagates a rate_limited error from startReview', async () => {
    const api = setup().failWith('startReview', errors.rateLimited(12));
    await expect(runAgentOnPr.run(args, makeCtx(api).ctx)).rejects.toMatchObject({ code: 'rate_limited' });
  });

  describe('resolution errors', () => {
    it('unknown agent lists names and mentions list_agents', async () => {
      const api = setup();
      await expect(runAgentOnPr.run({ ...args, agent: 'Nope' }, makeCtx(api).ctx)).rejects.toMatchObject({
        code: 'agent_not_found',
        message: expect.stringContaining('Security Reviewer'),
      });
      await expect(runAgentOnPr.run({ ...args, agent: 'Nope' }, makeCtx(api).ctx)).rejects.toThrow(/list_agents/);
      expect(api.count('startReview')).toBe(0);
    });

    it('ambiguous agent name', async () => {
      const api = setup({ agents: [agent, makeAgent({ id: 'ag-2', name: 'security reviewer' })] });
      await expect(runAgentOnPr.run(args, makeCtx(api).ctx)).rejects.toMatchObject({ code: 'agent_ambiguous' });
    });

    it('unknown repo and unknown PR', async () => {
      const api = setup();
      await expect(runAgentOnPr.run({ ...args, repo: 'a/b' }, makeCtx(api).ctx)).rejects.toMatchObject({
        code: 'repo_not_found',
      });
      await expect(runAgentOnPr.run({ ...args, pr: 999 }, makeCtx(api).ctx)).rejects.toMatchObject({
        code: 'pr_not_found',
      });
      expect(api.count('startReview')).toBe(0);
    });
  });

  it('abort stops polling, returns running and makes no further api calls', async () => {
    const ctl = new AbortController();
    const api = setup({ runsScript: () => [run('running')] });
    const { ctx, clock } = makeCtx(api, { signal: ctl.signal });
    clock.onSleep = () => ctl.abort();
    const out = data(await runAgentOnPr.run({ ...args, wait_seconds: 600 }, ctx));
    expect(out.status).toBe('running');
    expect(out.run_id).toBe(RUN);
    expect(api.count('listRuns')).toBe(1);
    expect(api.count('listReviews')).toBe(0);
    expect(api.calls.length).toBe(api.count('listRepos') + api.count('listPulls') + api.count('listAgents') +
      api.count('listActiveRuns') + api.count('startReview') + api.count('listRuns'));
  });

  it('reports progress only when reportProgress is provided', async () => {
    const calls: [number, number, string | undefined][] = [];
    const mk = () =>
      setup({
        runsScript: (_p, call) => [run(call >= 3 ? 'done' : 'running')],
        reviews: { [pull.id]: [makeReview({ runId: RUN })] },
      });
    const withProgress = makeCtx(mk(), {
      pollMs: 3000,
      reportProgress: (p, t, m) => void calls.push([p, t, m]),
    });
    await runAgentOnPr.run({ ...args, wait_seconds: 60 }, withProgress.ctx);
    expect(calls).toEqual([
      [0, 60, "review by 'Security Reviewer' running, 0s"],
      [3, 60, "review by 'Security Reviewer' running, 3s"],
    ]);
    const without = makeCtx(mk(), { pollMs: 3000 });
    expect(without.ctx.reportProgress).toBeUndefined();
    expect(data(await runAgentOnPr.run({ ...args, wait_seconds: 60 }, without.ctx)).status).toBe('done');
  });

  it('wait_seconds 0 returns running right after start without polling', async () => {
    const api = setup();
    const out = data(await runAgentOnPr.run({ ...args, wait_seconds: 0 }, makeCtx(api).ctx));
    expect(out).toMatchObject({ status: 'running', run_id: RUN, reused_run: false });
    expect(out.next).toContain('get_findings');
    expect(api.count('startReview')).toBe(1);
    expect(api.count('listRuns')).toBe(0);
  });

  it('done without a matching review (after one retry) is contract_mismatch', async () => {
    const api = setup({
      runsScript: () => [run('done')],
      reviews: { [pull.id]: [makeReview({ runId: 'unrelated' })] },
    });
    await expect(runAgentOnPr.run(args, makeCtx(api).ctx)).rejects.toMatchObject({ code: 'contract_mismatch' });
    expect(api.count('listReviews')).toBe(2);
  });

  it('applies min_severity and limit', async () => {
    const api = setup({
      runsScript: () => [run('done')],
      reviews: {
        [pull.id]: [
          makeReview({
            runId: RUN,
            findings: [
              makeFinding({ severity: 'CRITICAL', title: 'c1' }),
              makeFinding({ severity: 'WARNING', title: 'w1' }),
              makeFinding({ severity: 'WARNING', title: 'w2' }),
              makeFinding({ severity: 'SUGGESTION', title: 's1' }),
            ],
          }),
        ],
      },
    });
    const out = data(await runAgentOnPr.run({ ...args, min_severity: 'WARNING', limit: 2 }, makeCtx(api).ctx));
    expect(out).toMatchObject({ total: 3, returned: 2, counts: { CRITICAL: 1, WARNING: 2, SUGGESTION: 0 } });
    expect((out.findings as { title: string }[]).map((f) => f.title)).toEqual(['c1', 'w1']);
  });

  it('keeps output within 25000 chars and flags truncation on a large set', async () => {
    const findings = Array.from({ length: 100 }, (_, i) =>
      makeFinding({ title: `finding ${i}`, rationale: 'r'.repeat(600) }),
    );
    const api = setup({
      runsScript: () => [run('done')],
      reviews: { [pull.id]: [makeReview({ runId: RUN, findings })] },
    });
    const out = data(await runAgentOnPr.run({ ...args, limit: 100 }, makeCtx(api).ctx));
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(25_000);
    expect(out.truncated).toBe(true);
    expect(out.total).toBe(100);
    expect(out.returned as number).toBeLessThan(100);
    expect(out.next).toEqual(expect.stringContaining('Showing'));
  });

  it('allows a disabled agent and reports agent_enabled:false', async () => {
    const off = makeAgent({ id: 'ag-off', name: 'Old', enabled: false });
    const api = setup({ agents: [off] });
    const out = data(await runAgentOnPr.run({ ...args, agent: 'Old', wait_seconds: 0 }, makeCtx(api).ctx));
    expect(out.agent_enabled).toBe(false);
    expect(api.count('startReview')).toBe(1);
  });
});
