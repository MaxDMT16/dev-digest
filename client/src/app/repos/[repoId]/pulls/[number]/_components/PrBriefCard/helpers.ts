import type { PrFile, ReviewRecord, Verdict } from "@devdigest/shared";
import { SHORT_SHA_LENGTH } from "./constants";

export interface FileRef {
  path: string;
  /** First line of the ref (start of a range); null when the ref has no line. */
  line: number | null;
}

/** Parses "path", "path:line" and "path:start-end" refs (first line of a range). */
export function parseFileRef(ref: string): FileRef {
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(ref.trim());
  if (!m) return { path: ref.trim(), line: null };
  const line = Number(m[2]);
  return { path: m[1] as string, line: line >= 1 ? line : null };
}

export function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, SHORT_SHA_LENGTH) : "";
}

export function isFileInDiff(files: readonly Pick<PrFile, "path">[] | null | undefined, path: string): boolean {
  return !!files?.some((f) => f.path === path);
}

export interface ReviewSummaryLine {
  verdict: Verdict;
  findings: number;
  blockers: number;
  score: number | null;
}

/** Verdict, counts and score of the newest completed review (null when there is none).
 *  Findings and blockers exclude dismissed ones; blockers are CRITICAL (as in ReviewRunAccordion). */
export function latestReviewSummary(reviews: readonly ReviewRecord[] | null | undefined): ReviewSummaryLine | null {
  const done = (reviews ?? [])
    .filter((r) => r.kind === "review" && r.verdict != null)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const latest = done[0];
  if (!latest || !latest.verdict) return null;
  const open = latest.findings.filter((f) => !f.dismissed_at);
  return {
    verdict: latest.verdict,
    findings: open.length,
    blockers: open.filter((f) => f.severity === "CRITICAL").length,
    score: latest.score,
  };
}
