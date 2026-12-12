/* Pure helpers for the case editor: initial form values and the mapping of API errors to fields. */
import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseFile,
  EvalCaseResult,
  EvalCaseCreateBody,
  EvalExpectation,
} from "@devdigest/shared";
import { ApiError } from "@/lib/api";

export interface EditorInitial {
  agentId: string;
  agentName: string | null;
  /** Stored case id; null until the first save. */
  caseId: string | null;
  isDraftCase: boolean;
  sourceFindingId: string | null;
  name: string;
  diff: string;
  files: EvalCaseFile[];
  prTitle: string;
  prDescription: string;
  expectations: EvalExpectation[];
  lastResult: EvalCaseResult | null;
  missingPatch: boolean;
}

export function emptyInitial(agentId: string, agentName: string | null): EditorInitial {
  return {
    agentId,
    agentName,
    caseId: null,
    isDraftCase: false,
    sourceFindingId: null,
    name: "",
    diff: "",
    files: [],
    prTitle: "",
    prDescription: "",
    expectations: [],
    lastResult: null,
    missingPatch: false,
  };
}

export function initialFromCase(c: EvalCase, agentName: string | null): EditorInitial {
  return {
    agentId: c.agent_id,
    agentName,
    caseId: c.id,
    isDraftCase: c.draft,
    sourceFindingId: c.source_finding_id,
    name: c.name,
    diff: c.inputs.diff,
    files: c.inputs.files,
    prTitle: c.inputs.pr_title,
    prDescription: c.inputs.pr_description,
    expectations: c.expectations,
    lastResult: c.last_result,
    missingPatch: false,
  };
}

/** A finding draft: an already saved case wins (AC-8), otherwise the server's prefill. */
export function initialFromDraft(d: EvalCaseDraft): EditorInitial {
  if (d.existing_case) return initialFromCase(d.existing_case, d.agent.name);
  const base = emptyInitial(d.agent.id, d.agent.name);
  if (!d.draft) return { ...base, missingPatch: d.missing_patch };
  return {
    ...base,
    sourceFindingId: d.draft.source_finding_id,
    isDraftCase: d.draft.draft,
    name: d.draft.name,
    diff: d.draft.inputs.diff,
    files: d.draft.inputs.files,
    prTitle: d.draft.inputs.pr_title,
    prDescription: d.draft.inputs.pr_description,
    expectations: d.draft.expectations,
    missingPatch: d.missing_patch || d.draft.inputs.diff.trim() === "",
  };
}

export interface FormValues {
  name: string;
  diff: string;
  files: EvalCaseFile[];
  prTitle: string;
  prDescription: string;
  expectedText: string;
}

export function initialValues(i: EditorInitial): FormValues {
  return {
    name: i.name,
    diff: i.diff,
    files: i.files,
    prTitle: i.prTitle,
    prDescription: i.prDescription,
    expectedText: JSON.stringify(i.expectations, null, 2),
  };
}

export function sameValues(a: FormValues, b: FormValues): boolean {
  return (
    a.name === b.name &&
    a.diff === b.diff &&
    a.prTitle === b.prTitle &&
    a.prDescription === b.prDescription &&
    a.expectedText === b.expectedText &&
    JSON.stringify(a.files) === JSON.stringify(b.files)
  );
}

export function toBody(
  v: FormValues,
  expectations: EvalExpectation[],
): Pick<EvalCaseCreateBody, "name" | "inputs" | "expectations"> {
  return {
    name: v.name.trim(),
    inputs: {
      diff: v.diff,
      files: v.files.filter((f) => f.path.trim() !== "").map((f) => ({ path: f.path.trim(), content: f.content })),
      pr_title: v.prTitle,
      pr_description: v.prDescription,
    },
    expectations,
  };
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
  "config_error",
]);

export interface ApiErrorView {
  field: ErrorField;
  /** i18n key under `errors.` when the code is known, otherwise the raw server message (409/422 only). */
  key: string | null;
  message: string | null;
}

/** Maps a failed request to the field it belongs to and a translatable key. */
export function describeApiError(err: unknown): ApiErrorView {
  if (err instanceof ApiError) {
    const code = err.status === 413 ? "payload_too_large" : err.code;
    const field = (code && FIELD_BY_CODE[code]) || "general";
    if (code && KNOWN_CODES.has(code)) return { field, key: code, message: null };
    if (err.status === 409 || err.status === 422) return { field, key: null, message: err.message };
  }
  return { field: "general", key: "generic", message: null };
}
