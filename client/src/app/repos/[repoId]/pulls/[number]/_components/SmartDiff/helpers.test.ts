import { describe, it, expect } from "vitest";
import type { PrFile, SmartDiffGroup } from "@devdigest/shared";
import { flaggedFileCount, flaggedPaths, joinGroups } from "./helpers";

const f = (path: string) => ({ path, additions: 1, deletions: 0, patch: null }) as unknown as PrFile;
const sf = (path: string) => ({ path, additions: 1, deletions: 0, finding_lines: [] });

describe("joinGroups", () => {
  it("keeps server order, always has five roles, moves missing paths to core, drops unknown", () => {
    const groups: SmartDiffGroup[] = [
      { role: "tests", files: [sf("t.test.ts"), sf("ghost.ts")] },
      { role: "core", files: [sf("a.ts")] },
    ];
    const out = joinGroups(groups, [f("a.ts"), f("t.test.ts"), f("orphan.ts")]);
    expect(out.map((g) => g.role)).toEqual(["tests", "core", "wiring", "docs", "boilerplate"]);
    expect(out[0]!.files.map((x) => x.path)).toEqual(["t.test.ts"]);
    expect(out[1]!.files.map((x) => x.path)).toEqual(["a.ts", "orphan.ts"]);
    expect(out[2]!.files).toEqual([]);
  });
});

describe("flagged helpers", () => {
  it("counts flagged files", () => {
    const set = flaggedPaths([{ file: "a.ts" }, { file: "a.ts" }]);
    expect(set.size).toBe(1);
    expect(flaggedFileCount([f("a.ts"), f("b.ts")], set)).toBe(1);
  });
});
