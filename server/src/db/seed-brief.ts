import type { PrBriefRecord } from '@devdigest/shared';

/**
 * Hand-written stored PR brief for the seeded PR #482 (acme/payments-api).
 * Plain data module (like seed-skills.ts); the insert logic lives in seed.ts,
 * which fills `head_sha` from the PR row so it is never stale.
 *
 * Paths match the seeded `pr_files` and repo-intel callers:
 * - `src/config.ts:12`/`:13` are inside the changed range (new lines 12-15),
 * - `src/api/public/webhooks.ts:61` is a changed file without a patch,
 * - `src/server.ts:14` is a Blast caller of `config`, not in the diff.
 * Only the first Review focus item may contain the exact text `src/config.ts:12`
 * (e2e locator). No real-looking secret literal on purpose.
 */
export const SEED_BRIEF: Omit<PrBriefRecord, 'head_sha'> = {
  summary:
    'Adds a token-bucket rate limiter to the public API routes so unauthenticated clients get 429 with Retry-After instead of overloading the service.',
  risks: [
    {
      kind: 'secret',
      title: 'Secret-like config value added',
      explanation:
        'A payment-provider key setting was added to the shared config next to a placeholder default. Make sure no real key is ever committed there.',
      severity: 'high',
      file_refs: ['src/config.ts:13'],
    },
    {
      kind: 'performance',
      title: 'Redis round-trip on every public request',
      explanation:
        'The limiter calls Redis once per public request, which adds latency and makes Redis a hard dependency of the public routes.',
      severity: 'medium',
      file_refs: ['src/middleware/ratelimit.ts'],
    },
  ],
  review_focus: [
    {
      file: 'src/config.ts',
      line: 12,
      reason: 'New config entries are read by every module, so check the defaults and where the values come from.',
    },
    {
      file: 'src/api/public/webhooks.ts',
      line: 61,
      reason: 'Webhook handlers now sit behind the limiter, so confirm that provider retries are not rejected with 429.',
    },
    {
      file: 'src/server.ts',
      line: 14,
      reason: 'This startup code reads the changed config object but is not part of the diff.',
    },
  ],
  inputs: [{ input: 'documents', status: 'missing', reason: 'none_attached' }],
  model: 'seed',
  tokens_in: 3120,
  tokens_out: 410,
  cost_usd: null,
  generated_at: '2026-12-06T10:00:00.000Z',
};
