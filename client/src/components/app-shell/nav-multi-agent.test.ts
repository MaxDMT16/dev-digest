import { describe, it, expect } from "vitest";
import { NAV, SHORTCUTS } from "@devdigest/ui";
import { activeKeyFor, repoSwitchTarget } from "./helpers";

describe("Multi-Agent Review navigation (exception #5)", () => {
  const items = NAV.flatMap((g) => g.items);

  it("adds one GLOBAL item and a g m shortcut with a unique g-key", () => {
    const global = NAV.find((g) => g.section === "GLOBAL");
    expect(global?.items.map((i) => i.key)).toContain("multi-agent");
    expect(global?.items.find((i) => i.key === "multi-agent")).toMatchObject({
      label: "Multi-Agent Review",
      icon: "Users",
      href: "/multi-agent",
      gKey: "m",
    });
    const keys = items.map((i) => i.gKey).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      SHORTCUTS.some(
        (s) => s.keys === "g m" && s.label === "Go to Multi-Agent Review" && s.group === "Navigation",
      ),
    ).toBe(true);
  });

  it("highlights the item on its routes and keeps the route when switching repo (AC-43)", () => {
    expect(activeKeyFor("/multi-agent")).toBe("multi-agent");
    expect(activeKeyFor("/multi-agent/abc")).toBe("multi-agent");
    expect(repoSwitchTarget("/multi-agent", "r2")).toBe("/multi-agent");
    expect(repoSwitchTarget("/multi-agent/abc", "r2")).toBe("/multi-agent");
    expect(repoSwitchTarget("/repos/r1/pulls", "r2")).toBe("/repos/r2/pulls");
  });
});
