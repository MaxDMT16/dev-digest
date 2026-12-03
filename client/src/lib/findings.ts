import type { FindingRecord, ReviewRecord, Severity } from "@devdigest/shared";

export type SeverityCounts = Record<Severity, number>;

/** Count findings per severity level (all three levels always present, zeros included). */
export function countBySeverity(findings: { severity: string }[]): SeverityCounts {
  const counts: SeverityCounts = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };
  for (const f of findings) {
    if (Object.hasOwn(counts, f.severity)) counts[f.severity as Severity] += 1;
  }
  return counts;
}

/** Latest `kind === 'review'` record per agent (null agent = one anonymous agent). */
function latestReviewPerAgent(reviews: ReviewRecord[]): ReviewRecord[] {
  const sorted = reviews
    .filter((r) => r.kind === "review")
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const seen = new Set<string>();
  const out: ReviewRecord[] = [];
  for (const r of sorted) {
    const key = r.agent_id ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/**
 * Findings of each agent's LATEST review, including accepted and dismissed ones;
 * summary-kind records are excluded. Mirrors the server rule in
 * server/src/modules/pulls/findings-summary.ts (minus its dismissed filter).
 */
export function latestReviewFindings(reviews: ReviewRecord[]): FindingRecord[] {
  return latestReviewPerAgent(reviews).flatMap((r) => r.findings);
}

/** True when at least one `kind === 'review'` record exists. */
export function hasCompletedReview(reviews: ReviewRecord[]): boolean {
  return reviews.some((r) => r.kind === "review");
}
