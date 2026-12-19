/**
 * Eval scoring purity (modules/eval/scoring.ts, constants.ts): AC-27, AC-29, AC-31, AC-33.
 * Static check: no outward imports or I/O tokens. Behaviour check: sync plain values, fixed matching rules.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import type { EvalExpectation, Finding } from '@devdigest/shared';
import { aggregateRun, scoreCase } from '../src/modules/eval/scoring.js';

const readSource = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/modules/eval/${name}`, import.meta.url)), 'utf8');

/** Drops comments so doc text ("no adapters") is not mistaken for code. */
const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const importSpecifiers = (src: string): string[] => {
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /(?:^|[\n;])\s*import\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]/g,
  ];
  const out = new Set<string>();
  for (const re of patterns) for (const m of src.matchAll(re)) out.add(m[1] as string);
  return [...out].sort();
};

// Derived from the actual files: scoring.ts takes shared contracts and its own constants only.
const ALLOWED_IMPORTS = new Set(['@devdigest/shared', './constants.js']);
const FORBIDDEN_TOKENS = ['reviewer-core', 'adapters', 'LLMProvider', 'fetch(', 'process.env'];

describe('eval scoring purity, static (AC-33)', () => {
  for (const file of ['scoring.ts', 'constants.ts']) {
    const code = stripComments(readSource(file));

    it(`${file} imports only allowlisted specifiers`, () => {
      const specs = importSpecifiers(code);
      const extra = specs.filter((s) => !ALLOWED_IMPORTS.has(s));

      // No import outside shared contracts and the module's own constants.
      expect(extra).toEqual([]);
    });

    it(`${file} has no reviewer-core, adapter, LLM, network or env access`, () => {
      const found = FORBIDDEN_TOKENS.filter((t) => code.includes(t));

      // None of the forbidden tokens appears in the code.
      expect(found).toEqual([]);
    });
  }

  it('constants.ts imports nothing at all', () => {
    const specs = importSpecifiers(stripComments(readSource('constants.ts')));

    // The constants file is a leaf: zero imports.
    expect(specs).toEqual([]);
  });
});

const finding = (file: string, start_line: number, end_line: number = start_line): Finding => ({
  id: `f-${file}-${start_line}`,
  severity: 'WARNING',
  category: 'bug',
  title: 't',
  file,
  start_line,
  end_line,
  rationale: 'r',
  confidence: 0.9,
});
const must = (file: string, start_line: number, end_line?: number): EvalExpectation => ({
  kind: 'must_find',
  file,
  start_line,
  ...(end_line === undefined ? {} : { end_line }),
});
const mustNot = (file: string, start_line: number): EvalExpectation => ({ kind: 'must_not_flag', file, start_line });
const ranges = new Map<string, Array<[number, number]>>([['a.ts', [[1, 100]]]]);
const score = (expectations: EvalExpectation[], kept: Finding[]) =>
  scoreCase({ expectations, kept, returned: kept, ranges });

describe('eval scoring behaviour (AC-27, AC-29, AC-31, AC-33)', () => {
  it('returns plain values, not Promises', () => {
    const result = score([must('a.ts', 5)], [finding('a.ts', 5)]);
    const metrics = aggregateRun([{ status: result.status, counts: result.counts }]);

    // scoreCase is synchronous.
    expect(result).not.toBeInstanceOf(Promise);

    // aggregateRun is synchronous.
    expect(metrics).not.toBeInstanceOf(Promise);
  });

  it('run A: one must_find hit gives precision 1 and a passing case (AC-29)', () => {
    const result = score([must('a.ts', 5)], [finding('a.ts', 5)]);
    const metrics = aggregateRun([{ status: result.status, counts: result.counts }]);

    // The only finding is a true positive, no must_not_flag hit.
    expect(metrics.precision).toBe(1);

    // The must_find is found.
    expect(metrics.recall).toBe(1);

    // All must_find matched and no hits: case passes.
    expect(result.status).toBe('pass');
  });

  it('run B: a must_not_flag hit drops precision to 0.5 and fails the case (AC-31)', () => {
    const result = score([must('a.ts', 5), mustNot('a.ts', 9)], [finding('a.ts', 5), finding('a.ts', 9)]);
    const metrics = aggregateRun([{ status: result.status, counts: result.counts }]);

    // One true positive and one hit: 1 / (1 + 1).
    expect(metrics.precision).toBe(0.5);

    // The must_find is still found.
    expect(metrics.recall).toBe(1);

    // A must_not_flag hit fails the case.
    expect(result.status).toBe('fail');
  });

  it('a must_find matches only on the same file with overlapping lines (AC-27)', () => {
    const overlap = score([must('a.ts', 5, 8)], [finding('a.ts', 8, 12)]);
    const noOverlap = score([must('a.ts', 5, 8)], [finding('a.ts', 9, 12)]);
    const otherFile = score([must('a.ts', 5)], [finding('b.ts', 5)]);

    // Ranges 5..8 and 8..12 share line 8.
    expect(overlap.counts.must_find_matched).toBe(1);

    // Ranges 5..8 and 9..12 do not overlap.
    expect(noOverlap.counts.must_find_matched).toBe(0);

    // Same line in a different file is not a match.
    expect(otherFile.counts.must_find_matched).toBe(0);
  });
});
