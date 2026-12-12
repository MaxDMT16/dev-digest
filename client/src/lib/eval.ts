/* eval.ts — pure helpers for the eval pipeline UI (SPEC-03). No React, no fetch.
   Strings shown to the user (n/a, unknown) are passed in as translated labels. */

import {
  EvalExpectations,
  type EvalCase,
  type EvalExpectation,
} from "@devdigest/shared";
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

/** "CRITICAL · security" for the first must_find with a severity/category, "empty []" when no expectations. */
export function expectationChip(exps: ReadonlyArray<EvalExpectation>): string {
  if (exps.length === 0) return "empty []";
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
