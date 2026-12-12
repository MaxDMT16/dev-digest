/**
 * Pure eval scoring (modules/eval/scoring.ts): AC-27..AC-37, AC-50, AC-69, AC-70,
 * AC-73 (skill diff), AC-90 (isSameConfig), AC-92 and D15 (skillDrift).
 */
import { describe, it, expect } from 'vitest';
import type { EvalCaseCounts, EvalExpectation, EvalMetrics, Finding, UnifiedDiff } from '@devdigest/shared';
import {
  aggregateCost,
  aggregateRun,
  compareSkills,
  isSameConfig,
  metricDeltas,
  newSideRanges,
  normalizePath,
  regressions,
  scoreCase,
  skillDrift,
} from '../src/modules/eval/scoring.js';

const finding = (over: Partial<Finding> & { file: string; start_line: number }): Finding => ({
  id: `f-${over.file}-${over.start_line}`,
  severity: 'WARNING',
  category: 'bug',
  title: 't',
  end_line: over.start_line,
  rationale: 'r',
  confidence: 0.9,
  ...over,
});
const must = (file: string, start_line: number, end_line?: number): EvalExpectation => ({
  kind: 'must_find',
  file,
  start_line,
  ...(end_line === undefined ? {} : { end_line }),
});
const mustNot = (file: string, start_line: number, end_line?: number): EvalExpectation => ({
  kind: 'must_not_flag',
  file,
  start_line,
  ...(end_line === undefined ? {} : { end_line }),
});
const ranges = (entries: Record<string, Array<[number, number]>>) => new Map(Object.entries(entries));
const score = (expectations: EvalExpectation[], kept: Finding[], dropped: Finding[] = [], r = ranges({ 'a.ts': [[1, 100]] })) =>
  scoreCase({ expectations, kept, returned: [...kept, ...dropped], ranges: r });

describe('normalizePath / newSideRanges', () => {
  it('strips a leading ./', () => {
    // Expected: only leading "./" segments are removed.
    expect(normalizePath('./src/a.ts')).toBe('src/a.ts');
    expect(normalizePath('src/./a.ts')).toBe('src/./a.ts');
  });

  it('builds new-side ranges from newStart/newLines and skips newLines = 0', () => {
    const diff: UnifiedDiff = {
      raw: '',
      files: [
        {
          path: './a.ts',
          additions: 0,
          deletions: 0,
          hunks: [
            { file: 'a.ts', oldStart: 1, oldLines: 2, newStart: 10, newLines: 3, newLineNumbers: [] },
            { file: 'a.ts', oldStart: 5, oldLines: 2, newStart: 4, newLines: 0, newLineNumbers: [] },
          ],
        },
      ],
    };
    // Expected: 10..12 only, keyed by the normalized path.
    expect(newSideRanges(diff).get('a.ts')).toEqual([[10, 12]]);
  });
});

describe('scoreCase matching (AC-27, AC-28)', () => {
  it('matches on a leading ./ difference', () => {
    const r = score([must('a.ts', 5)], [finding({ file: './a.ts', start_line: 5 })]);
    // Expected: path normalization makes it match.
    expect(r.counts.must_find_matched).toBe(1);
    expect(r.status).toBe('pass');
  });

  it('does not match one line off (no tolerance)', () => {
    const r = score([must('a.ts', 5)], [finding({ file: 'a.ts', start_line: 6 })]);
    // Expected: missed must_find, finding is unexpected.
    expect(r.counts.must_find_matched).toBe(0);
    expect(r.counts.unexpected_findings).toBe(1);
    expect(r.status).toBe('fail');
  });

  it('treats a missing end_line as a single line', () => {
    const hit = score([must('a.ts', 5)], [finding({ file: 'a.ts', start_line: 3, end_line: 5 })]);
    const miss = score([must('a.ts', 5)], [finding({ file: 'a.ts', start_line: 3, end_line: 4 })]);
    // Expected: range 3..5 overlaps line 5; 3..4 does not.
    expect(hit.counts.must_find_matched).toBe(1);
    expect(miss.counts.must_find_matched).toBe(0);
  });

  it('uses start_line as the range when end_line < start_line', () => {
    const r = score([must('a.ts', 5, 8)], [finding({ file: 'a.ts', start_line: 7, end_line: 2 })]);
    // Expected: finding range is [7,7], inside 5..8.
    expect(r.counts.must_find_matched).toBe(1);
  });

  it('counts one expectation matched once even when two findings overlap it, and one finding overlapping two expectations', () => {
    const two = score(
      [must('a.ts', 5, 6), must('a.ts', 6, 7)],
      [finding({ file: 'a.ts', start_line: 6 })],
    );
    // Expected: both expectations are matched by the single finding; it is one TP.
    expect(two.counts.must_find_matched).toBe(2);
    expect(two.counts.true_positives).toBe(1);
    const dup = score([must('a.ts', 5)], [finding({ file: 'a.ts', start_line: 5, id: 'x' }), finding({ file: 'a.ts', start_line: 5, id: 'y' })]);
    // Expected: matched counts expectations, TP counts findings.
    expect(dup.counts.must_find_matched).toBe(1);
    expect(dup.counts.true_positives).toBe(2);
  });

  it('reports different files as no match', () => {
    const r = score([must('a.ts', 5)], [finding({ file: 'b.ts', start_line: 5 })]);
    // Expected: no match across files.
    expect(r.counts.must_find_matched).toBe(0);
  });
});

describe('scoreCase pass rules (AC-29, AC-30, AC-31, AC-92)', () => {
  it('fails when a must_not_flag is hit and counts it as a hit, not a TP', () => {
    const r = score([mustNot('a.ts', 9)], [finding({ file: 'a.ts', start_line: 9 })]);
    // Expected: 1 hit, 0 TP, 0 unexpected, fail.
    expect(r.counts).toMatchObject({ must_not_flag_hits: 1, true_positives: 0, unexpected_findings: 0 });
    expect(r.status).toBe('fail');
  });

  it('a finding on both kinds counts as a hit and still matches the must_find (AC-92)', () => {
    const r = score([must('a.ts', 5), mustNot('a.ts', 5)], [finding({ file: 'a.ts', start_line: 5 })]);
    // Expected: must_find matched, hit counted, no TP, case fails because of the hit.
    expect(r.counts).toMatchObject({ must_find_matched: 1, must_not_flag_hits: 1, true_positives: 0 });
    expect(r.status).toBe('fail');
  });

  it('passes with all must_find matched and no hits; extra findings are unexpected only', () => {
    const r = score([must('a.ts', 5)], [finding({ file: 'a.ts', start_line: 5 }), finding({ file: 'a.ts', start_line: 50 })]);
    // Expected: pass, one unexpected.
    expect(r.status).toBe('pass');
    expect(r.counts.unexpected_findings).toBe(1);
  });

  it('the [] case passes with zero findings and fails with one', () => {
    // Expected: no expectations => pass iff nothing kept.
    expect(score([], []).status).toBe('pass');
    const one = score([], [finding({ file: 'a.ts', start_line: 1 })]);
    expect(one.status).toBe('fail');
    expect(one.counts.unexpected_findings).toBe(1);
  });

  it('scores recall/precision on kept only, ignoring dropped findings', () => {
    const dropped = finding({ file: 'a.ts', start_line: 5 });
    const r = score([must('a.ts', 5)], [], [dropped]);
    // Expected: dropped finding does not satisfy the must_find.
    expect(r.counts.must_find_matched).toBe(0);
    expect(r.got_count).toBe(0);
    expect(r.expected_count).toBe(1);
  });
});

describe('scoreCase grounding (AC-35, AC-36)', () => {
  it('grounds on kept and dropped findings alike, by start_line in a new-side range', () => {
    const k = finding({ file: 'a.ts', start_line: 10 });
    const outside = finding({ file: 'a.ts', start_line: 99, kind: 'lethal_trifecta' });
    const r = score([], [k], [outside], ranges({ 'a.ts': [[10, 12]] }));
    // Expected: no kind exemption; 1 grounded of 2 returned; kept flag per finding.
    expect(r.counts).toMatchObject({ findings_returned: 2, findings_grounded: 1, invalid_citations: 1 });
    expect(r.findings.map((f) => [f.kept, f.grounded])).toEqual([
      [true, true],
      [false, false],
    ]);
  });

  it('treats a file with no ranges as ungrounded', () => {
    const r = score([], [finding({ file: 'zzz.ts', start_line: 1 })]);
    // Expected: invalid citation.
    expect(r.counts.invalid_citations).toBe(1);
  });
});

const counts = (over: Partial<EvalCaseCounts>): EvalCaseCounts => ({
  must_find_total: 0,
  must_find_matched: 0,
  true_positives: 0,
  must_not_flag_hits: 0,
  unexpected_findings: 0,
  findings_returned: 0,
  findings_grounded: 0,
  invalid_citations: 0,
  ...over,
});

describe('aggregateRun (AC-37)', () => {
  it('sums over non-error cases and ignores errors', () => {
    const m = aggregateRun([
      { status: 'pass', counts: counts({ must_find_total: 2, must_find_matched: 1, true_positives: 1, must_not_flag_hits: 1, findings_returned: 4, findings_grounded: 3, invalid_citations: 1, unexpected_findings: 2 }) },
      { status: 'fail', counts: counts({ must_find_total: 2, must_find_matched: 2, true_positives: 2, findings_returned: 2, findings_grounded: 2 }) },
      { status: 'error', counts: null },
    ]);
    // Expected: recall 3/4, precision 3/4 (3 TP, 1 hit), citations 5/6.
    expect(m.recall).toBe(0.75);
    expect(m.precision).toBe(0.75);
    expect(m.citation_accuracy).toBeCloseTo(5 / 6);
    expect(m.invalid_citations).toBe(1);
    expect(m.unexpected_findings).toBe(2);
  });

  it('gives null for every ratio when all cases errored', () => {
    const m = aggregateRun([{ status: 'error', counts: null }, { status: 'error', counts: null }]);
    // Expected: all metrics n/a, sums zero.
    expect(m).toEqual({ recall: null, precision: null, citation_accuracy: null, invalid_citations: 0, unexpected_findings: 0 });
  });

  it('gives null where only the denominator is zero', () => {
    const m = aggregateRun([{ status: 'pass', counts: counts({}) }]);
    // Expected: no must_find, no TP/hits, no findings => all null.
    expect(m.recall).toBeNull();
    expect(m.precision).toBeNull();
    expect(m.citation_accuracy).toBeNull();
  });
});

describe('aggregateCost (AC-50)', () => {
  it('is null and not partial when every cost is unknown', () => {
    // Expected: unknown stays unknown, never 0.
    expect(aggregateCost([null, null])).toEqual({ usd: null, partial: false });
    expect(aggregateCost([])).toEqual({ usd: null, partial: false });
  });
  it('sums known costs and flags partial when some are null', () => {
    expect(aggregateCost([0.5, null, 0.25])).toEqual({ usd: 0.75, partial: true });
  });
  it('sums fully known costs', () => {
    expect(aggregateCost([0.5, 0.25])).toEqual({ usd: 0.75, partial: false });
  });
});

const metrics = (recall: number | null, precision: number | null, citation: number | null): EvalMetrics => ({
  recall,
  precision,
  citation_accuracy: citation,
  invalid_citations: 0,
  unexpected_findings: 0,
});

describe('metricDeltas / regressions (AC-69, AC-70)', () => {
  it('computes latest - previous and null when either side is null', () => {
    const d = metricDeltas(metrics(0.5, null, 1), metrics(0.25, 0.5, null));
    // Expected: only recall has both sides.
    expect(d).toEqual({ recall: 0.25, precision: null, citation_accuracy: null });
  });

  it('includes a drop of exactly 2.0 pp and excludes 1.99 pp', () => {
    const at = regressions({ metrics: metrics(0.78, null, null), dataset_version: 3 }, { metrics: metrics(0.8, null, null), dataset_version: 3 });
    const below = regressions({ metrics: metrics(0.7801, null, null), dataset_version: 3 }, { metrics: metrics(0.8, null, null), dataset_version: 3 });
    // Expected: 0.8 - 0.78 = exactly 2pp after rounding; 1.99pp is not a regression.
    expect(at).toEqual([{ metric: 'recall', drop_pp: 2 }]);
    expect(below).toEqual([]);
  });

  it('skips null metrics and improvements', () => {
    const r = regressions(
      { metrics: metrics(null, 0.9, 0.5), dataset_version: 1 },
      { metrics: metrics(0.9, 0.5, 0.9), dataset_version: 1 },
    );
    // Expected: only citation_accuracy dropped (40 pp).
    expect(r).toEqual([{ metric: 'citation_accuracy', drop_pp: 40 }]);
  });

  it('returns none for a different dataset_version or a missing run', () => {
    const l = { metrics: metrics(0, 0, 0), dataset_version: 2 };
    const p = { metrics: metrics(1, 1, 1), dataset_version: 1 };
    // Expected: incomparable runs report no regression.
    expect(regressions(l, p)).toEqual([]);
    expect(regressions(null, p)).toEqual([]);
    expect(regressions(l, null)).toEqual([]);
  });
});

describe('compareSkills (AC-73)', () => {
  const s = (id: string, version: number) => ({ id, name: `n-${id}`, version });
  it('reports added, removed and version_changed', () => {
    const r = compareSkills([s('a', 1), s('b', 1), s('c', 1)], [s('a', 2), s('c', 1), s('d', 4)]);
    // Expected: a changed, d added, b removed.
    expect(r).toEqual([
      { id: 'a', name: 'n-a', change: 'version_changed', old_version: 1, new_version: 2 },
      { id: 'd', name: 'n-d', change: 'added', old_version: null, new_version: 4 },
      { id: 'b', name: 'n-b', change: 'removed', old_version: 1, new_version: null },
    ]);
  });
  it('returns [] for identical sets and null when either side is null', () => {
    expect(compareSkills([s('a', 1)], [s('a', 1)])).toEqual([]);
    expect(compareSkills(null, [s('a', 1)])).toBeNull();
    expect(compareSkills([s('a', 1)], null)).toBeNull();
  });
});

describe('isSameConfig (AC-90)', () => {
  const base = { provider: 'openai' as const, model: 'm', system_prompt: 'p' };
  const cur = (ids: string[]) => ({ ...base, skills: ids.map((id) => ({ id })) });
  it('compares skill ids in order when recorded', () => {
    const snap = { ...base, skills: [{ id: 'a', name: 'a', version: 1 }, { id: 'b', name: 'b', version: 1 }] };
    // Expected: same order true; reordered or different length false.
    expect(isSameConfig(snap, cur(['a', 'b']))).toBe(true);
    expect(isSameConfig(snap, cur(['b', 'a']))).toBe(false);
    expect(isSameConfig(snap, cur(['a']))).toBe(false);
  });
  it('ignores skills when the snapshot has none recorded (null)', () => {
    // Expected: only prompt/provider/model count.
    expect(isSameConfig({ ...base, skills: null }, cur(['x']))).toBe(true);
    expect(isSameConfig({ ...base, skills: null, model: 'other' }, cur([]))).toBe(false);
    expect(isSameConfig({ ...base, skills: null, system_prompt: 'q' }, cur([]))).toBe(false);
    expect(isSameConfig({ ...base, skills: null, provider: 'anthropic' }, cur([]))).toBe(false);
  });
});

describe('skillDrift (D15)', () => {
  const snap = [
    { id: 'b', name: 'B', version: 1 },
    { id: 'a', name: 'A', version: 2 },
    { id: 'c', name: 'C', version: 3 },
  ];
  it('reports changed and missing skills in snapshot order', () => {
    const d = skillDrift(snap, [{ id: 'a', name: 'A', version: 5 }, { id: 'c', name: 'C', version: 3 }]);
    // Expected: b missing (null) first, then a changed; c unchanged is omitted.
    expect(d).toEqual([
      { id: 'b', name: 'B', run_version: 1, current_version: null },
      { id: 'a', name: 'A', run_version: 2, current_version: 5 },
    ]);
  });
  it('returns [] with no drift or a null snapshot', () => {
    expect(skillDrift(snap, snap)).toEqual([]);
    expect(skillDrift(null, snap)).toEqual([]);
  });
});
