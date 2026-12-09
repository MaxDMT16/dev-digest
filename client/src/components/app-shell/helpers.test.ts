import { describe, it, expect } from "vitest";
import { repoSwitchTarget } from "./helpers";

describe("repoSwitchTarget", () => {
  it("stays on Project Context when switching repos from it", () => {
    expect(repoSwitchTarget("/repos/r1/context", "r2")).toBe("/repos/r2/context");
  });
  it("goes to the PR list from anywhere else", () => {
    expect(repoSwitchTarget("/repos/r1/pulls", "r2")).toBe("/repos/r2/pulls");
    expect(repoSwitchTarget("/repos/r1/conventions", "r2")).toBe("/repos/r2/pulls");
    expect(repoSwitchTarget("/agents/a1", "r2")).toBe("/repos/r2/pulls");
  });
});
