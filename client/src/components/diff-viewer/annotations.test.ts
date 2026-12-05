import { describe, expect, it } from "vitest";
import { placeAnnotations, type DiffAnnotation } from "./annotations";
import { parsePatch } from "./helpers";

const patch = ["@@ -1,3 +1,4 @@", " a", "-b", "+c", "+d", " e"].join("\n");
// idx: 0 hunk, 1 ctx new1, 2 del, 3 add new2, 4 add new3, 5 ctx new4
const lines = parsePatch(patch);
const ann = (id: string, s: number, e: number, severity: DiffAnnotation["severity"] = "WARNING"): DiffAnnotation => ({
  id,
  severity,
  startLine: s,
  endLine: e,
});

describe("placeAnnotations", () => {
  it("anchors a single line", () => {
    const r = placeAnnotations(lines, [ann("a", 2, 2)]);
    expect(r.anchors.get(3)?.map((x) => x.id)).toEqual(["a"]);
    expect(r.stripes.get(3)).toBe("WARNING");
    expect(r.outside).toEqual([]);
  });
  it("anchors a range under the last covered line and stripes all", () => {
    const r = placeAnnotations(lines, [ann("a", 2, 3)]);
    expect([...r.anchors.keys()]).toEqual([4]);
    expect([...r.stripes.keys()].sort()).toEqual([3, 4]);
  });
  it("handles a partially covered range", () => {
    const r = placeAnnotations(lines, [ann("a", 4, 9)]);
    expect([...r.anchors.keys()]).toEqual([5]);
    expect(r.outside).toEqual([]);
  });
  it("puts out-of-patch annotations outside", () => {
    const r = placeAnnotations(lines, [ann("a", 50, 60)]);
    expect(r.outside.map((x) => x.id)).toEqual(["a"]);
    expect(r.anchors.size).toBe(0);
  });
  it("puts everything outside for a null patch", () => {
    const r = placeAnnotations(parsePatch(null), [ann("a", 1, 1)]);
    expect(r.outside).toHaveLength(1);
  });
  it("does not match deleted-only lines", () => {
    // deleted line has oldNo 2 only; newNo 2 belongs to the added line
    const delOnly = parsePatch("@@ -1,2 +1,1 @@\n a\n-b");
    const r = placeAnnotations(delOnly, [ann("a", 2, 2)]);
    expect(r.outside).toHaveLength(1);
  });
  it("uses the highest severity for the stripe", () => {
    const r = placeAnnotations(lines, [ann("a", 2, 2, "SUGGESTION"), ann("b", 2, 2, "CRITICAL"), ann("c", 2, 2, "WARNING")]);
    expect(r.stripes.get(3)).toBe("CRITICAL");
    expect(r.anchors.get(3)).toHaveLength(3);
  });
});
