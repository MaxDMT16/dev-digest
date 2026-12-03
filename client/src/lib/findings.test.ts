import { describe, it, expect } from "vitest";
import type { FindingRecord, ReviewRecord } from "@devdigest/shared";
import { countBySeverity, hasCompletedReview, latestReviewFindings } from "./findings";

describe("countBySeverity", () => {
  it("returns zeros for an empty list", () => {
    expect(countBySeverity([])).toEqual({ CRITICAL: 0, WARNING: 0, SUGGESTION: 0 });
  });

  it("counts each level and ignores unknown severities", () => {
    const list = [
      { severity: "CRITICAL" },
      { severity: "WARNING" },
      { severity: "WARNING" },
      { severity: "INFO" },
      { severity: "toString" },
    ];
    expect(countBySeverity(list)).toEqual({ CRITICAL: 1, WARNING: 2, SUGGESTION: 0 });
  });
});

const fnd = (id: string, dismissed = false): FindingRecord =>
  ({ id, accepted_at: null, dismissed_at: dismissed ? "x" : null }) as unknown as FindingRecord;

const rv = (
  id: string,
  agent: string | null,
  created: string,
  findings: FindingRecord[],
  kind: "review" | "summary" = "review",
): ReviewRecord => ({ id, agent_id: agent, created_at: created, kind, findings }) as unknown as ReviewRecord;

describe("latestReviewFindings", () => {
  it("returns [] for no reviews", () => {
    expect(latestReviewFindings([])).toEqual([]);
  });

  it("takes only the latest review per agent and keeps dismissed findings", () => {
    const out = latestReviewFindings([
      rv("old", "a1", "2026-01-01T00:00:00Z", [fnd("old-f")]),
      rv("new", "a1", "2026-01-02T00:00:00Z", [fnd("new-f"), fnd("new-d", true)]),
      rv("b", "a2", "2026-01-01T00:00:00Z", [fnd("b-f")]),
    ]);
    expect(out.map((f) => f.id).sort()).toEqual(["b-f", "new-d", "new-f"]);
  });

  it("treats null agent as a single agent and ignores summary kinds", () => {
    const out = latestReviewFindings([
      rv("n1", null, "2026-01-01T00:00:00Z", [fnd("n1-f")]),
      rv("n2", null, "2026-01-02T00:00:00Z", [fnd("n2-f")]),
      rv("s", "a1", "2026-01-03T00:00:00Z", [fnd("s-f")], "summary"),
    ]);
    expect(out.map((f) => f.id)).toEqual(["n2-f"]);
  });
});

describe("hasCompletedReview", () => {
  it("is false for none or summary-only, true with a review", () => {
    expect(hasCompletedReview([])).toBe(false);
    expect(hasCompletedReview([rv("s", null, "2026-01-01T00:00:00Z", [], "summary")])).toBe(false);
    expect(hasCompletedReview([rv("r", null, "2026-01-01T00:00:00Z", [])])).toBe(true);
  });
});
