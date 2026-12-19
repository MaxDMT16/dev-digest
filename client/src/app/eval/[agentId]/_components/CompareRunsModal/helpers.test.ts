import { describe, it, expect } from "vitest";
import type { EvalRunComparison } from "@devdigest/shared";
import { buildMetricRows, formatCostDelta } from "./helpers";

describe("formatCostDelta", () => {
  it("signs the delta and keeps null for unknown", () => {
    expect(formatCostDelta(null)).toBeNull();
    expect(formatCostDelta(undefined)).toBeNull();
    expect(formatCostDelta(0.5)).toBe("+$0.500");
    expect(formatCostDelta(-0.5)).toBe("-$0.500");
    expect(formatCostDelta(0)).toBe("$0");
  });
});

describe("buildMetricRows", () => {
  it("pairs old/new values with their deltas in recall, precision, citation order", () => {
    const run = (r: number | null, p: number | null, c: number | null) => ({ metrics: { recall: r, precision: p, citation_accuracy: c } });
    const cmp = {
      old: { run: run(0.5, 0.6, null) },
      new: { run: run(0.7, 0.6, 0.9) },
      deltas: { recall: 0.2, precision: 0, citation_accuracy: null },
    } as unknown as EvalRunComparison;
    const rows = buildMetricRows(cmp, { recall: "R", precision: "P", citation: "C" });
    expect(rows.map((r) => [r.key, r.label, r.from, r.to, r.delta])).toEqual([
      ["recall", "R", 0.5, 0.7, 0.2],
      ["precision", "P", 0.6, 0.6, 0],
      ["citation", "C", null, 0.9, null],
    ]);
  });
});
