import { describe, expect, it } from 'vitest';
import { newSideChangedRanges } from '../src/modules/brief/ranges.js';

const CONFIG_PATCH = [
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

describe('newSideChangedRanges', () => {
  it('seeded config patch -> [12,15]', () => {
    expect(newSideChangedRanges(CONFIG_PATCH)).toEqual([{ start: 12, end: 15 }]);
  });

  it('handles several hunks', () => {
    const patch = ['@@ -1,2 +1,3 @@', ' a', '+b', ' c', '@@ -20,2 +21,3 @@', ' x', '+y', '+z'].join('\n');
    expect(newSideChangedRanges(patch)).toEqual([
      { start: 2, end: 2 },
      { start: 22, end: 23 },
    ]);
  });

  it('context lines between + runs split ranges; a deletion between them does not', () => {
    const split = ['@@ -1,3 +1,5 @@', '+a', ' ctx', '+b', ' c'].join('\n');
    expect(newSideChangedRanges(split)).toEqual([
      { start: 1, end: 1 },
      { start: 3, end: 3 },
    ]);
    const joined = ['@@ -1,3 +1,3 @@', '+a', '-old', '+b', ' c'].join('\n');
    expect(newSideChangedRanges(joined)).toEqual([{ start: 1, end: 2 }]);
  });

  it('deletion-only hunk yields the anchor [c,c]', () => {
    const patch = ['@@ -5,3 +5,1 @@', ' keep', '-gone1', '-gone2'].join('\n');
    expect(newSideChangedRanges(patch)).toEqual([{ start: 5, end: 5 }]);
  });

  it('null, undefined, empty and header-less patches are unknown', () => {
    expect(newSideChangedRanges(null)).toBeNull();
    expect(newSideChangedRanges(undefined)).toBeNull();
    expect(newSideChangedRanges('')).toBeNull();
    expect(newSideChangedRanges('Binary files differ')).toBeNull();
  });

  it('ignores "no newline" markers and a trailing newline', () => {
    const patch = ['@@ -1,1 +1,2 @@', ' a', '+b', '\\ No newline at end of file', ''].join('\n');
    expect(newSideChangedRanges(patch)).toEqual([{ start: 2, end: 2 }]);
  });
});
