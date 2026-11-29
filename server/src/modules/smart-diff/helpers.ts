import type { SmartDiff, SmartDiffFile, SmartDiffRole } from '@devdigest/shared';
import { classifyPath } from './classifier.js';
import { SMART_DIFF_ROLE_ORDER, SMART_DIFF_TOO_BIG_LINES } from './constants.js';

export interface SmartDiffInputFile {
  path: string;
  additions: number;
  deletions: number;
}

/** An open finding's location: only what the response needs. */
export interface FindingAnchor {
  file: string;
  startLine: number;
}

/** Pure: group files by role (fixed order, path-sorted) and attach open-finding lines. */
export function buildSmartDiff(
  files: SmartDiffInputFile[],
  openFindingAnchors: FindingAnchor[],
): SmartDiff {
  const linesByFile = new Map<string, Set<number>>();
  for (const a of openFindingAnchors) {
    const set = linesByFile.get(a.file) ?? new Set<number>();
    set.add(a.startLine);
    linesByFile.set(a.file, set);
  }

  const byRole = new Map<SmartDiffRole, SmartDiffFile[]>(
    SMART_DIFF_ROLE_ORDER.map((r) => [r, []]),
  );
  let totalLines = 0;
  for (const f of files) {
    totalLines += f.additions + f.deletions;
    byRole.get(classifyPath(f.path))!.push({
      path: f.path,
      pseudocode_summary: null,
      additions: f.additions,
      deletions: f.deletions,
      finding_lines: [...(linesByFile.get(f.path) ?? [])].sort((a, b) => a - b),
    });
  }

  return {
    groups: SMART_DIFF_ROLE_ORDER.map((role) => ({
      role,
      files: byRole.get(role)!.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    })),
    split_suggestion: {
      too_big: totalLines > SMART_DIFF_TOO_BIG_LINES,
      total_lines: totalLines,
      proposed_splits: [],
    },
  };
}
