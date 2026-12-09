/**
 * Pure: new-side changed line ranges of a stored patch (`pr_files.patch` starts at the
 * first `@@`, no `diff --git` / `+++` header; server/INSIGHTS.md:14).
 */
export interface Range {
  start: number;
  end: number;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Merged runs of `+` lines in new-file numbers. A deletion-only hunk yields the anchor
 * `[c, c]` (c = new-side start of the hunk). `null` = unknown (null/empty patch, or no hunk
 * header at all); `[]` = hunks without any change.
 */
export function newSideChangedRanges(patch: string | null | undefined): Range[] | null {
  if (patch == null || patch.trim() === '') return null;
  const lines = patch.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();

  const runs: Range[] = [];
  let sawHunk = false;
  let inHunk = false;
  let newLine = 0;
  let hunkStart = 0;
  let hunkAdds = false;
  let hunkDels = false;
  let run: Range | null = null;

  const closeRun = (): void => {
    if (run) runs.push(run);
    run = null;
  };
  const closeHunk = (): void => {
    closeRun();
    if (inHunk && hunkDels && !hunkAdds) {
      const c = Math.max(hunkStart, 1);
      runs.push({ start: c, end: c });
    }
    inHunk = false;
  };

  for (const line of lines) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      closeHunk();
      sawHunk = true;
      inHunk = true;
      newLine = Number(header[1]);
      hunkStart = newLine;
      hunkAdds = false;
      hunkDels = false;
      continue;
    }
    if (!inHunk) continue;
    const c = line[0];
    if (c === '+') {
      hunkAdds = true;
      if (run) (run as Range).end = newLine;
      else run = { start: newLine, end: newLine };
      newLine++;
    } else if (c === '-') {
      hunkDels = true; // does not advance the new side, does not split a run
    } else if (c === '\\') {
      // "\ No newline at end of file"
    } else {
      closeRun();
      newLine++;
    }
  }
  closeHunk();
  if (!sawHunk) return null;

  runs.sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const r of runs) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end + 1) prev.end = Math.max(prev.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}
