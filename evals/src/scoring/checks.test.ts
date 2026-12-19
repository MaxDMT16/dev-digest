/**
 * Pure tests for the deterministic check helpers — no model.
 *   pnpm vitest run src/scoring/checks.test.ts
 */

import { describe, expect, test } from "vitest";
import {
  afterEachBodies,
  countExpects,
  expectsWithoutComment,
  extractCode,
  extractJson,
  runChecks,
} from "./checks.js";

describe("runChecks", () => {
  test("collects failures with their detail and counts passes", () => {
    const r = runChecks("x", [
      { name: "ok", test: () => true },
      { name: "plain", test: () => false },
      { name: "detailed", test: () => "because" },
      {
        name: "throws",
        test: () => {
          throw new Error("boom");
        },
      },
    ]);
    expect(r.passed).toBe(1);
    expect(r.total).toBe(4);
    expect(r.failures.map((f) => f.name)).toEqual(["plain", "detailed", "throws"]);
    expect(r.failures[1].detail).toBe("because");
    expect(r.failures[2].detail).toContain("boom");
  });
});

describe("extractCode / extractJson", () => {
  test("extractCode takes the longest fenced block, or the raw text", () => {
    const text = "intro\n```ts\nshort\n```\nmore\n```ts\nthe longer block\nwith two lines\n```";
    expect(extractCode(text)).toBe("the longer block\nwith two lines\n");
    expect(extractCode("no fence")).toBe("no fence");
  });

  test("extractJson handles bare, fenced and prose-wrapped arrays; undefined otherwise", () => {
    expect(extractJson('[{"a":1}]')).toEqual([{ a: 1 }]);
    expect(extractJson('```json\n[{"a":1}]\n```')).toEqual([{ a: 1 }]);
    expect(extractJson('Here you go: [{"a":1}] done.')).toEqual([{ a: 1 }]);
    expect(extractJson("nothing here")).toBeUndefined();
  });
});

describe("expectsWithoutComment", () => {
  test("every expect with its own comment directly above → none missing", () => {
    const code = [
      "it('a', () => {",
      "  const r = f();",
      "  // First behaviour.",
      "  expect(r.a).toBe(1);",
      "  // Second behaviour.",
      "  expect(r.b).toBe(2);",
      "});",
    ].join("\n");
    expect(expectsWithoutComment(code)).toEqual([]);
  });

  test("one comment over two consecutive expects only covers the first", () => {
    const code = ["// Both are fine.", "expect(a).toBe(1);", "expect(b).toBe(2);"].join("\n");
    expect(expectsWithoutComment(code)).toEqual([3]);
  });

  test("a comment above a setup line does not cover the expect below it", () => {
    const code = ["// The saved item loads.", "const items = load();", "expect(items).toHaveLength(1);"].join("\n");
    expect(expectsWithoutComment(code)).toEqual([3]);
  });

  test("handles awaited / chained expects, and ignores expect.assertions", () => {
    const code = [
      "expect.assertions(1);",
      "// Rejects with a typed error.",
      "await expect(run()).rejects.toThrow('x');",
      "expect(a).not.toBe(b);",
    ].join("\n");
    expect(expectsWithoutComment(code)).toEqual([4]);
    expect(countExpects(code)).toBe(2);
  });
});

describe("afterEachBodies", () => {
  test("returns the text of each afterEach call", () => {
    const code = "afterEach(() => { vi.useRealTimers(); });\nafterEach(() => { vi.unstubAllEnvs(); });";
    const bodies = afterEachBodies(code);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toContain("useRealTimers");
    expect(bodies[1]).toContain("unstubAllEnvs");
  });
});
