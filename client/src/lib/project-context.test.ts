import { describe, it, expect } from "vitest";
import type { ProjectDoc } from "@devdigest/shared";
import {
  attachedOfListed,
  attachedTokenTotal,
  buildAttachmentRows,
  filterRowsByPath,
  moveAttachment,
  moveAttachmentTo,
  toggleAttachment,
} from "./project-context";

const doc = (path: string, tokens = 10, used_by = 0): ProjectDoc => {
  const i = path.lastIndexOf("/");
  return {
    path,
    name: path.slice(i + 1),
    dir: path.slice(0, i),
    type: "specs",
    size_bytes: tokens * 4,
    tokens,
    used_by,
  };
};
const docs = [doc("docs/b.md", 20), doc("specs/a.md", 10, 2), doc("specs/c.md", 5)];

describe("project-context helpers", () => {
  it("orders attached rows first in attachment order, then the rest by path", () => {
    const rows = buildAttachmentRows(docs, ["specs/c.md", "specs/a.md"]);
    expect(rows.map((r) => r.path)).toEqual(["specs/c.md", "specs/a.md", "docs/b.md"]);
    expect(rows.map((r) => r.attached)).toEqual([true, true, false]);
    expect(rows[1]?.usedBy).toBe(2);
  });

  it("flags attached paths absent from a loaded list, but not while unloaded", () => {
    const loaded = buildAttachmentRows(docs, ["specs/gone.md"]);
    expect(loaded[0]).toMatchObject({ missing: true, name: "gone.md", dir: "specs", type: null });
    expect(buildAttachmentRows(undefined, ["specs/gone.md"])[0]?.missing).toBe(false);
  });

  it("filters case-insensitively by path", () => {
    const rows = buildAttachmentRows(docs, []);
    expect(filterRowsByPath(rows, " SPECS/A").map((r) => r.path)).toEqual(["specs/a.md"]);
    expect(filterRowsByPath(rows, "")).toBe(rows);
  });

  it("totals tokens of attached present rows only and counts attached of listed", () => {
    const rows = buildAttachmentRows(docs, ["specs/a.md", "specs/gone.md", "docs/b.md"]);
    expect(attachedTokenTotal(rows)).toBe(30);
    expect(attachedOfListed(rows)).toEqual({ attached: 2, listed: 3 });
  });

  it("counts only attached rows that are listed (AC-28)", () => {
    const rows = buildAttachmentRows(docs, ["specs/gone.md"]);
    expect(attachedOfListed(rows)).toEqual({ attached: 0, listed: docs.length });
  });

  it("toggles and moves attachments", () => {
    expect(toggleAttachment(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleAttachment(["a", "b"], "a")).toEqual(["b"]);
    expect(moveAttachment(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveAttachment(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveAttachment(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveAttachmentTo(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(moveAttachmentTo(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveAttachmentTo(["a", "b"], "a", "zzz")).toEqual(["a", "b"]);
  });
});
