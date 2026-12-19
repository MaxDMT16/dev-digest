import { describe, it, expect } from "vitest";
import { createTranslator } from "next-intl";
import ci from "../../messages/en/ci.json";
import { ApiError } from "./api";
import {
  apiErrorText,
  checkBanners,
  ciTimeline,
  conclusionKey,
  costLabel,
  durationParts,
  outcomeKey,
  prLink,
  rejectReasonKey,
} from "./ci";
import { ciInstallation, ciNotice, ciRun } from "@/components/ci-runs-table/fixtures";

const t = createTranslator({ locale: "en", messages: { ci }, namespace: "ci" });

describe("ci helpers", () => {
  it("costLabel: unknown is the label, never $0.00 or a dash; known goes through formatUsd", () => {
    expect(costLabel(null, "unknown")).toBe("unknown");
    expect(costLabel(undefined, "unknown")).toBe("unknown");
    expect(costLabel(0.0123, "unknown")).toBe("$0.012");
    expect(costLabel(0.0123, "unknown")).not.toContain("—");
  });

  it("durationParts: seconds, minutes and unknown", () => {
    expect(durationParts(null)).toBeNull();
    expect(durationParts(12_400)).toEqual({ key: "duration.seconds", values: { seconds: 12 } });
    expect(durationParts(65_000)).toEqual({ key: "duration.minutes", values: { minutes: 1, seconds: 5 } });
  });

  it("prLink: studio page when the PR is imported, else GitHub (external)", () => {
    expect(prLink(ciRun())).toEqual({ href: "/repos/repo-1/pulls/42", external: false });
    expect(prLink(ciRun({ studio_pr_id: null }))).toEqual({
      href: "https://github.com/acme/payments-api/pull/42",
      external: true,
    });
  });

  it("maps outcome, reject reason and conclusion to i18n keys that exist", () => {
    expect(t(outcomeKey("succeeded"))).toBe("succeeded");
    expect(t(outcomeKey("gate_failed"))).toBe("gate failed");
    expect(t(rejectReasonKey("credential"))).toMatch(/credential/);
    expect(rejectReasonKey("something_new")).toBe("reject.unknown");
    expect(conclusionKey("skipped")).toBe("conclusion.skipped");
    expect(conclusionKey("weird")).toBeNull();
  });

  it("ciTimeline interleaves runs and notices newest first", () => {
    const items = ciTimeline(
      [ciRun({ id: "old", ran_at: "2026-12-19T09:00:00Z" }), ciRun({ id: "new", ran_at: "2026-12-19T12:00:00Z" })],
      [ciNotice({ id: "mid", ran_at: "2026-12-19T10:30:00Z" })],
    );
    expect(items.map((i) => i.id)).toEqual(["run:new", "notice:mid", "run:old"]);
  });

  it("checkBanners: one per unhealthy repo, none for ok/never", () => {
    const unhealthy = { state: "no_token" as const, last_success_at: null, next_check_at: null };
    const banners = checkBanners([
      ciInstallation({ id: "a", repo_id: "r1", check: unhealthy }),
      ciInstallation({ id: "b", repo_id: "r1", check: unhealthy }),
      ciInstallation({ id: "c", repo_id: "r2" }),
      ciInstallation({ id: "d", repo_id: "r3", check: { state: "never", last_success_at: null, next_check_at: null } }),
    ]);
    expect(banners.map((b) => b.repo_id)).toEqual(["r1"]);
  });

  it("apiErrorText: known codes use their message with details; unknown codes use the generic text", () => {
    expect(t("errors.ci_runner_bundle_missing")).toContain("cd agent-runner && pnpm build");
    expect(apiErrorText(t, new ApiError("x", 503, "ci_runner_bundle_missing"))).toContain("cd agent-runner && pnpm build");
    expect(apiErrorText(t, new ApiError("x", 409, "ci_slug_taken", { agent_name: "Perf Reviewer" }))).toContain("Perf Reviewer");
    expect(
      apiErrorText(t, new ApiError("x", 403, "github_permission_denied", { step: "create_branch", missing_permission: "contents:write" })),
    ).toMatch(/create_branch.*contents:write/);
    // missing details become empty strings instead of throwing
    expect(apiErrorText(t, new ApiError("x", 502, "ci_pr_open_failed"))).toContain("Could not open the pull request");
    // the raw server message is never shown
    expect(apiErrorText(t, new ApiError("SQL exploded", 500, "boom"))).toBe("Something went wrong. Try again.");
    expect(apiErrorText(t, new Error("network"))).toBe("Something went wrong. Try again.");
  });

  it("skill version conflict names the other agent and the skill; falls back without a blank gap", () => {
    const named = apiErrorText(
      t,
      new ApiError("x", 409, "ci_skill_version_conflict", {
        agent_id: "a2", agent_name: "Perf Reviewer", skill_slug: "sql-safety", installed_version: 2, exported_version: 3,
      }),
    );
    expect(named).toContain("Perf Reviewer");
    expect(named).toContain("sql-safety");
    const partial = apiErrorText(t, new ApiError("x", 409, "ci_skill_version_conflict", { agent_name: "Perf Reviewer" }));
    expect(partial).toContain("Another agent in this repository");
    expect(partial).not.toMatch(/\s{2}|skill\s+in/);
  });

  it("permission denied names the permission when known, else uses wording without the slot", () => {
    const named = apiErrorText(t, new ApiError("x", 403, "github_permission_denied", { step: "create_branch", missing_permission: "contents:write" }));
    expect(named).toContain("contents:write");
    for (const details of [{ step: "create_branch", missing_permission: null }, { step: "create_branch" }]) {
      const text = apiErrorText(t, new ApiError("x", 403, "github_permission_denied", details));
      expect(text).toContain("create_branch");
      expect(text).toContain("lacks a required permission");
      expect(text).not.toMatch(/\s{2}/);
    }
  });

  it("every error code has a message", () => {
    for (const code of [
      "ci_runner_bundle_missing", "ci_provider_unsupported", "ci_slug_taken", "ci_skill_version_conflict",
      "ci_secret_findings", "ci_workflow_policy", "ci_workflow_invalid_yaml", "ci_too_many_files", "ci_no_token",
      "ci_open_pr_exists", "ci_pr_open_failed", "github_permission_denied", "github_no_access", "rate_limited",
    ]) {
      expect(apiErrorText(t, new ApiError("x", 400, code))).not.toBe("Something went wrong. Try again.");
    }
  });
});
