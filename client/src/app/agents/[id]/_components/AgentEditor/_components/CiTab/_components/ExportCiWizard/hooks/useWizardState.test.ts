import { describe, it, expect } from "vitest";
import { initialState, reduce } from "./useWizardState";

describe("wizard reducer", () => {
  it("drops workflow, memory and file edits when the repository changes", () => {
    let st = initialState({ repoId: "repo-a" });
    st = reduce(st, { type: "workflow", text: "edited" });
    st = reduce(st, { type: "memory", items: [{ id: "m1", kind: "convention", content: "x", confidence: 0.9 }] as never });
    st = reduce(st, { type: "file", path: ".github/workflows/a.yml" });
    const same = reduce(st, { type: "repo", repoId: "repo-a" });
    expect(same.memory).not.toBeNull();
    const next = reduce(st, { type: "repo", repoId: "repo-b" });
    expect(next).toMatchObject({ repoId: "repo-b", workflowText: null, memory: null, selectedPath: null });
  });
});
