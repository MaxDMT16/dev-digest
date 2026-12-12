import { describe, it, expect } from "vitest";
import {
  formatMetric,
  formatDeltaPp,
  parseExpectations,
  insertSkeleton,
  FINDING_SKELETON,
  caseStatus,
  expectationChip,
  formatEvalCost,
  apiErrorText,
  describeApiError,
} from "./eval";
import { ApiError } from "./api";

describe("formatMetric / formatDeltaPp", () => {
  it("shows n/a for null (AC-37), rounded percent otherwise", () => {
    expect(formatMetric(null, "n/a")).toBe("n/a");
    expect(formatMetric(0, "n/a")).toBe("0%");
    expect(formatMetric(0.824, "n/a")).toBe("82%");
    expect(formatDeltaPp(0.04)).toBe("+4pp");
    expect(formatDeltaPp(-0.02)).toBe("-2pp");
    expect(formatDeltaPp(0)).toBe("0pp");
    expect(formatDeltaPp(null)).toBeNull();
  });
});

describe("parseExpectations", () => {
  it("accepts a valid list and the empty list (AC-12)", () => {
    expect(parseExpectations("[]")).toEqual({ ok: true, value: [] });
    const r = parseExpectations(JSON.stringify([FINDING_SKELETON]));
    expect(r.ok).toBe(true);
  });

  it("names the issue path (AC-13)", () => {
    const bad = JSON.stringify([{ kind: "must_find", file: "a.ts", start_line: 5, end_line: 2 }]);
    expect(parseExpectations(bad)).toEqual({
      ok: false,
      reason: "[0].end_line: end_line must not be below start_line",
    });
    const r = parseExpectations(JSON.stringify([{ kind: "nope", file: "a", start_line: 1 }]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.startsWith("[0].kind")).toBe(true);
  });

  it("reports malformed JSON and a non-array", () => {
    expect(parseExpectations("{").ok).toBe(false);
    expect(parseExpectations("{}").ok).toBe(false);
  });
});

describe("insertSkeleton (AC-14)", () => {
  it("appends to an existing array and starts one for blank or broken text", () => {
    const once = insertSkeleton("");
    expect(JSON.parse(once)).toEqual([FINDING_SKELETON]);
    expect(parseExpectations(once).ok).toBe(true);
    expect(JSON.parse(insertSkeleton(once))).toHaveLength(2);
    expect(JSON.parse(insertSkeleton("[oops"))).toEqual([FINDING_SKELETON]);
  });
});

describe("caseStatus / expectationChip / formatEvalCost", () => {
  it("derives the case status", () => {
    expect(caseStatus({ draft: true, last_result: null })).toBe("draft");
    expect(caseStatus({ draft: false, last_result: null })).toBe("never_run");
    const last = { status: "fail" } as never;
    expect(caseStatus({ draft: false, last_result: last })).toBe("fail");
  });

  it("builds the chip text", () => {
    expect(expectationChip([], "none")).toBe("none");
    expect(
      expectationChip([{ kind: "must_find", file: "a", start_line: 1, severity: "CRITICAL", category: "security" }], "none"),
    ).toBe("CRITICAL · security");
  });

  it("prints unknown for null, never $0, and a prefix when partial", () => {
    expect(formatEvalCost(null, false, "unknown")).toBe("unknown");
    expect(formatEvalCost(null, true, "unknown")).toBe("unknown");
    expect(formatEvalCost(0.23, false, "unknown")).toBe("$0.230");
    expect(formatEvalCost(0.23, true, "unknown")).toBe("≥$0.230");
  });
});

describe("describeApiError", () => {
  it("maps known codes, 409/422 text and marks only network/5xx failures retryable (AC-80)", () => {
    const known = describeApiError(new ApiError("x", 422, "eval_finding_not_judged"));
    expect(known).toMatchObject({ key: "eval_finding_not_judged", retryable: false });
    expect(describeApiError(new ApiError("taken", 409, "eval_case_name_taken"))).toMatchObject({ field: "name", retryable: false });
    expect(describeApiError(new ApiError("big", 413))).toMatchObject({ key: "payload_too_large", retryable: false });
    expect(describeApiError(new ApiError("raw", 422, "other"))).toMatchObject({ key: null, message: "raw", retryable: false });
    expect(describeApiError(new ApiError("down", 0, "network_error"))).toMatchObject({ key: "generic", retryable: true });
    expect(describeApiError(new ApiError("boom", 500))).toMatchObject({ key: "generic", retryable: true });
    expect(describeApiError(new ApiError("nope", 500, "config_error"))).toMatchObject({ key: "config_error", retryable: false });
    expect(describeApiError(new ApiError("nf", 404))).toMatchObject({ key: "generic", retryable: false });
    expect(describeApiError(new Error("x"))).toMatchObject({ key: "generic", retryable: true });
  });
});

describe("apiErrorText", () => {
  const t = (key: string, values?: Record<string, string | number>) => `${key}${values ? JSON.stringify(values) : ""}`;

  it("uses the errors.<key> message with the server's details, else the raw message, else generic", () => {
    const withDetails = describeApiError(new ApiError("x", 422, "eval_finding_not_judged", { max: 20, confirmed: 25, nested: {} }));
    expect(apiErrorText(t, withDetails)).toBe('errors.eval_finding_not_judged{"max":20,"confirmed":25}');
    expect(apiErrorText(t, describeApiError(new ApiError("x", 422, "eval_finding_not_judged")))).toBe("errors.eval_finding_not_judged");
    expect(apiErrorText(t, describeApiError(new ApiError("raw text", 422, "other")))).toBe("raw text");
    expect(apiErrorText(t, describeApiError(new Error("x")))).toBe("errors.generic");
  });
});
