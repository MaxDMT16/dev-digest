import { describe, it, expect } from "vitest";
import { NAV, SHORTCUTS, resolveHref } from "@devdigest/ui";
import { activeKeyFor } from "./helpers";

describe("Project Context navigation", () => {
  const items = NAV.flatMap((g) => g.items);

  it("adds one WORKSPACE item after Pull Requests", () => {
    const ws = NAV.find((g) => g.section === "WORKSPACE");
    expect(ws?.items.map((i) => i.key)).toEqual(["pulls", "context"]);
    expect(items.find((i) => i.key === "context")).toMatchObject({
      label: "Project Context",
      icon: "FileText",
      href: "/repos/:repoId/context",
      gKey: "x",
    });
    expect(resolveHref("/repos/:repoId/context", "r1")).toBe("/repos/r1/context");
  });

  it("keeps g-keys unique, lists the shortcut and highlights the item", () => {
    const keys = items.map((i) => i.gKey).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    expect(SHORTCUTS.some((s) => s.keys === "g x" && s.label === "Go to Project Context")).toBe(true);
    expect(activeKeyFor("/repos/r1/context")).toBe("context");
  });
});
