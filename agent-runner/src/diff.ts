/**
 * Exact DevDigest-exported paths whose diff sections are dropped BEFORE review.
 * These are DevDigest's own artifacts, not the target repo's code:
 *
 *  - `.devdigest/runner/` — the ncc runner bundle (`.devdigest/runner/index.js`), a single
 *    minified megafile. GitHub rejects an inline comment on such a file with 422 "diff too
 *    large" and — because a review is all-or-nothing — fails the ENTIRE review. It only ever
 *    appears in the diff of the export/update PR itself, which would otherwise never post a
 *    passing review.
 *  - `.devdigest/agents/`, `.devdigest/skills/`, `.devdigest/memory.jsonl` — the checked-in
 *    agent config.
 *  - `.github/workflows/devdigest-review-*.yml` — the generated workflows. The target repo's
 *    OTHER workflows are NOT ignored: a change to them is reviewable code.
 *
 * Stripping them from the RAW diff (not just the parsed file list) matters: single-pass
 * review feeds `diff.raw` straight to the model (`reviewer-core/review/run.ts`), so
 * filtering only `files` would still spend tokens on — and let the model cite — them.
 */
export const IGNORED_DIFF_PREFIXES = ['.devdigest/runner/', '.devdigest/agents/', '.devdigest/skills/'] as const;
const IGNORED_DIFF_FILES = ['.devdigest/memory.jsonl'] as const;
const WORKFLOW_PREFIX = '.github/workflows/devdigest-review-';

export function isIgnoredDiffPath(path: string): boolean {
  if (IGNORED_DIFF_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if ((IGNORED_DIFF_FILES as readonly string[]).includes(path)) return true;
  return path.startsWith(WORKFLOW_PREFIX) && path.endsWith('.yml') && !path.slice(WORKFLOW_PREFIX.length).includes('/');
}

const DEV_NULL = '/dev/null';
const stripTimestamp = (p: string): string => p.split('\t')[0]!.trim();

/**
 * The file a `diff --git` section is about, or `''` when it cannot be told (such a section is
 * KEPT: unknown means reviewed). The path comes from the section's own `+++ b/` / `--- a/` /
 * `rename to` lines, never from the greedy `diff --git a/x b/y` header: a file called
 * `src/a b/.devdigest/evil.ts` would otherwise look like `.devdigest/evil.ts`.
 */
function sectionPath(section: string[]): string {
  let minus = '';
  let plus = '';
  let renameTo = '';
  for (let i = 1; i < section.length; i++) {
    const line = section[i]!;
    if (line.startsWith('@@')) break; // hunk bodies can contain anything
    if (line.startsWith('+++ ')) plus = stripTimestamp(line.slice(4));
    else if (line.startsWith('--- ')) minus = stripTimestamp(line.slice(4));
    else if (line.startsWith('rename to ')) renameTo = line.slice('rename to '.length);
  }
  if (plus && plus !== DEV_NULL) return plus.startsWith('b/') ? plus.slice(2) : '';
  if (plus === DEV_NULL && minus.startsWith('a/')) return minus.slice(2); // deletion
  if (renameTo) return renameTo;
  // Binary / mode-only sections have no ---/+++. Without a rename both sides are the same path:
  // `diff --git a/<P> b/<P>`, so P is recoverable even when it contains spaces.
  const rest = section[0]!.slice('diff --git '.length);
  const p = (rest.length - 5) / 2;
  if (Number.isInteger(p) && p > 0 && rest.startsWith('a/') && rest.slice(2, 2 + p) === rest.slice(2 + p + 3)) {
    return rest.slice(2, 2 + p);
  }
  return '';
}

/**
 * Remove whole `diff --git` sections for ignored paths from a raw unified diff, keeping the
 * raw text and the later-parsed file list consistent.
 */
export function stripIgnoredFiles(raw: string): string {
  const kept: string[] = [];
  let section: string[] = [];
  const flush = (): void => {
    if (section.length === 0) return;
    const path = section[0]!.startsWith('diff --git ') ? sectionPath(section) : '';
    if (!path || !isIgnoredDiffPath(path)) kept.push(...section);
    section = [];
  };
  for (const line of raw.split('\n')) {
    if (line.startsWith('diff --git ')) flush();
    section.push(line);
  }
  flush();
  return kept.join('\n');
}
