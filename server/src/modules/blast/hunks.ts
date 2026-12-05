/**
 * Pure: old-side line ranges of a unified-diff patch (as stored in
 * `pr_files.patch`: starts at the first `@@`, no `diff --git` / `+++` header).
 */

export interface LineRange {
  start: number;
  end: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/;

/**
 * One range per hunk, in old-file (pre-change) line numbers.
 * - Leading/trailing context lines are trimmed: the range spans the first to the
 *   last removed line (a pure insertion is anchored at the neighbouring old line).
 * - A new file (`-0,0`) and a hunk without any change yield no range.
 */
export function oldSideRanges(patch: string): LineRange[] {
  const ranges: LineRange[] = [];
  let oldLine = 0;
  let inHunk = false;
  let first = 0;
  let last = 0;
  let anchor = 0;

  const flush = (): void => {
    if (!inHunk) return;
    if (first > 0) ranges.push({ start: first, end: last });
    else if (anchor > 0) ranges.push({ start: anchor, end: anchor });
    inHunk = false;
  };

  for (const line of patch.split('\n')) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      flush();
      const a = Number(header[1]);
      const b = header[2] === undefined ? 1 : Number(header[2]);
      if (a === 0 && b === 0) continue; // new file: nothing on the old side
      inHunk = true;
      oldLine = a;
      first = 0;
      last = 0;
      anchor = 0;
      continue;
    }
    if (!inHunk) continue;
    const c = line[0];
    if (c === ' ') {
      oldLine++;
    } else if (c === '-') {
      if (first === 0) first = oldLine;
      last = oldLine;
      oldLine++;
    } else if (c === '+') {
      // Insertion sits between old lines (oldLine - 1) and oldLine; prefer the previous one.
      if (anchor === 0) anchor = oldLine > 1 ? oldLine - 1 : oldLine;
    }
    // '\ No newline at end of file' and empty trailing lines: ignored.
  }
  flush();
  return ranges;
}
