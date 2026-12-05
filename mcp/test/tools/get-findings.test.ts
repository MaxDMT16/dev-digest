import { describe, expect, it } from 'vitest';
import { ToolError } from '../../src/domain/errors.js';
import { getFindings } from '../../src/tools/get-findings.js';
import type { ToolOutcome } from '../../src/tools/types.js';
import { makeAgent, makeFinding, makePull, makeRepo, makeReview, makeRun } from '../helpers/builders.js';
import { makeCtx } from '../helpers/context.js';
import { FakeDevDigestApi, type FakeData } from '../helpers/fake-api.js';

const repo = makeRepo({ fullName: 'acme/payments-api' });
const pull = makePull({ number: 482 });
const sec = makeAgent({ id: 'a-sec', name: 'Security Reviewer' });
const perf = makeAgent({ id: 'a-perf', name: 'Perf Reviewer' });

function setup(extra: FakeData = {}) {
  const api = new FakeDevDigestApi({
    repos: [repo],
    pulls: { [repo.id]: [pull] },
    agents: [sec, perf],
    ...extra,
  });
  const { ctx } = makeCtx(api);
  const run = (args: Record<string, unknown> = {}): Promise<ToolOutcome> =>
    getFindings.run({ repo: 'acme/payments-api', pr: 482, ...args }, ctx);
  return { api, run };
}

function data(outcome: ToolOutcome): Record<string, unknown> {
  if (!outcome.ok) throw outcome.error;
  return outcome.data;
}

const titles = (d: Record<string, unknown>): string[] =>
  (d['findings'] as { title: string }[]).map((f) => f.title);

const secOld = makeReview({
  runId: 'run-sec-old',
  agentId: sec.id,
  agentName: sec.name,
  verdict: 'approve',
  createdAt: '2026-12-01T10:00:00.000Z',
  findings: [makeFinding({ title: 'old-sec' })],
});
const secNew = makeReview({
  runId: 'run-sec-new',
  agentId: sec.id,
  agentName: sec.name,
  verdict: 'comment',
  createdAt: '2026-12-02T10:00:00.000Z',
  findings: [makeFinding({ title: 'new-sec', severity: 'WARNING' })],
});
const perfRev = makeReview({
  runId: 'run-perf',
  agentId: perf.id,
  agentName: perf.name,
  verdict: 'request_changes',
  createdAt: '2026-12-01T12:00:00.000Z',
  findings: [makeFinding({ title: 'perf-crit', severity: 'CRITICAL' })],
});

describe('get_findings', () => {
  it('returns the latest review per agent by default', async () => {
    const { run } = setup({ reviews: { [pull.id]: [secOld, secNew, perfRev] } });
    const d = data(await run());
    expect(d['status']).toBe('done');
    expect((d['reviews'] as { run_id: string }[]).map((r) => r.run_id).sort()).toEqual(['run-perf', 'run-sec-new']);
    expect(titles(d)).toEqual(['perf-crit', 'new-sec']);
    expect(d['repo']).toBe('acme/payments-api');
    expect(d['pr']).toBe(482);
  });

  it('filters by agent (name) and by run_id', async () => {
    const { run } = setup({ reviews: { [pull.id]: [secOld, secNew, perfRev] } });
    expect(titles(data(await run({ agent: 'security reviewer' })))).toEqual(['new-sec']);
    expect(titles(data(await run({ agent: perf.id })))).toEqual(['perf-crit']);
    const d = data(await run({ run_id: 'run-sec-old' }));
    expect(titles(d)).toEqual(['old-sec']);
    expect(d['verdict']).toBe('approve');
  });

  it('excludes dismissed findings unless include_dismissed', async () => {
    const review = makeReview({
      agentId: sec.id,
      findings: [makeFinding({ title: 'kept' }), makeFinding({ title: 'gone', dismissed: true })],
    });
    const { run } = setup({ reviews: { [pull.id]: [review] } });
    expect(titles(data(await run()))).toEqual(['kept']);
    expect(titles(data(await run({ include_dismissed: true }))).sort()).toEqual(['gone', 'kept']);
  });

  it('applies min_severity, limit and offset with correct totals', async () => {
    const review = makeReview({
      agentId: sec.id,
      findings: [
        makeFinding({ title: 'c1', severity: 'CRITICAL' }),
        makeFinding({ title: 'w1', severity: 'WARNING', confidence: 0.9 }),
        makeFinding({ title: 'w2', severity: 'WARNING', confidence: 0.5 }),
        makeFinding({ title: 's1', severity: 'SUGGESTION' }),
      ],
    });
    const { run } = setup({ reviews: { [pull.id]: [review] } });

    const filtered = data(await run({ min_severity: 'WARNING' }));
    expect(titles(filtered)).toEqual(['c1', 'w1', 'w2']);
    expect(filtered['total']).toBe(3);
    expect(filtered['counts']).toEqual({ CRITICAL: 1, WARNING: 2, SUGGESTION: 0 });

    const page1 = data(await run({ limit: 2 }));
    expect(titles(page1)).toEqual(['c1', 'w1']);
    expect(page1).toMatchObject({ total: 4, returned: 2, offset: 0, has_more: true });

    const page2 = data(await run({ limit: 2, offset: 2 }));
    expect(titles(page2)).toEqual(['w2', 's1']);
    expect(page2).toMatchObject({ total: 4, returned: 2, offset: 2, has_more: false });
  });

  it('keeps truncated output within 25000 chars and explains how to narrow', async () => {
    const findings = Array.from({ length: 100 }, (_, i) =>
      makeFinding({ title: `finding-${i}`, rationale: 'x'.repeat(480), confidence: 1 - i / 1000 }),
    );
    const { run } = setup({ reviews: { [pull.id]: [makeReview({ agentId: sec.id, findings })] } });
    const d = data(await run({ limit: 100 }));
    expect(JSON.stringify(d).length).toBeLessThanOrEqual(25_000);
    expect(d['truncated']).toBe(true);
    expect(d['has_more']).toBe(true);
    expect(d['returned']).toBeLessThan(100);
    expect(d['total']).toBe(100);
    expect(d['next']).toMatch(/min_severity/);
    expect(d['next']).toMatch(/offset=/);
    expect(d['next']).toMatch(/agent/);
  });

  it('truncates long summaries to 1000 chars', async () => {
    const { run } = setup({ reviews: { [pull.id]: [makeReview({ agentId: sec.id, summary: 's'.repeat(5000) })] } });
    const d = data(await run());
    expect((d['reviews'] as { summary: string }[])[0]?.summary.length).toBe(1000);
  });

  it('returns status running (not an error) when no review exists but a run is active', async () => {
    const { run } = setup({ activeRuns: { [pull.id]: [{ runId: 'r1', agentId: sec.id, agentName: sec.name }] } });
    const outcome = await run();
    expect(outcome.ok).toBe(true);
    const d = data(outcome);
    expect(d['status']).toBe('running');
    expect(d['findings']).toEqual([]);
    expect(d['next']).toMatch(/get_findings again in ~30 s/);
  });

  it('ignores active runs of other agents / run ids when a filter is given', async () => {
    const { run } = setup({ activeRuns: { [pull.id]: [{ runId: 'r1', agentId: sec.id, agentName: sec.name }] } });
    const outcome = await run({ agent: perf.name });
    expect(outcome.ok).toBe(false);
    expect(data(await run({ run_id: 'r1' }))['status']).toBe('running');
    const other = await run({ run_id: 'zzz' });
    expect(other.ok).toBe(false);
  });

  it('fails with no_review mentioning run_agent_on_pr and list_agents when nothing exists', async () => {
    const { run } = setup({ runs: { [pull.id]: [makeRun({ status: 'done' })] } });
    const outcome = await run();
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error.code).toBe('no_review');
    expect(outcome.error.message).toContain('run_agent_on_pr');
    expect(outcome.error.message).toContain('list_agents');
  });

  it('top-level verdict is the worst across the selected reviews', async () => {
    const { run } = setup({ reviews: { [pull.id]: [secNew, perfRev] } });
    expect(data(await run())['verdict']).toBe('request_changes');
    const { run: run2 } = setup({
      reviews: { [pull.id]: [secNew, makeReview({ agentId: 'x', agentName: 'X', verdict: 'approve' })] },
    });
    expect(data(await run2())['verdict']).toBe('comment');
  });

  it('unknown repo, PR and agent throw ToolErrors with next steps', async () => {
    const { run } = setup({ reviews: { [pull.id]: [secNew] } });
    await expect(run({ repo: 'acme/nope' })).rejects.toMatchObject({ code: 'repo_not_found' });
    await expect(run({ pr: 999 })).rejects.toMatchObject({ code: 'pr_not_found' });
    const err = await run({ agent: 'Ghost' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    if (err instanceof ToolError) {
      expect(err.code).toBe('agent_not_found');
      expect(err.message).toContain('list_agents');
    }
  });

  it('does not call listAgents unless an agent filter is given', async () => {
    const { api, run } = setup({ reviews: { [pull.id]: [secNew] } });
    await run();
    expect(api.count('listAgents')).toBe(0);
  });
});
