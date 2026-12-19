import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RunnerBundleMissingError } from './errors.js';

export { RunnerBundleMissingError } from './errors.js';

/** Structurally satisfies `RunnerBundleSource` (modules/ci-export/types.ts). */
export interface RunnerBundle {
  indexJs: string;
  packageJson: string;
  /** `<package.json version>+<first 12 hex of sha256(index.js)>` (E4). */
  runnerVersion: string;
}

const SEMVER_RE = /^\d+\.\d+\.\d+$/;

async function readNonEmpty(path: string): Promise<Buffer> {
  let text: Buffer;
  try {
    text = await readFile(path);
  } catch {
    throw new RunnerBundleMissingError();
  }
  if (text.toString('utf8').trim().length === 0) throw new RunnerBundleMissingError();
  return text;
}

/**
 * Reads the built runner from `dir` on every call: a "missing" result is never
 * cached, so a later `pnpm build` is picked up without a server restart.
 */
export class FsRunnerBundleSource {
  constructor(private dir: string) {}

  async read(): Promise<RunnerBundle> {
    const indexBytes = await readNonEmpty(join(this.dir, 'index.js'));
    const packageJson = (await readNonEmpty(join(this.dir, 'package.json'))).toString('utf8');
    const indexJs = indexBytes.toString('utf8');
    let version: unknown;
    try {
      version = (JSON.parse(packageJson) as { version?: unknown }).version;
    } catch {
      throw new RunnerBundleMissingError();
    }
    if (typeof version !== 'string' || !SEMVER_RE.test(version)) throw new RunnerBundleMissingError();
    const hash = createHash('sha256').update(indexBytes).digest('hex').slice(0, 12);
    return { indexJs, packageJson, runnerVersion: `${version}+${hash}` };
  }
}
