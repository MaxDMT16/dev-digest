import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/platform/config.js';

describe('PROJECT_CONTEXT_ROOTS', () => {
  it('defaults to an empty list', () => {
    expect(loadConfig({}).projectContextRoots).toEqual([]);
    expect(loadConfig({ PROJECT_CONTEXT_ROOTS: '' }).projectContextRoots).toEqual([]);
  });
  it('splits, trims, strips ./ and trailing / and drops empties', () => {
    expect(
      loadConfig({ PROJECT_CONTEXT_ROOTS: ' ./docs/ , packages/app// ,, ./ , . ' }).projectContextRoots,
    ).toEqual(['docs', 'packages/app']);
  });
  it.each(['/abs', 'C:\\x', 'C:x', 'a/../b', '..', '\\x'])('fails at startup for %j', (v) => {
    expect(() => loadConfig({ PROJECT_CONTEXT_ROOTS: `docs,${v}` })).toThrow();
  });
});
