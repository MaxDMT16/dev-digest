import { describe, it, expect } from "vitest";
import { formatDuration } from "./format-duration";

describe("formatDuration", () => {
  it("formats seconds with one decimal and shows a dash for unknown values", () => {
    expect(formatDuration(8200)).toBe("8.2s");
    expect(formatDuration(0)).toBe("0.0s");
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
  });
});
