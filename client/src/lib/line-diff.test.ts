import { describe, it, expect } from "vitest";
import { lineDiff } from "./line-diff";

describe("lineDiff", () => {
  it("marks identical input as all same and empty input as empty", () => {
    expect(lineDiff("a\nb", "a\nb")).toEqual([
      { kind: "same", text: "a" },
      { kind: "same", text: "b" },
    ]);
    expect(lineDiff("", "")).toEqual([]);
  });

  it("finds a minimal edit script for a changed middle line", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
    ]);
  });

  it("handles pure additions and deletions", () => {
    expect(lineDiff("", "x\ny").map((l) => l.kind)).toEqual(["add", "add"]);
    expect(lineDiff("x\ny", "").map((l) => l.kind)).toEqual(["del", "del"]);
    const d = lineDiff("a\nb\nc\nd", "b\nd\ne");
    expect(d.filter((l) => l.kind === "same").map((l) => l.text)).toEqual(["b", "d"]);
    expect(d.filter((l) => l.kind === "del").map((l) => l.text)).toEqual(["a", "c"]);
    expect(d.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["e"]);
  });
});
