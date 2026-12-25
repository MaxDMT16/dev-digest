import { describe, it, expect } from "vitest";
import { NAV, SHORTCUTS, resolveHref } from "@devdigest/ui";
import { activeKeyFor } from "./helpers";

describe("Skills Lab navigation", () => {
  const items = NAV.flatMap((g) => g.items);

  it("has a SKILLS LAB group with Skills, Agents, Conventions and Eval Dashboard", () => {
    const lab = NAV.find((g) => g.section === "SKILLS LAB");
    expect(lab?.items.map((i) => i.key)).toEqual(["skills", "agents", "conventions", "eval"]);
  });

  it("Skills routes to /skills with the g s shortcut, and g a still goes to Agents", () => {
    expect(items.find((i) => i.key === "skills")).toMatchObject({ href: "/skills", gKey: "s" });
    expect(items.find((i) => i.key === "agents")).toMatchObject({ href: "/agents", gKey: "a" });
    expect(resolveHref("/skills", null)).toBe("/skills");
  });

  it("Eval Dashboard routes to /eval with the g e shortcut", () => {
    expect(items.find((i) => i.key === "eval")).toMatchObject({ href: "/eval", gKey: "e", icon: "FlaskConical" });
    expect(SHORTCUTS.some((s) => s.keys === "g e" && s.label === "Go to Eval Dashboard")).toBe(true);
    expect(activeKeyFor("/eval/abc?days=7")).toBe("eval");
  });

  it("CI Runs lives in a GLOBAL group, routes to /ci-runs with the g r shortcut (AC-83)", () => {
    const global = NAV.find((g) => g.section === "GLOBAL");
    expect(global?.items.map((i) => i.key)).toContain("ci-runs");
    expect(global?.items.find((i) => i.key === "ci-runs")).toMatchObject({ label: "CI Runs", href: "/ci-runs", gKey: "r", icon: "Workflow" });
    expect(SHORTCUTS.some((s) => s.keys === "g r" && s.label === "Go to CI Runs")).toBe(true);
    expect(activeKeyFor("/ci-runs")).toBe("ci-runs");
  });

  it("every g-key is unique", () => {
    const keys = items.map((i) => i.gKey).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("lists the shortcut in help and highlights the sidebar item for /skills routes", () => {
    expect(SHORTCUTS.some((s) => s.keys === "g s" && s.label === "Go to Skills")).toBe(true);
    expect(activeKeyFor("/skills")).toBe("skills");
    expect(activeKeyFor("/skills/abc?tab=preview")).toBe("skills");
  });
});
