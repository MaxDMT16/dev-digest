/* ci.ts — pure helpers for the Export-to-CI UI (SPEC-04): status/reason/conclusion → i18n keys, cost and
   duration labels, PR link target, the runs + notices timeline and per-repo check banners. No React, no fetch.
   Every function that yields user text returns an i18n key (under the `ci` namespace) or takes the translator. */

import type {
  CiCheckStatus,
  CiInstallation,
  CiRun,
  CiRunNotice,
  CiRunOutcome,
} from "@devdigest/shared";
import { ApiError } from "./api";
import { formatUsd } from "./format-usage";

export const OUTCOME_KEY: Record<CiRunOutcome, string> = {
  succeeded: "status.succeeded",
  gate_failed: "status.gate_failed",
};

/** Colour token for an outcome. Always shown together with its text (AC-93). */
export const OUTCOME_COLOR: Record<CiRunOutcome, string> = {
  succeeded: "var(--ok)",
  gate_failed: "var(--crit)",
};

export const outcomeKey = (outcome: CiRunOutcome): string => OUTCOME_KEY[outcome];

/** i18n key of a reject reason (AC-111, AC-144). Unknown reasons fall back to the generic text. */
export function rejectReasonKey(reason: string): string {
  return `reject.${REJECT_REASONS.has(reason) ? reason : "unknown"}`;
}
const REJECT_REASONS = new Set([
  "no_artifact",
  "too_large",
  "schema",
  "repository_mismatch",
  "commit_mismatch",
  "workflow_mismatch",
  "agent_mismatch",
  "credential",
]);

const CONCLUSIONS = new Set([
  "success",
  "failure",
  "cancelled",
  "skipped",
  "timed_out",
  "neutral",
  "action_required",
  "startup_failure",
  "stale",
]);

/** i18n key of a known GitHub run conclusion, or null when the raw GitHub value should be shown. */
export const conclusionKey = (conclusion: string): string | null =>
  CONCLUSIONS.has(conclusion) ? `conclusion.${conclusion}` : null;

export const verdictKey = (verdict: string): string => `verdict.${verdict}`;

/** Cost text: unknown is the i18n "unknown" label, never "$0.00" and never "—". */
export function costLabel(cost: number | null | undefined, unknownLabel: string): string {
  return cost == null || Number.isNaN(cost) ? unknownLabel : formatUsd(cost);
}

/** Duration as an i18n key + values (`duration.seconds` / `duration.minutes`), or null when unknown. */
export function durationParts(ms: number | null | undefined): { key: string; values: Record<string, number> } | null {
  if (ms == null || Number.isNaN(ms) || ms < 0) return null;
  const total = Math.round(ms / 1000);
  if (total < 60) return { key: "duration.seconds", values: { seconds: total } };
  return { key: "duration.minutes", values: { minutes: Math.floor(total / 60), seconds: total % 60 } };
}

/** PR link target (AC-81): the studio PR page when the PR is imported, else the GitHub URL in a new tab. */
export function prLink(run: Pick<CiRun, "repo_id" | "pr_number" | "studio_pr_id" | "pr_github_url">): {
  href: string;
  external: boolean;
} {
  return run.studio_pr_id
    ? { href: `/repos/${run.repo_id}/pulls/${run.pr_number}`, external: false }
    : { href: run.pr_github_url, external: true };
}

export type CiTimelineItem =
  | { kind: "run"; id: string; at: string; run: CiRun }
  | { kind: "notice"; id: string; at: string; notice: CiRunNotice };

/** Runs and notices interleaved by time, newest first (AC-111, AC-113). Stable for equal timestamps. */
export function ciTimeline(runs: readonly CiRun[], notices: readonly CiRunNotice[]): CiTimelineItem[] {
  const items: CiTimelineItem[] = [
    ...runs.map((run): CiTimelineItem => ({ kind: "run", id: `run:${run.id}`, at: run.ran_at, run })),
    ...notices.map((notice): CiTimelineItem => ({ kind: "notice", id: `notice:${notice.id}`, at: notice.ran_at, notice })),
  ];
  return items
    .map((item, index) => ({ item, index, time: Date.parse(item.at) }))
    .sort((a, b) => (Number.isNaN(b.time) || Number.isNaN(a.time) ? 0 : b.time - a.time) || a.index - b.index)
    .map((x) => x.item);
}

export interface CiRepoBanner {
  repo_id: string;
  repo_full_name: string;
  check: CiCheckStatus;
}

/** One banner per repository whose last GitHub check is not healthy (AC-77, AC-78). */
export function checkBanners(installations: readonly CiInstallation[]): CiRepoBanner[] {
  const seen = new Set<string>();
  const out: CiRepoBanner[] = [];
  for (const inst of installations) {
    if (seen.has(inst.repo_id)) continue;
    if (inst.check.state === "never" || inst.check.state === "ok") continue;
    seen.add(inst.repo_id);
    out.push({ repo_id: inst.repo_id, repo_full_name: inst.repo_full_name, check: inst.check });
  }
  return out;
}

/** Translator shape of `useTranslations("ci")` that `apiErrorText` needs. */
export type CiTranslator = (key: string, values?: Record<string, string | number>) => string;

/** Error codes with a dedicated `errors.<code>` message, and the placeholders each message uses. */
const ERROR_PLACEHOLDERS: Record<string, readonly string[]> = {
  ci_runner_bundle_missing: [],
  ci_provider_unsupported: [],
  ci_slug_taken: ["agent_name"],
  ci_skill_version_conflict: ["agent_name", "skill_slug"],
  ci_secret_findings: [],
  ci_workflow_policy: [],
  ci_workflow_invalid_yaml: [],
  ci_too_many_files: [],
  ci_no_token: [],
  ci_open_pr_exists: ["pr_url"],
  ci_pr_open_failed: ["branch", "message"],
  github_permission_denied: ["step", "missing_permission"],
  github_no_access: [],
  rate_limited: [],
};

/** User-facing text of a failed CI request: `errors.<code>` with the server's `details` as placeholders
    (missing ones become ""), else `errors.generic`. Never echoes a raw server message. Two codes switch to an
    `_unnamed` message when the detail that names the culprit is missing, so no sentence has a blank gap. */
export function apiErrorText(t: CiTranslator, err: unknown): string {
  const code = err instanceof ApiError ? err.code : undefined;
  const placeholders = code ? ERROR_PLACEHOLDERS[code] : undefined;
  if (!code || !placeholders) return t("errors.generic");
  const details = err instanceof ApiError && typeof err.details === "object" && err.details !== null ? (err.details as Record<string, unknown>) : {};
  const values: Record<string, string | number> = {};
  for (const name of placeholders) {
    const v = details[name];
    values[name] = typeof v === "string" || typeof v === "number" ? v : "";
  }
  if (code === "ci_skill_version_conflict") {
    const named = values.agent_name !== "" && values.skill_slug !== "";
    return t(`errors.${code}${named ? "" : "_unnamed"}`, { agent: values.agent_name ?? "", skill: values.skill_slug ?? "" });
  }
  if (code === "github_permission_denied" && values.missing_permission === "") {
    return t("errors.github_permission_denied_unnamed", { step: values.step ?? "" });
  }
  return t(`errors.${code}`, values);
}
