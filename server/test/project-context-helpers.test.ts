import { describe, expect, it } from 'vitest';
import {
  applyRunBudget,
  checkAttachmentPath,
  classifyDocPath,
  countUsedBy,
  cutUtf8,
  estimateTokens,
  mergeRunPaths,
  toProjectDoc,
} from '../src/modules/project-context/helpers.js';

describe('classifyDocPath (AC-1..4)', () => {
  it('classifies by innermost doc folder', () => {
    expect(classifyDocPath('docs/specs/a.md', [])).toBe('specs');
    expect(classifyDocPath('specs/docs/a.md', [])).toBe('docs');
    expect(classifyDocPath('pkg/insights/x.MD', [])).toBe('insights');
    expect(classifyDocPath('docs/a.md', [])).toBe('docs');
  });
  it('excludes plans, non-md and files outside doc folders', () => {
    expect(classifyDocPath('docs/plans/x.md', [])).toBeNull();
    expect(classifyDocPath('plans/specs/x.md', [])).toBeNull();
    expect(classifyDocPath('docs/a.txt', [])).toBeNull();
    expect(classifyDocPath('README.md', [])).toBeNull();
    expect(classifyDocPath('src/a.md', [])).toBeNull();
  });
  it('honours roots', () => {
    expect(classifyDocPath('packages/app/docs/a.md', ['packages/app'])).toBe('docs');
    expect(classifyDocPath('docs/a.md', ['packages/app'])).toBeNull();
    expect(classifyDocPath('packages/app2/docs/a.md', ['packages/app'])).toBeNull();
  });
});

describe('checkAttachmentPath (AC-51)', () => {
  it('accepts a plain doc path', () => {
    expect(checkAttachmentPath('docs/specs/a.md', [])).toBe('ok');
  });
  it.each([
    '/docs/a.md',
    'C:\\docs\\a.md',
    'C:docs/a.md',
    'docs\\a.md',
    'docs/a\0.md',
    'docs/a\n.md',
    'docs/"a.md',
    'docs/../docs/a.md',
    'docs/a.txt',
    'src/a.md',
    'docs/plans/a.md',
    '',
  ])('rejects %j', (p) => {
    expect(checkAttachmentPath(p, [])).toBe('unsafe');
  });
  it('rejects paths outside roots', () => {
    expect(checkAttachmentPath('docs/a.md', ['app'])).toBe('unsafe');
    expect(checkAttachmentPath('app/docs/a.md', ['app'])).toBe('ok');
  });
});

describe('run helpers', () => {
  it('mergeRunPaths dedupes keeping first position', () => {
    expect(mergeRunPaths(['a', 'b'], [['c', 'a'], ['d', 'b']])).toEqual(['a', 'b', 'c', 'd']);
    expect(mergeRunPaths([], [['x'], ['x', 'y']])).toEqual(['x', 'y']);
  });
  it('applyRunBudget skips the first that does not fit and all later ones', () => {
    const items = [{ tokens: 10 }, { tokens: 20 }, { tokens: 5 }, { tokens: 1 }];
    const r = applyRunBudget(items, 30);
    expect(r.kept).toEqual([{ tokens: 10 }, { tokens: 20 }]);
    expect(r.overflow).toEqual([{ tokens: 5 }, { tokens: 1 }]);
    expect(applyRunBudget(items, 100).overflow).toEqual([]);
  });
  it('estimateTokens is ceil(bytes/4)', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(1)).toBe(1);
    expect(estimateTokens(8)).toBe(2);
    expect(estimateTokens(9)).toBe(3);
  });
  it('cutUtf8 never splits a multi-byte character', () => {
    const s = 'aé€😀b'; // 1 + 2 + 3 + 4 + 1 bytes
    expect(cutUtf8(s, 100)).toBe(s);
    expect(cutUtf8(s, 1)).toBe('a');
    expect(cutUtf8(s, 2)).toBe('a');
    expect(cutUtf8(s, 3)).toBe('aé');
    expect(cutUtf8(s, 5)).toBe('aé');
    expect(cutUtf8(s, 6)).toBe('aé€');
    expect(cutUtf8(s, 9)).toBe('aé€');
    expect(cutUtf8(s, 10)).toBe('aé€😀');
    expect(cutUtf8(s, 0)).toBe('');
  });
  it('countUsedBy counts an agent once per path', () => {
    const skills = new Map([['s1', ['a.md', 'b.md']], ['s2', ['b.md']]]);
    const counts = countUsedBy(
      [
        { ownPaths: ['a.md'], skillIds: ['s1', 's2'] }, // a via own+s1, b via s1+s2: once each
        { ownPaths: [], skillIds: ['s2'] },
        { ownPaths: ['c.md'], skillIds: [] },
      ],
      skills,
    );
    expect(counts.get('a.md')).toBe(1);
    expect(counts.get('b.md')).toBe(2);
    expect(counts.get('c.md')).toBe(1);
    expect(counts.get('zzz')).toBeUndefined();
  });
  it('toProjectDoc splits name and dir', () => {
    expect(toProjectDoc({ path: 'docs/specs/a.md', size: 9 }, 'specs', 2)).toEqual({
      path: 'docs/specs/a.md',
      name: 'a.md',
      dir: 'docs/specs',
      type: 'specs',
      size_bytes: 9,
      tokens: 3,
      used_by: 2,
    });
    expect(toProjectDoc({ path: 'a.md', size: 0 }, 'docs', 0).dir).toBe('');
  });
});
