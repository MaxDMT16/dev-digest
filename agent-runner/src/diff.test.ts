import { describe, it, expect } from 'vitest';
import { parseUnifiedDiff } from '@devdigest/reviewer-core';
import { stripIgnoredFiles } from './diff.js';

/**
 * `stripIgnoredFiles` tests. The unified-diff parser itself is shared
 * (`@devdigest/reviewer-core`, covered by `reviewer-core/test/parse-unified-diff.test.ts`).
 */
export const FIXTURE_DIFF_RAW = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -9,3 +9,4 @@
 host: 'localhost',
+apiKey: 'sk_live_abcdef123456',
 port: 3000,
 timeout: 30,
`;

describe('stripIgnoredFiles', () => {
  const raw = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -1,1 +1,2 @@
 keep me
+real change
diff --git a/.devdigest/runner/index.js b/.devdigest/runner/index.js
--- a/.devdigest/runner/index.js
+++ b/.devdigest/runner/index.js
@@ -1,1 +1,1 @@
-old bundle
+new bundle
diff --git a/.github/workflows/devdigest-review-security.yml b/.github/workflows/devdigest-review-security.yml
--- a/.github/workflows/devdigest-review-security.yml
+++ b/.github/workflows/devdigest-review-security.yml
@@ -1,1 +1,2 @@
 name: DevDigest Review
+on: pull_request
`;

  it('drops the .devdigest/ runner bundle (the source of the GitHub 422)', () => {
    const files = parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);
    expect(files).not.toContain('.devdigest/runner/index.js');
  });

  it('drops the generated devdigest-review-*.yml workflow', () => {
    const files = parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);
    expect(files).not.toContain('.github/workflows/devdigest-review-security.yml');
  });

  it('keeps the target repo files untouched', () => {
    const diff = parseUnifiedDiff(stripIgnoredFiles(raw));
    expect(diff.files.map((f) => f.path)).toEqual(['src/config.ts']);
    expect(diff.files[0]!.additions).toBe(1);
    // the kept section's content survives verbatim
    expect(diff.raw).toContain('+real change');
    expect(diff.raw).not.toContain('new bundle');
  });

  it('is a no-op when nothing is ignored', () => {
    expect(stripIgnoredFiles(FIXTURE_DIFF_RAW)).toBe(FIXTURE_DIFF_RAW);
  });
});

const section = (path: string, body = ' x\n+y\n') =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,2 @@\n${body}`;
const pathsOf = (raw: string) => parseUnifiedDiff(stripIgnoredFiles(raw)).files.map((f) => f.path);

describe('stripIgnoredFiles: path derivation and the exact ignore set', () => {
  it('keeps a file whose directory name spoofs an ignored path in the header', () => {
    expect(pathsOf(section('src/a b/.devdigest/evil.ts'))).toEqual(['src/a b/.devdigest/evil.ts']);
  });

  it("keeps the target repo's other workflows", () => {
    expect(pathsOf(section('.github/workflows/ci.yml') + section('src/a.ts'))).toEqual([
      '.github/workflows/ci.yml',
      'src/a.ts',
    ]);
  });

  it('drops every exported DevDigest path', () => {
    const raw = [
      '.devdigest/runner/index.js',
      '.devdigest/agents/sec.yaml',
      '.devdigest/skills/s.md',
      '.devdigest/memory.jsonl',
      '.github/workflows/devdigest-review-sec.yml',
      'src/keep.ts',
    ]
      .map((p) => section(p))
      .join('');
    expect(pathsOf(raw)).toEqual(['src/keep.ts']);
  });

  it('keeps unexported .devdigest paths (not DevDigest artifacts)', () => {
    expect(pathsOf(section('.devdigest/notes.md'))).toEqual(['.devdigest/notes.md']);
  });

  it('drops a deletion of an ignored file and keeps a deletion of another', () => {
    const del = (p: string) =>
      `diff --git a/${p} b/${p}\ndeleted file mode 100644\n--- a/${p}\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x\n`;
    expect(stripIgnoredFiles(del('.devdigest/runner/index.js'))).toBe('');
    expect(stripIgnoredFiles(del('src/gone.ts'))).toContain('src/gone.ts');
  });

  it('decides a rename by its new path', () => {
    const ren = (from: string, to: string) =>
      `diff --git a/${from} b/${to}\nsimilarity index 100%\nrename from ${from}\nrename to ${to}\n`;
    expect(stripIgnoredFiles(ren('old.js', '.devdigest/runner/index.js'))).toBe('');
    expect(stripIgnoredFiles(ren('.devdigest/runner/index.js', 'src/new.js'))).toContain('rename to src/new.js');
  });

  it('handles binary sections (no +++ line), including paths with spaces', () => {
    const bin = (p: string) => `diff --git a/${p} b/${p}\nBinary files a/${p} and b/${p} differ\n`;
    expect(stripIgnoredFiles(bin('.devdigest/runner/blob.bin'))).toBe('');
    expect(stripIgnoredFiles(bin('src/a b/.devdigest/runner/blob.bin'))).toContain('Binary files');
    expect(stripIgnoredFiles(bin('assets/logo.png'))).toContain('assets/logo.png');
  });

  it('does not read hunk content as headers', () => {
    const raw = section('src/a.ts', ' x\n+++ b/.devdigest/runner/x\n');
    expect(stripIgnoredFiles(raw)).toBe(raw);
  });
});

