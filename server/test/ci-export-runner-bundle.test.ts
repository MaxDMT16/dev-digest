import { afterEach, describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CI_RUNNER_VERSION_RE } from '@devdigest/shared';
import { FsRunnerBundleSource, RunnerBundleMissingError } from '../src/adapters/runner-bundle/fs.js';
import { loadConfig } from '../src/platform/config.js';
import { Container } from '../src/platform/container.js';

// Always a temp dir: the real agent-runner/dist is git-ignored and absent in CI unit jobs.
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'runner-bundle-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const INDEX = 'module.exports = 1;\n';
const PKG = JSON.stringify({ type: 'commonjs', version: '1.2.3' });
const sha12 = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

describe('FsRunnerBundleSource (E4)', () => {
  it('reads both files and computes <version>+<12 hex of sha256(index.js)>', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'index.js'), INDEX);
    writeFileSync(join(dir, 'package.json'), PKG);
    const b = await new FsRunnerBundleSource(dir).read();
    expect(b.indexJs).toBe(INDEX);
    expect(b.packageJson).toBe(PKG);
    expect(b.runnerVersion).toBe(`1.2.3+${sha12(INDEX)}`);
    expect(b.runnerVersion).toMatch(CI_RUNNER_VERSION_RE);
  });

  it.each([
    ['dir missing', () => join(tmp(), 'nope')],
    ['empty dir', () => tmp()],
    ['empty index.js', () => { const d = tmp(); writeFileSync(join(d, 'index.js'), '  \n'); writeFileSync(join(d, 'package.json'), PKG); return d; }],
    ['empty package.json', () => { const d = tmp(); writeFileSync(join(d, 'index.js'), INDEX); writeFileSync(join(d, 'package.json'), ''); return d; }],
    ['package.json without version', () => { const d = tmp(); writeFileSync(join(d, 'index.js'), INDEX); writeFileSync(join(d, 'package.json'), '{}'); return d; }],
    ['package.json not JSON', () => { const d = tmp(); writeFileSync(join(d, 'index.js'), INDEX); writeFileSync(join(d, 'package.json'), 'x'); return d; }],
  ])('throws RunnerBundleMissingError (503) when %s', async (_n, mk) => {
    const err = await new FsRunnerBundleSource(mk()).read().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RunnerBundleMissingError);
    const e = err as RunnerBundleMissingError;
    expect(e.statusCode).toBe(503);
    expect(e.code).toBe('ci_runner_bundle_missing');
    // expect: tells the user how to build it
    expect(e.message).toContain('cd agent-runner && pnpm build');
  });

  it('does not cache a missing bundle: a later build is picked up', async () => {
    const dir = tmp();
    const src = new FsRunnerBundleSource(dir);
    await expect(src.read()).rejects.toBeInstanceOf(RunnerBundleMissingError);
    writeFileSync(join(dir, 'index.js'), INDEX);
    writeFileSync(join(dir, 'package.json'), PKG);
    expect((await src.read()).runnerVersion).toBe(`1.2.3+${sha12(INDEX)}`);
    // and the version follows a rebuilt index.js
    writeFileSync(join(dir, 'index.js'), INDEX + '//2\n');
    expect((await src.read()).runnerVersion).toBe(`1.2.3+${sha12(INDEX + '//2\n')}`);
  });
});

describe('config and container wiring', () => {
  it('defaults the dist dir to <repo>/agent-runner/dist and honours AGENT_RUNNER_DIST_DIR', () => {
    expect(loadConfig({}).agentRunnerDistDir).toMatch(/agent-runner[\\/]dist$/);
    expect(loadConfig({ AGENT_RUNNER_DIST_DIR: '/x/dist' }).agentRunnerDistDir).toBe('/x/dist');
  });

  it('Container.runnerBundle is memoized and overridable', () => {
    const c = new Container(loadConfig({}), {} as never);
    expect(c.runnerBundle).toBe(c.runnerBundle);
    const fake = { read: async () => ({ indexJs: 'a', packageJson: 'b', runnerVersion: '1.0.0+000000000000' }) };
    expect(new Container(loadConfig({}), {} as never, { runnerBundle: fake }).runnerBundle).toBe(fake);
  });
});

// Covers (appended, SPEC-04 gap test): AC-136 the studio's runner version string equals the one the
// runner computes about itself from the same bytes (agent-runner/src/version.ts), so a comparison of
// installed vs artifact runner_version is exact.
describe('runner version parity with the runner itself (AC-136)', () => {
  it('equals the runner own runnerVersion() over the same bytes', async () => {
    const { runnerVersion, RUNNER_PACKAGE_VERSION } = await import('../../agent-runner/src/version.js');
    const dir = tmp();
    const bytes = Buffer.from('// bundle \u00e9\u0000\n// bytes are hashed raw, not as text\n', 'utf8');
    writeFileSync(join(dir, 'index.js'), bytes);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'commonjs', version: RUNNER_PACKAGE_VERSION }));

    const studio = (await new FsRunnerBundleSource(dir).read()).runnerVersion;
    const runner = runnerVersion(() => bytes);

    // Both sides produce the identical string for the same bundle bytes.
    expect(studio).toBe(runner);

    // And it has the shared version format.
    expect(studio).toMatch(CI_RUNNER_VERSION_RE);
  });
});
