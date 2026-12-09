import { describe, it, expect } from "vitest";
import type { ReviewRecord } from "@devdigest/shared";
import { isFileInDiff, latestReviewSummary, parseFileRef, shortSha } from "./helpers";

const finding = (severity: string, dismissed: boolean) => ({ severity, dismissed_at: dismissed ? "2026-01-01" : null }) as never;
const review = (over: Partial<ReviewRecord>): ReviewRecord =>
  ({ kind: "review", verdict: "approve", score: 80, created_at: "2026-01-01T00:00:00Z", findings: [], ...over }) as ReviewRecord;

describe("PrBriefCard helpers", () => {
  it("parses path, path:line and path:start-end refs (first line of a range, null when absent)", () => {
    expect(parseFileRef("src/a.ts")).toEqual({ path: "src/a.ts", line: null });
    expect(parseFileRef("src/a.ts:12")).toEqual({ path: "src/a.ts", line: 12 });
    expect(parseFileRef("src/a.ts:20-30")).toEqual({ path: "src/a.ts", line: 20 });
    expect(parseFileRef("src/a.ts:0")).toEqual({ path: "src/a.ts", line: null });
  });

  it("shortSha cuts to 7 chars and isFileInDiff matches exact paths", () => {
    expect(shortSha("1234567890")).toBe("1234567");
    expect(shortSha(null)).toBe("");
    expect(isFileInDiff([{ path: "a.ts" }], "a.ts")).toBe(true);
    expect(isFileInDiff([{ path: "a.ts" }], "b.ts")).toBe(false);
    expect(isFileInDiff(undefined, "a.ts")).toBe(false);
  });

  it("latestReviewSummary takes the newest completed review and ignores dismissed findings", () => {
    expect(latestReviewSummary([])).toBeNull();
    expect(latestReviewSummary([review({ kind: "summary" })])).toBeNull();
    const out = latestReviewSummary([
      review({ verdict: "approve", created_at: "2026-01-01T00:00:00Z" }),
      review({
        verdict: "request_changes",
        score: 40,
        created_at: "2026-02-01T00:00:00Z",
        findings: [finding("CRITICAL", false), finding("CRITICAL", true), finding("WARNING", false)],
      }),
    ]);
    expect(out).toEqual({ verdict: "request_changes", findings: 2, blockers: 1, score: 40 });
  });
});
