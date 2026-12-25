import { describe, it, expect } from "vitest";
import { lineRange, parseMode } from "./helpers";

describe("results helpers", () => {
  it("parses the stored mode and falls back to columns", () => {
    expect(parseMode("tabs")).toBe("tabs");
    expect(parseMode("columns")).toBe("columns");
    expect(parseMode("grid")).toBe("columns");
    expect(parseMode(null)).toBe("columns");
  });

  it("formats a single line and a range", () => {
    expect(lineRange(12, 12)).toBe("12");
    expect(lineRange(61, 74)).toBe("61-74");
  });
});
