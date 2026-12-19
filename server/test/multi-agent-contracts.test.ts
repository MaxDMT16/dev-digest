/**
 * SPEC-04 shared contracts: multi-agent run DTOs and the additive RunTrace
 * fields. Old trace documents (no new fields) must keep parsing.
 */
import { describe, it, expect } from 'vitest';
import {
  AgentRunStatus,
  MultiAgentRunDetail,
  MultiAgentRunSummary,
  StartMultiAgentRunBody,
  RunTrace,
} from '@devdigest/shared';

const oldTrace = {
  config: { agent: 'Security', model: 'm' },
  stats: { duration_ms: 10, tokens_in: 1, tokens_out: 2, findings: 0, grounding: '0/0' },
  prompt_assembly: { system: 's', user: 'u' },
  tool_calls: [],
  raw_output: '{}',
  memory_pulled: [],
  specs_read: [],
  log: [],
};

const summary = {
  id: 'mr1',
  pr: { id: 'p1', number: 7, title: 'T', repo_id: 'r1', repo_full_name: 'o/r', head_sha: null },
  ran_at: '2026-12-19T10:00:00.000Z',
  status: 'running',
  agents: [{ run_id: 'a1', agent_id: 'g1', agent_name: 'Sec', status: 'cancelled' }],
  totals: { duration_ms: null, duration_in_progress: true, cost_usd: null, cost_partial: false },
};

const finding = {
  id: 'f1', severity: 'WARNING', category: 'bug', title: 't', file: 'a.ts', start_line: 1, end_line: 2,
  rationale: 'r', confidence: 0.5, review_id: 'rv1', accepted_at: null, dismissed_at: '2026-12-19T10:00:00Z',
};

describe('RunTrace additive fields', () => {
  it('parses an old trace literal without the new fields', () => {
    // Expected: documents persisted before this feature still validate.
    const t = RunTrace.parse(oldTrace);
    expect(t.model_calls).toBeUndefined();
    expect(t.prompt_block_tokens).toBeUndefined();
    expect(t.grounding_rejected).toBeUndefined();
  });

  it('parses a new trace literal with the new fields', () => {
    // Expected: all three new fields round-trip.
    const t = RunTrace.parse({
      ...oldTrace,
      prompt_block_tokens: {
        system: 10, skills: null, memory: null, specs: null, callers: null, repo_map: null,
        pr_description: 3, intent: null, diff_and_task: 50, user_total: 53, method: 'utf8_bytes_div_4',
      },
      model_calls: [{ label: 'review', tokens_in: 5, tokens_out: 6, cost_usd: null, ms: 12 }],
      grounding_rejected: [{ title: 't', file: 'a.ts', start_line: null, end_line: null, reason: 'no hunk' }],
    });
    expect(t.model_calls?.[0]?.label).toBe('review');
    expect(t.grounding_rejected?.[0]?.reason).toBe('no hunk');
    expect(t.prompt_block_tokens?.user_total).toBe(53);
  });
});

describe('multi-agent contracts', () => {
  it('parses a MultiAgentRunSummary sample', () => {
    // Expected: a running summary with a cancelled agent and unknown cost validates.
    expect(MultiAgentRunSummary.parse(summary).agents[0]?.status).toBe('cancelled');
  });

  it('parses a MultiAgentRunDetail sample', () => {
    // Expected: detail carries per-agent results (with dismissed findings) and groups.
    const detail = MultiAgentRunDetail.parse({
      ...summary,
      status: 'finished',
      agents: [{
        run_id: 'a1', agent_id: 'g1', agent_name: 'Sec', status: 'done', agent_description: null, error: null,
        duration_ms: 100, cost_usd: 0.01, score: 80, verdict: 'comment', summary: 's', findings_count: 1,
        review_id: 'rv1', findings: [finding],
      }],
      groups: [{
        key: 'a.ts:1:f1', file: 'a.ts', start_line: 1, end_line: 2, title: 't', conflict: false,
        cells: [{ run_id: 'a1', agent_id: 'g1', state: 'flagged', finding_ids: ['f1'] }],
      }],
    });
    expect(detail.groups[0]?.cells[0]?.state).toBe('flagged');
  });

  it('AgentRunStatus accepts cancelled and rejects unknown values', () => {
    // Expected: cancelled is a valid status; anything else is not.
    expect(AgentRunStatus.parse('cancelled')).toBe('cancelled');
    expect(AgentRunStatus.safeParse('queued').success).toBe(false);
  });

  it('StartMultiAgentRunBody leaves the 2..5 range to the service', () => {
    // Expected: a single id still parses (named message comes from the service).
    expect(StartMultiAgentRunBody.safeParse({ agent_ids: ['a'] }).success).toBe(true);
    expect(StartMultiAgentRunBody.safeParse({ agent_ids: [''] }).success).toBe(false);
  });
});
