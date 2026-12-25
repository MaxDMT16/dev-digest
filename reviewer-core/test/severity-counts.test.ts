import { describe, it, expect } from 'vitest';
import { countBySeverity } from '../src/index.js';

describe('countBySeverity', () => {
  it('returns zero for every severity on empty input', () => {
    expect(countBySeverity([])).toEqual({ CRITICAL: 0, WARNING: 0, SUGGESTION: 0 });
  });

  it('counts findings per severity', () => {
    const f = (severity: 'CRITICAL' | 'WARNING' | 'SUGGESTION') => ({ severity });
    expect(
      countBySeverity([f('CRITICAL'), f('WARNING'), f('WARNING'), f('SUGGESTION'), f('WARNING')]),
    ).toEqual({ CRITICAL: 1, WARNING: 3, SUGGESTION: 1 });
  });
});
