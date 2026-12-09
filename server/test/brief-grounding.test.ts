import { describe, expect, it } from 'vitest';
import type { BriefModelOutput } from '@devdigest/shared';
import { ExternalServiceError } from '../src/platform/errors.js';
import { groundBrief, type GroundingContext } from '../src/modules/brief/grounding.js';
import { formatFileRef, isBriefStale, parseFileRef, toRecord } from '../src/modules/brief/helpers.js';

const ctx = (): GroundingContext => ({
  changed: new Map([
    ['src/config.ts', [{ start: 12, end: 15 }]],
    ['src/nopatch.ts', null],
  ]),
  callerLines: new Map([['src/server.ts', new Set([14])]]),
});

const risk = (refs: string[], title = 'r') => ({
  kind: 'k',
  title,
  explanation: 'e',
  severity: 'high' as const,
  file_refs: refs,
});
const out = (p: Partial<BriefModelOutput>): BriefModelOutput => ({
  summary: 'ok',
  risks: [],
  review_focus: [],
  ...p,
});

describe('groundBrief', () => {
  it('drops invented refs, keeps caller refs, drops risks left without refs', () => {
    const g = groundBrief(
      out({
        risks: [
          risk(['src/config.ts:12-13', 'src/invented.ts:3'], 'a'),
          risk(['src/invented.ts'], 'b'),
          risk(['src/server.ts:14'], 'c'),
        ],
      }),
      ctx(),
    );
    expect(g.risks.map((r) => r.title)).toEqual(['a', 'c']);
    expect(g.risks[0]!.file_refs).toEqual(['src/config.ts:12-13']);
    expect(g.dropped.risks).toBe(1);
  });

  it('normalizes refs', () => {
    const g = groundBrief(out({ risks: [risk(['src/config.ts:12-12', ' src/config.ts '])] }), ctx());
    expect(g.risks[0]!.file_refs).toEqual(['src/config.ts:12', 'src/config.ts']);
  });

  it('focus: line must be inside ranges', () => {
    const g = groundBrief(
      out({
        review_focus: [
          { file: 'src/config.ts', line: 12, reason: 'in' },
          { file: 'src/config.ts', line: 11, reason: 'out' },
          { file: 'src/invented.ts', line: 1, reason: 'x' },
        ],
      }),
      ctx(),
    );
    expect(g.review_focus.map((f) => f.reason)).toEqual(['in']);
    expect(g.dropped.focus).toBe(2);
  });

  it('focus on a no-patch file keeps line >= 1, drops 0', () => {
    const g = groundBrief(
      out({
        review_focus: [
          { file: 'src/nopatch.ts', line: 61, reason: 'keep' },
          { file: 'src/nopatch.ts', line: 0, reason: 'drop' },
        ],
      }),
      ctx(),
    );
    expect(g.review_focus.map((f) => f.reason)).toEqual(['keep']);
  });

  it('caller line is kept only when known', () => {
    const g = groundBrief(
      out({
        review_focus: [
          { file: 'src/server.ts', line: 14, reason: 'known' },
          { file: 'src/server.ts', line: 15, reason: 'unknown' },
        ],
      }),
      ctx(),
    );
    expect(g.review_focus.map((f) => f.reason)).toEqual(['known']);
  });

  it('caps 6 / 8 apply after grounding, in returned order', () => {
    const risks = [
      ...Array.from({ length: 3 }, (_, i) => risk(['src/invented.ts'], `bad${i}`)),
      ...Array.from({ length: 8 }, (_, i) => risk(['src/config.ts'], `ok${i}`)),
    ];
    const review_focus = [
      ...Array.from({ length: 3 }, () => ({ file: 'src/invented.ts', line: 1, reason: 'bad' })),
      ...Array.from({ length: 10 }, (_, i) => ({ file: 'src/config.ts', line: 12, reason: `ok${i}` })),
    ];
    const g = groundBrief(out({ risks, review_focus }), ctx());
    expect(g.risks.map((r) => r.title)).toEqual(['ok0', 'ok1', 'ok2', 'ok3', 'ok4', 'ok5']);
    expect(g.review_focus).toHaveLength(8);
    expect(g.review_focus[0]!.reason).toBe('ok0');
  });

  it('summary is trimmed, cut at 600 chars without splitting a surrogate pair', () => {
    const s = 'a'.repeat(599) + '😀' + 'tail';
    const g = groundBrief(out({ summary: `  ${s}  ` }), ctx());
    expect(g.summary).toBe('a'.repeat(599));
    expect(groundBrief(out({ summary: 'b'.repeat(900) }), ctx()).summary).toHaveLength(600);
  });

  it('empty summary throws ExternalServiceError', () => {
    expect(() => groundBrief(out({ summary: '   ' }), ctx())).toThrow(ExternalServiceError);
  });
});

describe('helpers', () => {
  it('parseFileRef splits on the last :N or :N-M only', () => {
    expect(parseFileRef('src/a.ts')).toEqual({ path: 'src/a.ts', start: null, end: null });
    expect(parseFileRef('src/a.ts:12')).toEqual({ path: 'src/a.ts', start: 12, end: 12 });
    expect(parseFileRef('src/a.ts:20-30')).toEqual({ path: 'src/a.ts', start: 20, end: 30 });
    expect(parseFileRef('dir:1/a:b.ts:5')).toEqual({ path: 'dir:1/a:b.ts', start: 5, end: 5 });
    expect(parseFileRef('a:1:2-3')).toEqual({ path: 'a:1', start: 2, end: 3 });
    expect(parseFileRef('a:b')).toEqual({ path: 'a:b', start: null, end: null });
    expect(parseFileRef('')).toBeNull();
    expect(parseFileRef(':5')).toEqual({ path: ':5', start: null, end: null });
    expect(formatFileRef(parseFileRef('x.ts:20-30')!)).toBe('x.ts:20-30');
  });

  it('isBriefStale needs both heads', () => {
    expect(isBriefStale('a', 'b')).toBe(true);
    expect(isBriefStale('a', 'a')).toBe(false);
    expect(isBriefStale(null, 'b')).toBe(false);
    expect(isBriefStale('a', null)).toBe(false);
  });

  it('toRecord keeps null cost null', () => {
    const rec = toRecord(
      { summary: 's', risks: [], review_focus: [], dropped: { risks: 0, focus: 0 } },
      { inputs: [], headSha: null, model: 'm', tokensIn: 1, tokensOut: 2, costUsd: null, generatedAt: 't' },
    );
    expect(rec.cost_usd).toBeNull();
    expect(rec.head_sha).toBeNull();
    expect(rec.tokens_in).toBe(1);
  });
});
