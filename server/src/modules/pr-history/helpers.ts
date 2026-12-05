import type { PathPullRequest, PrHistoryItem, PrHistoryDegradedReason } from '@devdigest/shared';
import { RateLimitError } from '../../platform/errors.js';
import { MAX_FILES } from './constants.js';

export interface FileChurn {
  path: string;
  additions: number;
  deletions: number;
}

/** Up to MAX_FILES files, biggest churn first (path breaks ties, so it is deterministic). */
export function selectFiles(rows: FileChurn[], max = MAX_FILES): string[] {
  return [...rows]
    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions) || a.path.localeCompare(b.path))
    .slice(0, max)
    .map((r) => r.path);
}

/**
 * Merge per-file results: dedup by PR number, `files_overlap` = files that led to the PR,
 * current PR excluded, merged_at DESC (number DESC breaks ties), capped at `maxItems`.
 */
export function aggregateHistory(
  perFile: Array<{ path: string; pulls: PathPullRequest[] }>,
  currentNumber: number,
  maxItems: number,
): PrHistoryItem[] {
  const byNumber = new Map<number, PrHistoryItem>();
  for (const { path, pulls } of perFile) {
    for (const pr of pulls) {
      if (pr.number === currentNumber || !pr.mergedAt) continue;
      const hit = byNumber.get(pr.number);
      if (hit) {
        if (!hit.files_overlap.includes(path)) hit.files_overlap.push(path);
      } else {
        byNumber.set(pr.number, {
          pr_number: pr.number,
          title: pr.title,
          merged_at: pr.mergedAt,
          author: pr.author,
          files_overlap: [path],
          notes: '',
        });
      }
    }
  }
  return [...byNumber.values()]
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.pr_number - a.pr_number)
    .slice(0, maxItems);
}

/** rate_limited for the domain RateLimitError (mapped by the GitHub adapter); else github_error. */
export function classifyGithubError(err: unknown): PrHistoryDegradedReason {
  return err instanceof RateLimitError ? 'rate_limited' : 'github_error';
}
