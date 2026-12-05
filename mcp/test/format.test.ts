import { describe, expect, it } from 'vitest';
import { CHARACTER_LIMIT } from '../src/constants.js';
import {
  collectFindings,
  countBySeverity,
  fitToBudget,
  paginate,
  projectFinding,
  toAgentFinding,
  truncate,
  worstVerdict,
} from '../src/domain/format.js';
import { makeFinding, makeReview } from './helpers/builders.js';

const all = { minSeverity: 'SUGGESTION', includeDismissed: false } as const;

describe('projectFinding', () => {
  it('projects only the model-visible fields and truncates the message to 500', () => {
    const p = projectFinding(makeFinding({ startLine: 7, endLine: 9, rationale: 'x'.repeat(900) }));
    expect(Object.keys(p).sort()).toEqual(['category', 'end_line', 'file', 'line', 'message', 'severity', 'title']);
    expect(p.line).toBe(7);
    expect(p.end_line).toBe(9);
    expect(p.message).toHaveLength(500);
    expect(p.message.endsWith('…')).toBe(true);
  });
});

describe('collectFindings', () => {
  const review = makeReview({
    agentName: 'Sec',
    findings: [
      makeFinding({ id: 'a', severity: 'SUGGESTION', confidence: 0.99 }),
      makeFinding({ id: 'b', severity: 'WARNING', confidence: 0.5 }),
      makeFinding({ id: 'c', severity: 'CRITICAL', confidence: 0.4 }),
      makeFinding({ id: 'd', severity: 'WARNING', confidence: 0.9 }),
      makeFinding({ id: 'e', severity: 'CRITICAL', confidence: 0.1, dismissed: true }),
    ],
  });

  it('sorts by severity then confidence desc and excludes dismissed', () => {
    expect(collectFindings([review], all).map((s) => s.finding.id)).toEqual(['c', 'd', 'b', 'a']);
  });
  it('includes dismissed on request', () => {
    expect(collectFindings([review], { ...all, includeDismissed: true }).map((s) => s.finding.id)).toEqual(['c', 'e', 'd', 'b', 'a']);
  });
  it('filters by min severity', () => {
    expect(collectFindings([review], { ...all, minSeverity: 'WARNING' }).map((s) => s.finding.id)).toEqual(['c', 'd', 'b']);
    expect(collectFindings([review], { ...all, minSeverity: 'CRITICAL' }).map((s) => s.finding.id)).toEqual(['c']);
  });
  it('attaches the agent name', () => {
    expect(toAgentFinding(collectFindings([review], all)[0]!).agent).toBe('Sec');
  });
});

describe('counts, verdict, paging', () => {
  it('counts per severity', () => {
    expect(countBySeverity([{ severity: 'CRITICAL' }, { severity: 'WARNING' }, { severity: 'WARNING' }])).toEqual({
      CRITICAL: 1,
      WARNING: 2,
      SUGGESTION: 0,
    });
  });
  it('picks the worst verdict', () => {
    expect(worstVerdict(['approve', 'comment'])).toBe('comment');
    expect(worstVerdict(['approve', 'request_changes', 'comment'])).toBe('request_changes');
    expect(worstVerdict(['approve', null])).toBe('approve');
    expect(worstVerdict([])).toBeNull();
  });
  it('paginates with offset and limit', () => {
    expect(paginate([1, 2, 3, 4, 5], 1, 2)).toEqual([2, 3]);
    expect(paginate([1, 2, 3], 5, 2)).toEqual([]);
  });
  it('truncates with an ellipsis only when needed', () => {
    expect(truncate('abc', 3)).toBe('abc');
    expect(truncate('abcd', 3)).toBe('ab…');
  });
});

describe('fitToBudget', () => {
  const items = Array.from({ length: 200 }, (_, i) => ({ i, text: 'y'.repeat(500) }));
  const render = (shown: readonly { i: number }[], meta: { truncated: boolean; next?: string }) => ({
    items: shown,
    truncated: meta.truncated,
    ...(meta.next ? { next: meta.next } : {}),
  });

  it('keeps everything when it fits', () => {
    const r = fitToBudget(items.slice(0, 3), render);
    expect(r.truncated).toBe(false);
    expect(r.shown).toBe(3);
    expect(r.output.next).toBeUndefined();
  });

  it('drops the tail to stay within 25000 chars, sets truncated and next', () => {
    const r = fitToBudget(items, render, { total: 300, offset: 20 });
    expect(JSON.stringify(r.output).length).toBeLessThanOrEqual(CHARACTER_LIMIT);
    expect(r.truncated).toBe(true);
    expect(r.output.truncated).toBe(true);
    expect(r.shown).toBeGreaterThan(0);
    expect(r.shown).toBeLessThan(items.length);
    expect(r.output.next).toContain(`Showing ${r.shown} of 300`);
    expect(r.output.next).toContain(`offset=${20 + r.shown}`);
    // One more item would not have fit.
    const bigger = JSON.stringify(render(items.slice(0, r.shown + 1), { truncated: true, next: r.output.next }));
    expect(bigger.length).toBeGreaterThan(CHARACTER_LIMIT);
  });
});
