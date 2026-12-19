/* useEvalCaseForm — state, validation and save / run / confirm of the case editor form.
   Server data is read through hooks; only the unsaved edits live in local state. */
import React from "react";
import { useTranslations } from "next-intl";
import type { EvalCaseResult } from "@devdigest/shared";
import { apiErrorText, describeApiError, parseExpectations, type ApiErrorView } from "@/lib/eval";
import {
  useConfirmEvalCase,
  useCreateEvalCase,
  useEvalCase,
  useEvalCases,
  useEvalSummary,
  useRunEvalCase,
  useUpdateEvalCase,
} from "@/lib/hooks";
import {
  editorTitleKey,
  initialValues,
  isNameTaken,
  nameErrorKey,
  runCaseHintKey,
  sameValues,
  toBody,
  type EditorInitial,
  type FormValues,
} from "./helpers";

export function useEvalCaseForm(initial: EditorInitial, kind: "new" | "edit" | "finding", onClose: () => void) {
  const t = useTranslations("eval");
  const agentId = initial.agentId;

  const [values, setValues] = React.useState<FormValues>(() => initialValues(initial));
  const [baseline, setBaseline] = React.useState<FormValues>(values);
  const [storedId, setStoredId] = React.useState<string | null>(initial.caseId);
  const [submitted, setSubmitted] = React.useState(false);
  const [runOnSave, setRunOnSave] = React.useState(true);
  const [error, setError] = React.useState<ApiErrorView | null>(null);
  const [runResult, setRunResult] = React.useState<EvalCaseResult | null>(null);

  const cases = useEvalCases(agentId);
  const summary = useEvalSummary(agentId);
  const stored = useEvalCase(agentId, storedId);
  const create = useCreateEvalCase(agentId);
  const update = useUpdateEvalCase(agentId);
  const run = useRunEvalCase(agentId);
  const confirm = useConfirmEvalCase(agentId);

  const activeRun = !!summary.data?.active_run;
  const saving = create.isPending || update.isPending;
  const busy = saving || run.isPending || confirm.isPending;
  const dirty = !sameValues(values, baseline);
  const isDraft = storedId ? (stored.data?.draft ?? initial.isDraftCase) : initial.isDraftCase;
  const lastResult = runResult ?? stored.data?.last_result ?? initial.lastResult;

  const parsed = React.useMemo(() => parseExpectations(values.expectedText), [values.expectedText]);

  const taken = isNameTaken(cases.data?.cases ?? [], storedId, values.name);
  const nameKey = nameErrorKey(values.name, taken);
  const nameError = nameKey ? t(nameKey) : null;
  const diffError = values.diff.trim() === "" ? t("editor.diffRequired") : null;

  const serverFor = (field: ApiErrorView["field"]) => (error?.field === field ? apiErrorText(t, error) : null);
  const hintKey = runCaseHintKey({ storedId, dirty, activeRun });

  const change = (patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setError(null);
  };

  async function attempt(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(describeApiError(e));
    }
  }

  async function save() {
    setSubmitted(true);
    if (nameError || diffError || !parsed.ok) return;
    await attempt(async () => {
      const body = toBody(values, parsed.value);
      const saved = storedId
        ? await update.mutateAsync({ caseId: storedId, body })
        : await create.mutateAsync({
            ...body,
            ...(initial.sourceFindingId ? { source_finding_id: initial.sourceFindingId } : {}),
            ...(initial.isDraftCase ? { draft: true } : {}),
          });
      setStoredId(saved.id);
      setBaseline(values);
      if (runOnSave && !activeRun) {
        // Stay open: the result line is the feedback (AC-20).
        setRunResult(await run.mutateAsync(saved.id));
        return;
      }
      onClose();
    });
  }

  const runCase = () => (storedId ? attempt(async () => void setRunResult(await run.mutateAsync(storedId))) : undefined);
  const confirmCase = () => (storedId ? attempt(async () => void (await confirm.mutateAsync(storedId))) : undefined);

  return {
    values,
    change,
    storedId,
    submitted,
    runOnSave,
    setRunOnSave,
    activeRun,
    saving,
    running: run.isPending,
    busy,
    dirty,
    isDraft,
    lastResult,
    parsed,
    nameError,
    diffError,
    serverName: serverFor("name"),
    serverDiff: serverFor("diff"),
    serverGeneral: serverFor("general"),
    hint: hintKey ? t(hintKey) : null,
    title: t(editorTitleKey(storedId, kind), { name: baseline.name }),
    save,
    runCase,
    confirmCase,
  };
}
