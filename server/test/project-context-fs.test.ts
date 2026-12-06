import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readContainedFile, readContainedFileResult } from '../src/platform/contained-read.js';
import { directoryExists, walkMarkdownFiles } from '../src/platform/md-walk.js';

let base: string;
let root: string;
let outside: string;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pc-fs-'));
  root = join(base, 'clone');
  outside = join(base, 'outside.md');
  await writeFile(outside, 'SECRET');
  for (const d of ['docs/specs', 'docs/plans', '.git/docs', 'node_modules/x/docs', 'sub/insights', 'adir.md']) {
    await mkdir(join(root, d), { recursive: true });
  }
  await writeFile(join(root, 'docs/specs/b.md'), 'bee');
  await writeFile(join(root, 'docs/specs/a.md'), 'a');
  await writeFile(join(root, 'docs/plans/p.md'), 'plan');
  await writeFile(join(root, '.git/docs/a.md'), 'git');
  await writeFile(join(root, 'node_modules/x/docs/b.md'), 'nm');
  await writeFile(join(root, 'sub/insights/i.MD'), 'ins');
  await writeFile(join(root, 'docs/notes.txt'), 'txt');
  await symlink(outside, join(root, 'docs/link.md'));
  await symlink(outside, join(root, 'docs/specs/escape.md'));
  await writeFile(join(root, 'big.md'), 'x'.repeat(100));
  await writeFile(join(root, 'multi.md'), 'aé€😀b');
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('walkMarkdownFiles (AC-5..7)', () => {
  const opts = { excludeDirs: ['.git', 'node_modules'], maxEntries: 10_000 };
  it('lists sorted posix paths, skips excluded dirs, symlinks and non-md', async () => {
    const r = await walkMarkdownFiles(root, opts);
    expect(r.truncated).toBe(false);
    expect(r.files.map((f) => f.path)).toEqual([
      'big.md',
      'docs/plans/p.md',
      'docs/specs/a.md',
      'docs/specs/b.md',
      'multi.md',
      'sub/insights/i.MD',
    ]);
    expect(r.files.find((f) => f.path === 'docs/specs/b.md')?.size).toBe(3);
  });
  it('truncates at maxEntries', async () => {
    const r = await walkMarkdownFiles(root, { ...opts, maxEntries: 3 });
    expect(r.truncated).toBe(true);
    expect(r.files.length).toBeLessThan(6);
  });
  it('returns nothing for a missing root', async () => {
    expect((await walkMarkdownFiles(join(base, 'nope'), opts)).files).toEqual([]);
  });
  it('directoryExists', async () => {
    expect(await directoryExists(root)).toBe(true);
    expect(await directoryExists(join(root, 'big.md'))).toBe(false);
    expect(await directoryExists(join(base, 'nope'))).toBe(false);
  });
});

describe('readContainedFileResult', () => {
  it('ok', async () => {
    expect(await readContainedFileResult(root, 'docs/specs/a.md')).toEqual({
      status: 'ok',
      content: 'a',
      bytes: 1,
      partial: false,
    });
  });
  it('missing', async () => {
    expect(await readContainedFileResult(root, 'docs/none.md')).toEqual({ status: 'missing' });
  });
  it('escape via symlink and via ..', async () => {
    expect(await readContainedFileResult(root, 'docs/link.md')).toEqual({ status: 'escape' });
    expect(await readContainedFileResult(root, '../outside.md')).toEqual({ status: 'escape' });
    expect(await readContainedFileResult(root, '/etc/passwd')).toEqual({ status: 'escape' });
  });
  it('not_file for a directory', async () => {
    expect(await readContainedFileResult(root, 'adir.md')).toEqual({ status: 'not_file' });
  });
  it('too_large without headBytes', async () => {
    expect(await readContainedFileResult(root, 'big.md', { maxBytes: 50 })).toEqual({
      status: 'too_large',
      bytes: 100,
    });
  });
  it('headBytes reads a partial head', async () => {
    const r = await readContainedFileResult(root, 'big.md', { headBytes: 10 });
    expect(r).toEqual({ status: 'ok', content: 'x'.repeat(10), bytes: 100, partial: true });
    const whole = await readContainedFileResult(root, 'big.md', { headBytes: 1000, maxBytes: 5 });
    expect(whole).toMatchObject({ status: 'ok', partial: false, bytes: 100 });
  });
  it('headBytes never ends on a split character', async () => {
    const r = await readContainedFileResult(root, 'multi.md', { headBytes: 5 });
    expect(r).toMatchObject({ status: 'ok', partial: true, content: 'aé' });
  });
  it('readContainedFile is unchanged', async () => {
    expect(await readContainedFile(root, 'docs/specs/a.md')).toBe('a');
    expect(await readContainedFile(root, 'docs/link.md')).toBeNull();
    expect(await readContainedFile(root, 'adir.md')).toBeNull();
  });
});
