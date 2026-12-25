/**
 * Review module constants.
 */

/**
 * Studio review strategy. 'single-pass' = send the WHOLE diff in ONE LLM call.
 * We deliberately do NOT use 'auto'/map-reduce by default: map-reduce makes one
 * call PER FILE, which is slow and fragile (any single file's transient 5xx
 * fails the entire run) and unnecessary — the whole diff already fits the
 * model's context.
 */
export const REVIEW_STRATEGY = 'single-pass' as const;

// ---- multi-agent review ----------------------------------------------------

/** How many multi-agent runs `GET /multi-agent-runs` returns (newest first). */
export const MULTI_RUN_RECENT_LIMIT = 10;

/** Domain error code of the 409 returned while a multi-agent run is active for the PR. */
export const MULTI_RUN_ACTIVE_CODE = 'multi_agent_run_active';

/** Rate limit shared by `POST /pulls/:id/review` and `POST /pulls/:id/multi-agent-runs`. */
export const REVIEW_START_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const;

/**
 * Location grouping of findings across agents (`multi-run-grouping.ts`).
 *
 * Two findings of DIFFERENT agent runs match when they have the same normalized
 * file, overlapping line ranges, and a similarity of at least the threshold:
 *
 *   S = TITLE_WEIGHT * Jaccard(titleTokens) + CATEGORY_WEIGHT * [categories equal]
 *
 * Worked examples (same file, overlapping lines):
 *   - "Magic number 3600" vs "Magic number for timeout", different categories:
 *     tokens {magic, number, 3600} vs {magic, number, timeout} (stop word "for" dropped),
 *     Jaccard = 2/4 = 0.5, S = 0.8 * 0.5 = 0.4 >= 0.35 -> match.
 *   - "Hardcoded secret" vs "Missing input validation", same category:
 *     Jaccard = 0, S = 0.2 < 0.35 -> no match.
 */
export const GROUP_TITLE_WEIGHT = 0.8;
export const GROUP_CATEGORY_WEIGHT = 0.2;
export const GROUP_SIMILARITY_THRESHOLD = 0.35;

/** Words ignored when tokenizing finding titles. */
export const GROUP_STOP_WORDS: readonly string[] = [
  'the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'and', 'or', 'with', 'is', 'are', 'be', 'not', 'no', 'this', 'that',
];
