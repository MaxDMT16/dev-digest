import { describe, it, expect } from 'vitest';
import { CI_RUNNER_VERSION_RE } from '@devdigest/shared';
import { runnerVersion, RUNNER_PACKAGE_VERSION } from './version.js';
import { RunnerError } from './errors.js';
import pkg from '../package.json';

describe('runnerVersion (AC-136)', () => {
  it('is <package version>+<first 12 hex of sha256 of the bundle bytes>', () => {
    // sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(runnerVersion(() => 'abc')).toBe(`${pkg.version}+ba7816bf8f01`);
    expect(runnerVersion(() => Buffer.from('abc'))).toBe(`${pkg.version}+ba7816bf8f01`);
  });

  it('matches the contract regex and the package version is 1.0.0', () => {
    expect(RUNNER_PACKAGE_VERSION).toBe('1.0.0');
    expect(runnerVersion(() => 'any bytes')).toMatch(CI_RUNNER_VERSION_RE);
  });

  it('changes when the bundle content changes', () => {
    expect(runnerVersion(() => 'a')).not.toBe(runnerVersion(() => 'b'));
  });

  it('propagates a reader failure (the run then hard-fails)', () => {
    expect(() =>
      runnerVersion(() => {
        throw new RunnerError('cannot read');
      }),
    ).toThrow(RunnerError);
  });
});
