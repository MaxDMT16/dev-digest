import { describe, it, expect } from "vitest";
import type { CiPreview } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { canContinueFrom, canInstallNow } from "./helpers";
import { initialState, type WizardState } from "./hooks/useWizardState";

const state = (over: Partial<WizardState> = {}): WizardState => ({ ...initialState({ repoId: "repo-1" }), ...over });
const data = (over: Partial<CiPreview> = {}) => ({ yaml_error: null, provider_supported: true, ...over }) as CiPreview;
const preview = (over: Partial<{ data: CiPreview | undefined; error: unknown; isPending: boolean }> = {}) => ({
  data: data(),
  error: null,
  isPending: false,
  ...over,
});

describe("canContinueFrom", () => {
  it("Target step needs a repo and no slug/provider error", () => {
    // Expected: enabled only when a repo is chosen and the preview did not fail with a blocking code.
    expect(canContinueFrom(state({ step: 0 }), preview())).toBe(true);
    expect(canContinueFrom(state({ step: 0, repoId: undefined }), preview())).toBe(false);
    expect(canContinueFrom(state({ step: 0 }), preview({ error: new ApiError("x", 409, "ci_slug_taken") }))).toBe(false);
    expect(canContinueFrom(state({ step: 0 }), preview({ error: new ApiError("x", 400, "ci_provider_unsupported") }))).toBe(false);
    expect(canContinueFrom(state({ step: 0 }), preview({ data: data({ provider_supported: false }) }))).toBe(false);
  });

  it("Preview step waits for a valid preview", () => {
    // Expected: blocked while pending, without data, or with a YAML error.
    expect(canContinueFrom(state({ step: 1 }), preview())).toBe(true);
    expect(canContinueFrom(state({ step: 1 }), preview({ isPending: true }))).toBe(false);
    expect(canContinueFrom(state({ step: 1 }), preview({ data: undefined }))).toBe(false);
    expect(canContinueFrom(state({ step: 1 }), preview({ data: data({ yaml_error: { message: "bad", line: 1 } }) }))).toBe(false);
  });

  it("Configure step needs at least one trigger; the last step never continues", () => {
    // Expected: no triggers disables Continue; step 3 is always false.
    expect(canContinueFrom(state({ step: 2, triggers: ["opened"] }), preview())).toBe(true);
    expect(canContinueFrom(state({ step: 2, triggers: [] }), preview())).toBe(false);
    expect(canContinueFrom(state({ step: 3 }), preview())).toBe(false);
  });
});

describe("canInstallNow", () => {
  const ok = { body: {} as never, blocked: false, settling: false, pending: false, done: false, existingPrOpen: false };

  it("is true only when nothing blocks the install", () => {
    // Expected: any single blocker disables it.
    expect(canInstallNow(ok)).toBe(true);
    expect(canInstallNow({ ...ok, body: null })).toBe(false);
    for (const k of ["blocked", "settling", "pending", "done", "existingPrOpen"] as const) {
      expect(canInstallNow({ ...ok, [k]: true })).toBe(false);
    }
  });
});
