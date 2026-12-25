/**
 * Pure trace helpers (`modules/reviews/trace-additions.ts`): prompt-block token
 * estimates, model-call mapping and grounding rejections (AC-71, AC-72, AC-73, AC-91).
 */
import { describe, it, expect } from 'vitest';
import {
  estimateTokens,
  groundingRejectedTrace,
  modelCallsTrace,
  promptBlockTokens,
} from '../src/modules/reviews/trace-additions.js';

describe('estimateTokens', () => {
  it('returns null for an absent block', () => {
    // Expected: null/undefined mean "block not present", never 0.
    expect(estimateTokens(null)).toBeNull();
    expect(estimateTokens(undefined)).toBeNull();
  });

  it('uses ceil(utf8 bytes / 4)', () => {
    // Expected: 5 ASCII bytes -> ceil(5/4) = 2; empty string -> 0.
    expect(estimateTokens('hello')).toBe(2);
    expect(estimateTokens('')).toBe(0);
    // Expected: 3 characters of 3 bytes each = 9 bytes -> 3 (a char count would give 1).
    expect(estimateTokens('€€€')).toBe(3);
  });
});

describe('promptBlockTokens', () => {
  it('attributes the user message minus the user-side blocks to diff_and_task', () => {
    const a = promptBlockTokens({
      system: 'x'.repeat(40),
      skills: 'x'.repeat(8),
      pr_description: 'x'.repeat(4),
      user: 'x'.repeat(100),
    });
    // Expected: system is separate (10); user 25 - (skills 2 + pr_description 1) = 22.
    expect(a.system).toBe(10);
    expect(a.user_total).toBe(25);
    expect(a.diff_and_task).toBe(22);
    expect(a.method).toBe('utf8_bytes_div_4');
  });

  it('keeps absent blocks null', () => {
    const a = promptBlockTokens({ system: 'abcd', user: 'abcd' });
    // Expected: absent optional blocks stay null, present ones are numbers.
    expect(a.skills).toBeNull();
    expect(a.memory).toBeNull();
    expect(a.specs).toBeNull();
    expect(a.callers).toBeNull();
    expect(a.repo_map).toBeNull();
    expect(a.pr_description).toBeNull();
    expect(a.intent).toBeNull();
    expect(a.diff_and_task).toBe(1);
  });

  it('never gives a negative diff_and_task', () => {
    const a = promptBlockTokens({ system: 's', skills: 'x'.repeat(400), user: 'x'.repeat(8) });
    // Expected: the sub-blocks exceed the user total, so the remainder clamps to 0.
    expect(a.diff_and_task).toBe(0);
  });
});

describe('modelCallsTrace', () => {
  it('maps calls and keeps an unknown cost as null', () => {
    const out = modelCallsTrace([
      { label: 'a.ts', model: 'm1', tokensIn: 10, tokensOut: 5, costUsd: 0.002, ms: 120 },
      { label: 'b.ts', model: 'm1', tokensIn: 7, tokensOut: 3, costUsd: null, ms: 80 },
    ]);
    // Expected: snake_case trace shape, order kept, null cost not coerced to 0.
    expect(out).toEqual([
      { label: 'a.ts', model: 'm1', tokens_in: 10, tokens_out: 5, cost_usd: 0.002, ms: 120 },
      { label: 'b.ts', model: 'm1', tokens_in: 7, tokens_out: 3, cost_usd: null, ms: 80 },
    ]);
  });

  it('returns an empty list for no calls', () => {
    // Expected: a failed run with no finished call lists none.
    expect(modelCallsTrace([])).toEqual([]);
  });
});

describe('groundingRejectedTrace', () => {
  it('maps dropped findings with their lines and reason', () => {
    const out = groundingRejectedTrace([
      { finding: { title: 'T', file: 'src/a.ts', start_line: 3, end_line: 5 }, reason: "file 'src/a.ts' not present in diff" },
    ]);
    // Expected: title, file, both lines and the reason are carried over.
    expect(out).toEqual([
      { title: 'T', file: 'src/a.ts', start_line: 3, end_line: 5, reason: "file 'src/a.ts' not present in diff" },
    ]);
  });
});
