import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pkg from '../package.json';
import { RunnerError } from './errors.js';

/**
 * Runner version (AC-136, E4): `<package.json version>+<first 12 hex of the
 * sha256 of the runner's own bundle file>`. The server computes the same string
 * from `dist/package.json` + `dist/index.js`, so a studio-side comparison of the
 * installed runner and the artifact's `runner_version` is exact.
 */

/** Imported JSON is inlined by ncc, so this works in the single-file bundle. */
export const RUNNER_PACKAGE_VERSION: string = pkg.version;

/** Reads the bytes of the running bundle (`node <bundle>.js` → `process.argv[1]`). */
function readOwnBundle(): Buffer {
  const own = process.argv[1];
  if (!own) throw new RunnerError('Cannot determine the runner bundle path (process.argv[1] is empty)');
  try {
    return readFileSync(own);
  } catch (err) {
    throw new RunnerError(`Cannot read the runner bundle for its version hash: ${(err as Error).message}`);
  }
}

/** `readBundle` is injected in tests (unbundled: argv[1] is the test runner). */
export function runnerVersion(readBundle: () => Buffer | string = readOwnBundle): string {
  const hash = createHash('sha256').update(readBundle()).digest('hex').slice(0, 12);
  return `${RUNNER_PACKAGE_VERSION}+${hash}`;
}
