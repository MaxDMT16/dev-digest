/**
 * Pure helpers of the multi-agent review feature (`multi-run-helpers.ts`):
 * selection validation, status, totals and DTO mapping.
 */
import { describe, it, expect } from 'vitest';
import {
  multiRunStatus,
  multiRunTotals,
  toDetail,
  toSummary,
  validateSelection,
} from '../src/modules/reviews/multi-run-helpers.js';
import type { AgentRef, MultiRunAgentRecord, MultiRunRecord } from '../src/modules/reviews/multi-run-types.js';
import { MultiAgentRunDetail, MultiAgentRunSummary } from '@devdigest/shared';

const NOW = new Date('2026-12-19T12:00:10.000Z');
const RAN_AT = new Date('2026-12-19T12:00:00.000Z');

const ref = (id: string): AgentRef => ({ id, name: id, description: '', provider: 'openai', model: 'm' });
const enabled = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(ref);

function agent(over: Partial<MultiRunAgentRecord> & { runId: string }): MultiRunAgentRecord {
  return {
    agentId: 'x',
    agentName: 'X',
    agentDescription: null,
    status: 'done',
    error: null,
    ranAt: RAN_AT,
    durationMs: 1000,
    costUsd: 0.01,
    score: 90,
    verdict: 'comment',
    summary: 's',
    findingsCount: 0,
    reviewId: null,
    findings: [],
    ...over,
  };
}

describe('validateSelection', () => {
  it('accepts 2..5 enabled distinct ids and keeps the request order', () => {
    const r = validateSelection(['a2', 'a1'], enabled);

    // Valid selection returns agents in the order requested.
    expect(r.ok && r.agents.map((a) => a.id)).toEqual(['a2', 'a1']);
  });

  it('rejects counts outside 2..5 before looking at ids', () => {
    // One id is too few, even though it is unknown.
    expect(validateSelection(['nope'], enabled)).toEqual({ ok: false, reason: 'agent_count', min: 2, max: 5, received: 1 });

    // Six ids is too many.
    expect(validateSelection(['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], enabled)).toMatchObject({ reason: 'agent_count', received: 6 });

    // An empty list is rejected as a count problem.
    expect(validateSelection([], enabled)).toMatchObject({ reason: 'agent_count', received: 0 });
  });

  it('reports unknown (missing, foreign or disabled) and duplicate ids once each', () => {
    const r = validateSelection(['a1', 'ghost', 'a1', 'ghost', 'a2'], enabled);

    // Unknown and duplicate ids are listed without repeats.
    expect(r).toEqual({ ok: false, reason: 'invalid_agents', unknown: ['ghost'], duplicate: ['a1', 'ghost'] });
  });
});

describe('multiRunStatus', () => {
  it('is running while any agent runs and finished otherwise', () => {
    // One running agent keeps the whole run running.
    expect(multiRunStatus([{ status: 'done' }, { status: 'running' }])).toBe('running');

    // Failed and cancelled agents count as finished.
    expect(multiRunStatus([{ status: 'failed' }, { status: 'cancelled' }, { status: 'done' }])).toBe('finished');
  });
});

describe('multiRunTotals', () => {
  it('uses elapsed wall clock while running', () => {
    const t = multiRunTotals({ ranAt: RAN_AT, now: NOW, agents: [agent({ runId: '1', status: 'running', durationMs: null, costUsd: null })] });

    // 10 seconds elapsed, flagged in progress.
    expect([t.duration_ms, t.duration_in_progress]).toEqual([10_000, true]);
  });

  it('uses the latest agent end minus the start once finished', () => {
    const t = multiRunTotals({
      ranAt: RAN_AT,
      now: NOW,
      agents: [
        agent({ runId: '1', durationMs: 8200 }),
        agent({ runId: '2', ranAt: new Date(RAN_AT.getTime() + 1000), durationMs: 6100 }),
        agent({ runId: '3', status: 'failed', durationMs: null }),
      ],
    });

    // max(8200, 1000 + 6100) = 8200 ms; the unknown duration is ignored.
    expect([t.duration_ms, t.duration_in_progress]).toEqual([8200, false]);
  });

  it('gives null duration when no agent has a known duration', () => {
    const t = multiRunTotals({ ranAt: RAN_AT, now: NOW, agents: [agent({ runId: '1', status: 'failed', durationMs: null })] });

    // Nothing known, nothing invented.
    expect(t.duration_ms).toBeNull();
  });

  it('sums known costs, flags partial, and never turns unknown into 0', () => {
    const partial = multiRunTotals({
      ranAt: RAN_AT,
      now: NOW,
      agents: [agent({ runId: '1', costUsd: 0.014 }), agent({ runId: '2', costUsd: 0.011 }), agent({ runId: '3', costUsd: null })],
    });

    // Known values are summed and the total is partial.
    expect([partial.cost_usd, partial.cost_partial]).toEqual([0.014 + 0.011, true]);

    const none = multiRunTotals({ ranAt: RAN_AT, now: NOW, agents: [agent({ runId: '1', costUsd: null })] });

    // No known cost gives null, not 0, and is not "partial".
    expect([none.cost_usd, none.cost_partial]).toEqual([null, false]);

    const full = multiRunTotals({ ranAt: RAN_AT, now: NOW, agents: [agent({ runId: '1', costUsd: 0.5 })] });

    // All known: exact sum, not partial.
    expect([full.cost_usd, full.cost_partial]).toEqual([0.5, false]);
  });
});

describe('toSummary / toDetail', () => {
  const record: MultiRunRecord = {
    id: 'm1',
    ranAt: RAN_AT,
    pull: { id: 'p1', number: 482, title: 'T', repoId: 'r1', repoFullName: 'acme/api', headSha: 'abc' },
    agents: [
      agent({ runId: 'r-z', agentName: 'Zed', agentId: 'z' }),
      agent({ runId: 'r-b', agentName: 'Alpha', agentId: 'b' }),
      agent({ runId: 'r-a', agentName: 'Alpha', agentId: 'a' }),
      agent({ runId: 'r-n', agentName: null, agentId: null, status: 'failed' }),
    ],
  };

  it('orders agents by name then run id (unnamed last) and matches the contract', () => {
    const s = toSummary(record, NOW);

    // The DTO parses against the shared contract.
    expect(MultiAgentRunSummary.safeParse(s).success).toBe(true);

    // Alpha (r-a, r-b), Zed, then the unnamed agent.
    expect(s.agents.map((a) => a.run_id)).toEqual(['r-a', 'r-b', 'r-z', 'r-n']);
  });

  it('builds a detail whose agents carry every finding and which includes groups', () => {
    const finding = {
      id: 'f1', severity: 'WARNING' as const, category: 'bug' as const, title: 'T', file: 'a.ts', start_line: 1, end_line: 2,
      rationale: 'r', suggestion: null, confidence: 0.9, kind: 'finding' as const, trifecta_components: null, evidence: null,
      review_id: 'rv', accepted_at: null, dismissed_at: '2026-12-19T00:00:00.000Z',
    };
    const d = toDetail({ ...record, agents: [agent({ runId: 'r-a', agentName: 'A', findings: [finding] })] }, NOW);

    // The detail parses against the shared contract.
    expect(MultiAgentRunDetail.safeParse(d).success).toBe(true);

    // A dismissed finding still appears in the agent result and in a group.
    expect([d.agents[0]!.findings.length, d.groups.length]).toEqual([1, 1]);
  });
});
