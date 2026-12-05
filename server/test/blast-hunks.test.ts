import { describe, it, expect } from 'vitest';
import { oldSideRanges } from '../src/modules/blast/hunks.js';

describe('oldSideRanges', () => {
  it('trims leading and trailing context', () => {
    const patch = ['@@ -10,7 +10,6 @@', ' a', ' b', '-c', '-d', ' e', ' f', ' g'].join('\n');
    expect(oldSideRanges(patch)).toEqual([{ start: 12, end: 13 }]);
  });

  it('anchors a pure insertion at the previous old line', () => {
    const patch = ['@@ -5,3 +5,4 @@', ' a', ' b', '+new', ' c'].join('\n');
    expect(oldSideRanges(patch)).toEqual([{ start: 6, end: 6 }]);
  });

  it('anchors an insertion at the very start on the first old line', () => {
    const patch = ['@@ -1,2 +1,3 @@', '+new', ' a', ' b'].join('\n');
    expect(oldSideRanges(patch)).toEqual([{ start: 1, end: 1 }]);
  });

  it('returns [] for a new file', () => {
    expect(oldSideRanges(['@@ -0,0 +1,2 @@', '+a', '+b'].join('\n'))).toEqual([]);
    expect(oldSideRanges('')).toEqual([]);
  });

  it('handles several hunks and a default count of 1', () => {
    const patch = [
      '@@ -3 +3 @@',
      '-x',
      '+y',
      '@@ -20,4 +20,3 @@',
      ' k',
      '-l',
      ' m',
      ' n',
      '\\ No newline at end of file',
    ].join('\n');
    expect(oldSideRanges(patch)).toEqual([
      { start: 3, end: 3 },
      { start: 21, end: 21 },
    ]);
  });

  it('mixed change and insertion in one hunk spans only removed lines', () => {
    const patch = ['@@ -1,5 +1,5 @@', ' a', '-b', '+B', ' c', '+extra', ' d'].join('\n');
    expect(oldSideRanges(patch)).toEqual([{ start: 2, end: 2 }]);
  });

  it('seeded src/config.ts patch: config (8-13) intersects, loadEnv (1-6) does not', () => {
    const patch = [
      '@@ -8,5 +8,9 @@',
      ' export const config = {',
      '   port: Number(process.env.PORT ?? 3000),',
      '   redisUrl: process.env.REDIS_URL,',
      "   logLevel: process.env.LOG_LEVEL ?? 'info',",
      "+  stripeKey: process.env.STRIPE_KEY ?? 'PLACEHOLDER_NOT_A_REAL_KEY',",
      '+  rateLimit: {',
      '+    max: Number(process.env.RATE_LIMIT_MAX ?? 100),',
      '+  },',
      ' };',
    ].join('\n');
    const ranges = oldSideRanges(patch);
    const hits = (s: number, e: number) => ranges.some((r) => r.start <= e && r.end >= s);
    expect(ranges).toEqual([{ start: 11, end: 11 }]);
    expect(hits(8, 13)).toBe(true);
    expect(hits(1, 6)).toBe(false);
  });
});
