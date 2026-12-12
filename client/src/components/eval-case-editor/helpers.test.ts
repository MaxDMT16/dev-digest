import { describe, it, expect } from "vitest";
import { initialValues, emptyInitial, isNameTaken, newFormFile, nameErrorKey, runCaseHintKey, toBody } from "./helpers";

describe("isNameTaken", () => {
  const cases = [
    { id: "c1", name: "stripe-key" },
    { id: "c2", name: "sql-injection" },
  ];

  it("ignores the case being edited and compares trimmed names", () => {
    expect(isNameTaken(cases, null, "  stripe-key ")).toBe(true);
    expect(isNameTaken(cases, "c1", "stripe-key")).toBe(false);
    expect(isNameTaken(cases, "c1", "sql-injection")).toBe(true);
    expect(isNameTaken(cases, null, "other")).toBe(false);
    expect(isNameTaken([], null, "x")).toBe(false);
  });
});

describe("validation keys", () => {
  it("picks the name error and run hint by priority", () => {
    expect(nameErrorKey(" ", true)).toBe("editor.nameRequired");
    expect(nameErrorKey("a", true)).toBe("errors.eval_case_name_taken");
    expect(nameErrorKey("a", false)).toBeNull();
    expect(runCaseHintKey({ storedId: null, dirty: true, activeRun: true })).toBe("editor.runHintNew");
    expect(runCaseHintKey({ storedId: "c", dirty: true, activeRun: true })).toBe("editor.runHintDirty");
    expect(runCaseHintKey({ storedId: "c", dirty: false, activeRun: true })).toBe("editor.runHintActive");
    expect(runCaseHintKey({ storedId: "c", dirty: false, activeRun: false })).toBeNull();
  });
});

describe("form file ids", () => {
  it("gives every file a unique client id that never reaches the payload", () => {
    const init = { ...emptyInitial("a1", null), files: [{ path: "a.ts", content: "x" }, { path: "a.ts", content: "x" }] };
    const v = initialValues(init);
    expect(new Set(v.files.map((f) => f.id)).size).toBe(2);
    expect(newFormFile().id).not.toBe(newFormFile().id);
    const body = toBody(v, []);
    expect(body.inputs.files).toEqual([{ path: "a.ts", content: "x" }, { path: "a.ts", content: "x" }]);
  });
});
