import { describe, it, expect } from "vitest";
import type { BlastRadius } from "@devdigest/shared";
import { hiddenCallers, summarize } from "./helpers";

const c = (n: string) => ({ name: n, file: "f.ts", line: 1 });

describe("summarize", () => {
  it("sums callers_total (fallback callers.length) and de-duplicates endpoints/crons", () => {
    const blast: BlastRadius = {
      changed_symbols: [
        { name: "a", file: "f", kind: "function" },
        { name: "b", file: "f", kind: "function" },
      ],
      downstream: [
        { symbol: "a", callers: [c("x")], callers_total: 7, endpoints_affected: ["E1", "E2"], crons_affected: ["C"] },
        { symbol: "b", callers: [c("y"), c("z")], endpoints_affected: ["E1"], crons_affected: ["C"] },
      ],
      summary: "",
    };
    expect(summarize(blast)).toEqual({ symbols: 2, callers: 9, endpoints: 2, crons: 1 });
  });

  it("hiddenCallers is never negative", () => {
    expect(hiddenCallers({ symbol: "a", callers: [c("x")], endpoints_affected: [], crons_affected: [] })).toBe(0);
    expect(hiddenCallers({ symbol: "a", callers: [c("x")], callers_total: 4, endpoints_affected: [], crons_affected: [] })).toBe(3);
  });
});
