import { CHARACTER_LIMIT, MAX_FINDING_MESSAGE_CHARS } from '../constants.js';
import type {
  AgentFinding,
  FindingRecord,
  ProjectedFinding,
  ReviewRecord,
  Severity,
  SeverityCounts,
  Verdict,
} from './types.js';

/** Pure projection / sorting / budgeting helpers (no I/O). */

export const SEVERITY_ORDER: readonly Severity[] = ['CRITICAL', 'WARNING', 'SUGGESTION'];

/** 0 = most severe. */
export const severityRank = (s: Severity): number => SEVERITY_ORDER.indexOf(s);

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function projectFinding(f: FindingRecord): ProjectedFinding {
  return {
    severity: f.severity,
    category: f.category,
    file: f.file,
    line: f.startLine,
    end_line: f.endLine,
    title: f.title,
    message: truncate(f.rationale, MAX_FINDING_MESSAGE_CHARS),
  };
}

export interface FindingFilter {
  minSeverity: Severity;
  includeDismissed: boolean;
}

/** One finding with its agent and sorting key, before projection. */
export interface SourcedFinding {
  agent: string;
  finding: FindingRecord;
}

/** Flattens reviews, applies the filter, sorts by severity then confidence (desc). */
export function collectFindings(reviews: readonly ReviewRecord[], filter: FindingFilter): SourcedFinding[] {
  const maxRank = severityRank(filter.minSeverity);
  const out: SourcedFinding[] = [];
  for (const review of reviews) {
    const agent = review.agentName ?? review.agentId ?? 'unknown';
    for (const finding of review.findings) {
      if (finding.dismissed && !filter.includeDismissed) continue;
      if (severityRank(finding.severity) > maxRank) continue;
      out.push({ agent, finding });
    }
  }
  return out.sort(
    (a, b) =>
      severityRank(a.finding.severity) - severityRank(b.finding.severity) ||
      b.finding.confidence - a.finding.confidence,
  );
}

export const toAgentFinding = (s: SourcedFinding): AgentFinding => ({ agent: s.agent, ...projectFinding(s.finding) });

export function countBySeverity(findings: readonly { severity: Severity }[]): SeverityCounts {
  const counts: SeverityCounts = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };
  for (const f of findings) counts[f.severity] += 1;
  return counts;
}

const VERDICT_RANK: Record<Verdict, number> = { request_changes: 2, comment: 1, approve: 0 };

/** request_changes > comment > approve; null when there are no verdicts. */
export function worstVerdict(verdicts: readonly (Verdict | null)[]): Verdict | null {
  let worst: Verdict | null = null;
  for (const v of verdicts) {
    if (v !== null && (worst === null || VERDICT_RANK[v] > VERDICT_RANK[worst])) worst = v;
  }
  return worst;
}

export function paginate<T>(items: readonly T[], offset: number, limit: number): T[] {
  return items.slice(offset, offset + limit);
}

export interface BudgetMeta {
  truncated: boolean;
  /** Present only when `truncated`. */
  next?: string;
}

export interface BudgetResult<O> {
  output: O;
  /** How many items survived the budget. */
  shown: number;
  truncated: boolean;
}

/** Default hint when items were dropped to fit the character budget. */
export const truncationHint = (shown: number, total: number, offset = 0): string =>
  `Showing ${shown} of ${total}; pass min_severity='WARNING', agent=…, or offset=${offset + shown} to see the rest.`;

/**
 * Drops tail items until the compact JSON of `render(items)` is <= `limit` chars.
 * `render` receives the kept items and meta (`truncated`, `next`) and returns the full
 * output object. `total` is the real number of items (for the hint); `offset` is the
 * absolute index of items[0].
 */
export function fitToBudget<T, O extends object>(
  items: readonly T[],
  render: (shown: readonly T[], meta: BudgetMeta) => O,
  opts: { limit?: number; total?: number; offset?: number } = {},
): BudgetResult<O> {
  const limit = opts.limit ?? CHARACTER_LIMIT;
  const total = opts.total ?? items.length;
  const offset = opts.offset ?? 0;
  const size = (o: O): number => JSON.stringify(o).length;

  const full = render(items, { truncated: false });
  if (size(full) <= limit) return { output: full, shown: items.length, truncated: false };

  const attempt = (k: number): O =>
    render(items.slice(0, k), { truncated: true, next: truncationHint(k, total, offset) });

  // Largest k whose output fits (size is monotonic in k). k = 0 is the floor.
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (size(attempt(mid)) <= limit) lo = mid;
    else hi = mid - 1;
  }
  return { output: attempt(lo), shown: lo, truncated: true };
}
