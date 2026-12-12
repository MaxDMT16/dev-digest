/* Pure helpers for the case editor: initial form values and the mapping of API errors to fields. */
import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseFile,
  EvalCaseResult,
  EvalCaseCreateBody,
  EvalExpectation,
} from "@devdigest/shared";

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
