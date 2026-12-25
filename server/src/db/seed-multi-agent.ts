import type { RunTrace } from '@devdigest/shared';

/**
 * Hand-written multi-agent demo for the seeded PR #482 (acme/payments-api).
 * Plain data module (like seed-brief.ts); the insert logic lives in seed.ts.
 *
 * Pairs with the existing seeded Security Reviewer run (8.2 s, $0.014, 2 findings) and
 * adds a Performance Reviewer run (6.1 s, $0.011, 1 finding), so the PR shows:
 * - an agreement: `src/api/users.ts:45-52` flagged WARNING by both agents;
 * - a conflict: `src/config.ts:12` flagged only by Security (Performance did not flag it);
 * - totals of 9.2 s (max duration + 1 s spread = wall clock from the earliest start) and $0.025 (sum).
 */

/** Offset (ms) between the Security run and the multi-run / Performance run start. */
export const SEED_PERF_OFFSET_MS = 1000;

export const SEED_SECURITY_DURATION_MS = 8200;

export const SEED_PERF_RUN = {
  durationMs: 6100,
  tokensIn: 5400,
  tokensOut: 820,
  costUsd: 0.011,
  score: 88,
  findingsCount: 1,
  grounding: '1/1 passed',
  blockers: 0,
} as const;

export const SEED_PERF_REVIEW = {
  verdict: 'comment' as const,
  summary:
    'No blocking performance problems; the user-list endpoint issues one query per user and should batch them.',
  score: SEED_PERF_RUN.score,
};

export const SEED_PERF_FINDING = {
  file: 'src/api/users.ts',
  startLine: 45,
  endLine: 52,
  severity: 'WARNING' as const,
  category: 'perf',
  title: 'N+1 query in user list endpoint',
  rationale: 'The loop awaits one `SELECT` per user, so latency grows linearly with the page size.',
  suggestion: 'Fetch the related rows with one `WHERE id = ANY(...)` query and join them in memory.',
  confidence: 0.9,
};

const PROMPT_BLOCKS_METHOD = 'utf8_bytes_div_4';

/** Trace of the seeded Security run (matches 8213 / 1302 / 0.014 / 8.2 s, one rejected finding). */
export function securitySeedTrace(prNumber: number): RunTrace {
  return {
    config: {
      agent: 'Security Reviewer',
      version: '1',
      provider: 'seed',
      model: 'seed',
      pr: prNumber,
      source: 'local',
    },
    stats: {
      duration_ms: SEED_SECURITY_DURATION_MS,
      tokens_in: 8213,
      tokens_out: 1302,
      cost_usd: 0.014,
      findings: 2,
      grounding: '2/2 passed',
    },
    prompt_assembly: { system: 'Seeded Security Reviewer prompt.', user: 'Seeded PR #482 diff and task.' },
    tool_calls: [],
    raw_output: '{"findings":[]}',
    memory_pulled: [],
    specs_read: [],
    prompt_block_tokens: {
      system: 1200,
      skills: 640,
      memory: null,
      specs: null,
      callers: 310,
      repo_map: null,
      pr_description: 90,
      intent: 60,
      diff_and_task: 5913,
      user_total: 6373,
      method: PROMPT_BLOCKS_METHOD,
    },
    model_calls: [
      { label: 'review', model: 'seed', tokens_in: 8213, tokens_out: 1302, cost_usd: 0.014, ms: 8200 },
    ],
    grounding_rejected: [
      {
        title: 'Weak hash in auth helper',
        file: 'src/auth/hash.ts',
        start_line: 10,
        end_line: 12,
        reason: 'File is not part of the PR diff.',
      },
    ],
    log: [
      { t: '00.00', kind: 'info', msg: 'seeded run' },
      { t: '08.20', kind: 'result', msg: '2 findings, grounding 2/2 passed' },
    ],
  };
}

/** Trace of the seeded Performance run (matches 5400 / 820 / 0.011 / 6.1 s). */
export function performanceSeedTrace(prNumber: number): RunTrace {
  return {
    config: {
      agent: 'Performance Reviewer',
      version: '1',
      provider: 'seed',
      model: 'seed',
      pr: prNumber,
      source: 'local',
    },
    stats: {
      duration_ms: SEED_PERF_RUN.durationMs,
      tokens_in: SEED_PERF_RUN.tokensIn,
      tokens_out: SEED_PERF_RUN.tokensOut,
      cost_usd: SEED_PERF_RUN.costUsd,
      findings: SEED_PERF_RUN.findingsCount,
      grounding: SEED_PERF_RUN.grounding,
    },
    prompt_assembly: { system: 'Seeded Performance Reviewer prompt.', user: 'Seeded PR #482 diff and task.' },
    tool_calls: [],
    raw_output: '{"findings":[]}',
    memory_pulled: [],
    specs_read: [],
    prompt_block_tokens: {
      system: 900,
      skills: null,
      memory: null,
      specs: null,
      callers: 280,
      repo_map: null,
      pr_description: 90,
      intent: 60,
      diff_and_task: 4070,
      user_total: 4500,
      method: PROMPT_BLOCKS_METHOD,
    },
    model_calls: [
      {
        label: 'review',
        model: 'seed',
        tokens_in: SEED_PERF_RUN.tokensIn,
        tokens_out: SEED_PERF_RUN.tokensOut,
        cost_usd: SEED_PERF_RUN.costUsd,
        ms: SEED_PERF_RUN.durationMs,
      },
    ],
    grounding_rejected: [],
    log: [
      { t: '00.00', kind: 'info', msg: 'seeded run' },
      { t: '06.10', kind: 'result', msg: '1 finding, grounding 1/1 passed' },
    ],
  };
}
