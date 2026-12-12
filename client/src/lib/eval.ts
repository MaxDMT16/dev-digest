/* eval.ts — pure helpers for the eval pipeline UI (SPEC-03). No React, no fetch.
   Strings shown to the user (n/a, unknown) are passed in as translated labels. */

import {
  EvalExpectations,
  type EvalCase,
  type EvalExpectation,
} from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { formatUsd } from "@/lib/format-usage";

/** 0..1 fraction → "82%"; null (denominator 0) → the translated "n/a" label. */
export function formatMetric(v: number | null | undefined, naLabel: string): string {
  if (v == null || Number.isNaN(v)) return naLabel;
  return `${Math.round(v * 100)}%`;
}

/** Fraction delta → percentage points: "+4pp", "-2pp", "0pp". null when either side was n/a. */
export function formatDeltaPp(d: number | null | undefined): string | null {
  if (d == null || Number.isNaN(d)) return null;
  const pp = Math.round(d * 100);
  if (pp === 0) return "0pp";
  return `${pp > 0 ? "+" : "-"}${Math.abs(pp)}pp`;
}

export type ParsedExpectations =
  | { ok: true; value: EvalExpectation[] }
  | { ok: false; reason: string };

const pathOf = (path: ReadonlyArray<PropertyKey>): string =>
  path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "");

/** JSON.parse + the EvalExpectations contract. The failure reason names the first issue path. */
export function parseExpectations(text: string): ParsedExpectations {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Invalid JSON" };
  }
  const parsed = EvalExpectations.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  if (!issue) return { ok: false, reason: "Invalid expectations" };
  const where = pathOf(issue.path);
  return { ok: false, reason: where ? `${where}: ${issue.message}` : issue.message };
}

export const FINDING_SKELETON = {
  kind: "must_find",
  file: "src/file.ts",
  start_line: 1,
  severity: "CRITICAL",
  category: "security",
} as const;

/** "+ Finding skeleton": append one skeleton to the array in `text`; blank or unparseable text starts a new array. */
export function insertSkeleton(text: string): string {
  let list: unknown[] = [];
  if (text.trim() !== "") {
    try {
      const j: unknown = JSON.parse(text);
      if (Array.isArray(j)) list = j;
    } catch {
      /* unparseable: replace with a fresh array */
    }
  }
  return JSON.stringify([...list, FINDING_SKELETON], null, 2);
}

export type EvalCaseStatus = "pass" | "fail" | "error" | "never_run" | "draft";

export function caseStatus(c: Pick<EvalCase, "draft" | "last_result">): EvalCaseStatus {
  if (c.draft) return "draft";
  if (!c.last_result) return "never_run";
  return c.last_result.status;
}

/** "CRITICAL · security" for the first must_find with a severity/category, the translated `emptyLabel` when no expectations. */
export function expectationChip(exps: ReadonlyArray<EvalExpectation>, emptyLabel: string): string {
  if (exps.length === 0) return emptyLabel;
  const e = exps.find((x) => x.kind === "must_find") ?? exps[0]!;
  const parts = [e.severity ?? null, e.category ?? null].filter(Boolean);
  return parts.length ? parts.join(" · ") : e.kind;
}

/** Cost via the single formatter; null = the translated "unknown" label (never "$0"); "≥" when partial. */
export function formatEvalCost(
  usd: number | null | undefined,
  partial: boolean,
  unknownLabel: string,
): string {
  if (usd == null || Number.isNaN(usd)) return unknownLabel;
  return `${partial ? "≥" : ""}${formatUsd(usd)}`;
}

export type ErrorField = "name" | "diff" | "general";

const FIELD_BY_CODE: Record<string, ErrorField> = {
  eval_case_name_taken: "name",
  eval_invalid_diff: "diff",
};

const KNOWN_CODES = new Set([
  "agent_not_found",
  "eval_case_name_taken",
  "eval_case_exists_for_finding",
  "eval_invalid_diff",
  "validation_error",
  "payload_too_large",
  "eval_run_in_progress",
  "eval_finding_not_judged",
  "eval_agent_unknown",
  "eval_run_not_completed",
  "eval_already_current",
  "config_error",
]);

export interface ApiErrorView {
  field: ErrorField;
  /** i18n key under `errors.` when the code is known, otherwise the raw server message (409/422 only). */
  key: string | null;
  message: string | null;
  /** Primitive values of the server's `details` object (e.g. `{ max, confirmed }`), for message placeholders. */
  details?: Record<string, string | number>;
  /** True for failures a retry can fix (network, 5xx without a known code); false for 4xx and known codes. */
  retryable: boolean;
}

function primitiveDetails(details: unknown): Record<string, string | number> | undefined {
  if (typeof details !== "object" || details === null || Array.isArray(details)) return undefined;
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(details)) {
    if (typeof v === "string" || typeof v === "number") out[k] = v;
  }
  return out;
}

/** Maps a failed request to the field it belongs to and a translatable key. */
export function describeApiError(err: unknown): ApiErrorView {
  if (err instanceof ApiError) {
    const code = err.status === 413 ? "payload_too_large" : err.code;
    const field = (code && FIELD_BY_CODE[code]) || "general";
    if (code && KNOWN_CODES.has(code)) return { field, key: code, message: null, details: primitiveDetails(err.details), retryable: false };
    if (err.status === 409 || err.status === 422) return { field, key: null, message: err.message, retryable: false };
    const retryable = err.status === 0 || err.status >= 500;
    return { field: "general", key: "generic", message: null, retryable };
  }
  return { field: "general", key: "generic", message: null, retryable: true };
}

/** Translator shape of `useTranslations("eval")` that `apiErrorText` needs. */
export type EvalTranslator = (key: string, values?: Record<string, string | number>) => string;

/** User-facing text of a described API error: the `errors.<key>` message (with the server's details as
    placeholders), else the raw server message, else the generic error text. */
export function apiErrorText(t: EvalTranslator, view: ApiErrorView): string {
  if (view.key) return t(`errors.${view.key}`, view.details);
  return view.message ?? t("errors.generic");
}
