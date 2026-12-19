import { describe, it, expect } from 'vitest';
import { RunTrace, type CiResultArtifact } from '@devdigest/shared';
import { blockersFor, outcomeOf, toAgentRunValues, toRunTrace } from '../src/modules/ci-runs/mapping.js';

const base: CiResultArtifact = {
  schema_version: 1,
  agent_slug: 'security-reviewer',
  manifest_version: 3,
  workflow_template_version: 1,
  runner_version: '1.0.0+3f9c2a71b0de',
  model: 'deepseek/deepseek-v4-flash',
  skills: [{ slug: 'lethal-trifecta', version: 2 }],
  ci_fail_on: 'critical',
  gate_triggered: true,
  repository_id: 1001,
  repository: 'acme/payments-api',
  pr_number: 482,
  head_sha: 'a'.repeat(40),
  workflow_ref: 'x',
  workflow_run_id: 55,
  run_attempt: 2,
  verdict: 'request_changes',
  counts: { CRITICAL: 2, WARNING: 1, SUGGESTION: 4 },
  findings_count: 7,
  findings: [],
  cost_usd: null,
  tokens_in: 100,
  tokens_out: 20,
  duration_ms: 1234,
};
const ranAt = new Date('2026-12-12T10:00:00Z');

describe('ci-runs mapping', () => {
  it('maps gate_triggered to gate_failed / succeeded (AC-113)', () => {
    // Expected: the outcome follows gate_triggered only.
    expect(outcomeOf(base)).toBe('gate_failed');
    expect(outcomeOf({ ...base, gate_triggered: false })).toBe('succeeded');
  });

  it('counts blockers against ci_fail_on', () => {
    // Expected: critical=2, warning=3, any=7, never=0.
    expect(blockersFor(base.counts, 'critical')).toBe(2);
    expect(blockersFor(base.counts, 'warning')).toBe(3);
    expect(blockersFor(base.counts, 'any')).toBe(7);
    expect(blockersFor(base.counts, 'never')).toBe(0);
  });

  it('builds a CI agent run with no PR link and unknown cost kept null', () => {
    // Expected: source ci, prId null, status done, cost null (never 0).
    const v = toAgentRunValues(base, { workspaceId: 'ws', agentId: 'ag', ranAt });
    expect(v).toMatchObject({ source: 'ci', prId: null, status: 'done', costUsd: null, blockers: 2, tokensIn: 100 });
  });

  it('builds a trace that passes RunTrace.parse and carries runner_version (AC-136)', () => {
    // Expected: parse succeeds; ci block holds the runner version and the job url.
    const trace = toRunTrace(base, { agentName: 'Security Reviewer', installationId: 'inst-1', jobUrl: 'https://job' });
    const parsed = RunTrace.parse(trace);
    expect(parsed.config.source).toBe('ci');
    expect(parsed.ci).toMatchObject({
      runner_version: '1.0.0+3f9c2a71b0de',
      installation_id: 'inst-1',
      job_url: 'https://job',
      gate_triggered: true,
      run_attempt: 2,
    });
    // Expected: unknown cost stays null in the trace.
    expect(parsed.stats.cost_usd).toBeNull();
  });
});
