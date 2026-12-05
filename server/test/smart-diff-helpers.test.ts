import { describe, it, expect } from 'vitest';
import { SmartDiffResponse } from '@devdigest/shared';
import { buildSmartDiff } from '../src/modules/smart-diff/helpers.js';

const f = (path: string, additions = 1, deletions = 0) => ({ path, additions, deletions });

describe('buildSmartDiff', () => {
  it('always returns 5 groups in order, empty ones with files: []', () => {
    const out = buildSmartDiff([], []);
    expect(out.groups.map((g) => g.role)).toEqual([
      'core',
      'tests',
      'wiring',
      'docs',
      'boilerplate',
    ]);
    expect(out.groups.every((g) => g.files.length === 0)).toBe(true);
    expect(out.split_suggestion).toEqual({ too_big: false, total_lines: 0, proposed_splits: [] });
  });

  it('groups by role, sorts by path, dedupes and sorts finding lines', () => {
    const out = buildSmartDiff(
      [f('src/b.ts'), f('src/a.ts'), f('package-lock.json'), f('docs/x.md')],
      [
        { file: 'src/a.ts', startLine: 12 },
        { file: 'src/a.ts', startLine: 3 },
        { file: 'src/a.ts', startLine: 12 },
        { file: 'not-in-pr.ts', startLine: 1 },
      ],
    );
    const core = out.groups[0]!.files;
    expect(core.map((x) => x.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(core[0]!.finding_lines).toEqual([3, 12]);
    expect(core[1]!.finding_lines).toEqual([]);
    expect(core[0]!.pseudocode_summary).toBeNull();
    expect(out.groups[3]!.files.map((x) => x.path)).toEqual(['docs/x.md']);
    expect(out.groups[4]!.files.map((x) => x.path)).toEqual(['package-lock.json']);
    expect(SmartDiffResponse.parse(out)).toEqual(out);
  });

  it('sums total_lines and flags too_big only above 1000', () => {
    expect(buildSmartDiff([f('a.ts', 600, 400)], []).split_suggestion).toMatchObject({
      total_lines: 1000,
      too_big: false,
    });
    expect(buildSmartDiff([f('a.ts', 600, 401)], []).split_suggestion).toMatchObject({
      total_lines: 1001,
      too_big: true,
    });
  });
});
