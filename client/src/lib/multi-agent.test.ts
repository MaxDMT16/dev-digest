import { describe, it, expect } from "vitest";
import type { LatestMultiAgentRun } from "@devdigest/shared";
import { ApiError } from "./api";
import {
  IDENTITY_COLORS,
  IDENTITY_ICONS,
  activeMultiRunId,
  agentIdentity,
  defaultSelection,
  estimateSelection,
  isRunActive,
  selectionProblem,
} from "./multi-agent";

describe("agentIdentity (AC-31)", () => {
  it("is stable per id, in range, differs across ids, and neutral for null", () => {
    expect(agentIdentity("agent-1")).toEqual(agentIdentity("agent-1"));
    const ids = Array.from({ length: 40 }, (_, i) => `agent-${i}`);
    const idents = ids.map(agentIdentity);
    for (const i of idents) {
      expect(i.colorIndex).toBeGreaterThanOrEqual(0);
      expect(i.colorIndex).toBeLessThan(IDENTITY_COLORS.length);
      expect(IDENTITY_ICONS).toContain(i.icon);
    }
    expect(new Set(idents.map((i) => `${i.colorIndex}:${i.icon}`)).size).toBeGreaterThan(5);
    expect(agentIdentity(null)).toEqual({ colorIndex: null, icon: "Cpu" });
    expect(agentIdentity("")).toEqual(agentIdentity(null));
  });
});

describe("estimateSelection (AC-26, AC-27)", () => {
  it("uses max time and summed cost, flags partial totals, and gives null when nothing is known", () => {
    expect(
      estimateSelection([
        { durationMs: 8200, costUsd: 0.06 },
        { durationMs: 7400, costUsd: 0.05 },
      ]),
    ).toEqual({ durationMs: 8200, durationPartial: false, costUsd: expect.closeTo(0.11, 10), costPartial: false });
    expect(
      estimateSelection([
        { durationMs: 5000, costUsd: null },
        { durationMs: null, costUsd: 0.04 },
      ]),
    ).toEqual({ durationMs: 5000, durationPartial: true, costUsd: 0.04, costPartial: true });
    expect(
      estimateSelection([
        { durationMs: null, costUsd: null },
        { durationMs: null, costUsd: null },
      ]),
    ).toEqual({ durationMs: null, durationPartial: true, costUsd: null, costPartial: true });
    expect(estimateSelection([{ durationMs: 0, costUsd: 0 }]).costUsd).toBe(0);
  });
});

describe("selectionProblem", () => {
  it("accepts 2 to 5 and names the problem otherwise", () => {
    expect([0, 1, 2, 5, 6].map(selectionProblem)).toEqual(["none", "too_few", null, null, "too_many"]);
  });
});

describe("activeMultiRunId (AC-34)", () => {
  it("reads the id from a multi_agent_run_active error only", () => {
    const active = new ApiError("busy", 409, "multi_agent_run_active", { active_multi_agent_run_id: "m1" });
    expect(activeMultiRunId(active)).toBe("m1");
    expect(activeMultiRunId(new ApiError("busy", 409, "other", { active_multi_agent_run_id: "m1" }))).toBeNull();
    expect(activeMultiRunId(new ApiError("busy", 409, "multi_agent_run_active", {}))).toBeNull();
    expect(activeMultiRunId(new ApiError("busy", 409, "multi_agent_run_active"))).toBeNull();
    expect(activeMultiRunId(new Error("x"))).toBeNull();
    expect(activeMultiRunId(null)).toBeNull();
  });
});

describe("defaultSelection (AC-84)", () => {
  it("keeps still-enabled agents of the latest run and nothing without a run", () => {
    const run = {
      agents: [
        { run_id: "a", agent_id: "ag1", agent_name: "A", status: "done" },
        { run_id: "b", agent_id: "ag2", agent_name: "B", status: "done" },
        { run_id: "c", agent_id: null, agent_name: null, status: "done" },
      ],
    } as unknown as NonNullable<LatestMultiAgentRun["run"]>;
    expect(defaultSelection(run, ["ag2", "ag3"])).toEqual(["ag2"]);
    expect(defaultSelection(null, ["ag1"])).toEqual([]);
    expect(defaultSelection(undefined, ["ag1"])).toEqual([]);
  });
});

describe("isRunActive", () => {
  it("is true only for running", () => {
    expect(isRunActive("running")).toBe(true);
    expect(isRunActive("done")).toBe(false);
    expect(isRunActive("finished")).toBe(false);
  });
});
