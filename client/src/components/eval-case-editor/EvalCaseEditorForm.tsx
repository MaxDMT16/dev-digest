/* The editor body: form state, validation, save / run / confirm. Server data is read through hooks;
   only the unsaved edits live in local state. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Icon, Toggle } from "@devdigest/ui";
import type { EvalCase, EvalCaseResult } from "@devdigest/shared";
import { FocusTrapModal } from "@/components/focus-trap";
import { EvalStatusBadge } from "@/components/eval-status";
import { describeApiError, insertSkeleton, parseExpectations, type ApiErrorView } from "@/lib/eval";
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
  initialValues,
  sameValues,
  toBody,
  type EditorInitial,
  type FormValues,
} from "./helpers";
import { InputPanel } from "./InputPanel";
import { LastRunBox } from "./LastRunBox";
import { MatchingHelp } from "./MatchingHelp";
import { s } from "./styles";

export interface EvalCaseEditorFormProps {
  initial: EditorInitial;
  agentName: string | null;
  kind: "new" | "edit" | "finding";
  onClose: () => void;
}

export function EvalCaseEditorForm({ initial, agentName, kind, onClose }: EvalCaseEditorFormProps) {
  const t = useTranslations("eval");
  const agentId = initial.agentId;

  const [values, setValues] = React.useState<FormValues>(() => initialValues(initial));
  const [baseline, setBaseline] = React.useState<FormValues>(values);
  const [storedId, setStoredId] = React.useState<string | null>(initial.caseId);
  const [submitted, setSubmitted] = React.useState(false);
  const [runOnSave, setRunOnSave] = React.useState(true);
  const [error, setError] = React.useState<ApiErrorView | null>(null);
  const [runResult, setRunResult] = React.useState<EvalCaseResult | null>(null);
  const nameRef = React.useRef<HTMLInputElement>(null);

  const cases = useEvalCases(agentId);
  const summary = useEvalSummary(agentId);
  const stored = useEvalCase(agentId, storedId);
  const create = useCreateEvalCase(agentId);
  const update = useUpdateEvalCase(agentId);
  const run = useRunEvalCase(agentId);
  const confirm = useConfirmEvalCase(agentId);

  const activeRun = !!summary.data?.active_run;
  const busy = create.isPending || update.isPending || run.isPending || confirm.isPending;
  const dirty = !sameValues(values, baseline);
  const isDraft = storedId ? (stored.data?.draft ?? initial.isDraftCase) : initial.isDraftCase;
  const lastResult = runResult ?? stored.data?.last_result ?? initial.lastResult;

  const parsed = React.useMemo(() => parseExpectations(values.expectedText), [values.expectedText]);

  const taken = (cases.data?.cases ?? []).some(
    (c: EvalCase) => c.id !== storedId && c.name.trim() === values.name.trim(),
  );
  const nameError =
    values.name.trim() === ""
      ? t("editor.nameRequired")
      : taken
        ? t("errors.eval_case_name_taken")
        : null;
  const diffError = values.diff.trim() === "" ? t("editor.diffRequired") : null;

  const serverText = (e: ApiErrorView) => (e.key ? t(`errors.${e.key}`, { max: 20, confirmed: 0 }) : (e.message ?? ""));
  const serverName = error?.field === "name" ? serverText(error) : null;
  const serverDiff = error?.field === "diff" ? serverText(error) : null;
  const serverGeneral = error?.field === "general" ? serverText(error) : null;

  const change = (patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setError(null);
  };

  const runCaseHint = !storedId
    ? t("editor.runHintNew")
    : dirty
      ? t("editor.runHintDirty")
      : activeRun
        ? t("editor.runHintActive")
        : null;

  async function save() {
    setSubmitted(true);
    if (nameError || diffError || !parsed.ok) return;
    setError(null);
    try {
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
    } catch (e) {
      setError(describeApiError(e));
    }
  }

  async function runCase() {
    if (!storedId) return;
    setError(null);
    try {
      setRunResult(await run.mutateAsync(storedId));
    } catch (e) {
      setError(describeApiError(e));
    }
  }

  async function confirmCase() {
    if (!storedId) return;
    setError(null);
    try {
      await confirm.mutateAsync(storedId);
    } catch (e) {
      setError(describeApiError(e));
    }
  }

  const title =
    storedId || kind === "edit"
      ? t("editor.editTitle", { name: baseline.name })
      : kind === "finding"
        ? t("editor.fromFindingTitle")
        : t("editor.newTitle");

  const toggleDisabled = activeRun;

  return (
    <FocusTrapModal
      width={980}
      title={title}
      subtitle={t("editor.subtitle", { agent: agentName ?? "" })}
      onClose={onClose}
      onEscape={busy ? null : onClose}
      initialFocusRef={nameRef}
      footer={
        <div style={s.footer}>
          <label style={{ ...s.runOnSave, opacity: toggleDisabled ? 0.55 : 1 }}>
            <Toggle
              on={runOnSave && !toggleDisabled}
              onChange={(v) => {
                if (!toggleDisabled) setRunOnSave(v);
              }}
            />
            {t("editor.runOnSave")}
          </label>
          <span style={s.spacer} />
          {runCaseHint && (
            <span id="eval-run-hint" style={s.muted}>
              {runCaseHint}
            </span>
          )}
          <Button kind="secondary" onClick={onClose}>
            {t("editor.cancel")}
          </Button>
          <Button
            kind="secondary"
            icon="Play"
            loading={run.isPending}
            disabled={!storedId || dirty || activeRun || busy}
            aria-describedby={runCaseHint ? "eval-run-hint" : undefined}
            onClick={runCase}
          >
            {t("editor.runCase")}
          </Button>
          <Button kind="primary" icon="Check" disabled={busy} onClick={save}>
            {create.isPending || update.isPending ? t("editor.saving") : t("editor.save")}
          </Button>
        </div>
      }
    >
      <div style={s.grid}>
        <div style={s.left}>
          {(isDraft || kind === "finding") && (
            <div style={s.topRow}>
              {isDraft && <EvalStatusBadge status="draft" />}
              {isDraft && storedId && (
                <Button kind="secondary" size="sm" icon="Check" disabled={busy} onClick={confirmCase}>
                  {t("editor.confirmDraft")}
                </Button>
              )}
              {kind === "finding" && !storedId && <span style={s.muted}>{t("editor.fromFinding")}</span>}
            </div>
          )}
          <div style={s.fieldBlock}>
            <label htmlFor="eval-case-name" style={s.label}>
              {t("editor.nameLabel")}
              <span aria-hidden="true" style={s.required}>
                *
              </span>
            </label>
            <input
              id="eval-case-name"
              ref={nameRef}
              required
              aria-invalid={(submitted && !!nameError) || !!serverName ? true : undefined}
              value={values.name}
              placeholder={t("editor.namePlaceholder")}
              onChange={(e) => change({ name: e.target.value })}
              style={{ ...s.input, marginTop: 6 }}
            />
            {((submitted && nameError) || serverName) && (
              <div role="alert" style={s.fieldError}>
                {serverName ?? nameError}
              </div>
            )}
          </div>
          <InputPanel
            values={values}
            onChange={change}
            diffError={(submitted && diffError) || serverDiff || null}
            missingPatch={initial.missingPatch}
          />
        </div>

        <div style={s.right}>
          <div style={s.expectedHead}>
            <label htmlFor="eval-expected" style={s.label}>
              {t("editor.expectedOutput")}
            </label>
            <span style={s.badge(parsed.ok)}>
              {parsed.ok ? <Icon.Check size={12} /> : <Icon.AlertTriangle size={12} />}
              {parsed.ok ? t("editor.validJson") : t("editor.invalidJson", { reason: parsed.reason })}
            </span>
            <span style={s.spacer} />
            <Button
              kind="secondary"
              size="sm"
              icon="Plus"
              onClick={() => change({ expectedText: insertSkeleton(values.expectedText) })}
            >
              {t("editor.skeleton")}
            </Button>
          </div>
          <textarea
            id="eval-expected"
            wrap="off"
            spellCheck={false}
            aria-invalid={!parsed.ok ? true : undefined}
            value={values.expectedText}
            onChange={(e) => change({ expectedText: e.target.value })}
            style={s.jsonArea}
          />
          <MatchingHelp />
          <LastRunBox result={lastResult} />
          {serverGeneral && (
            <div role="alert" style={s.alert}>
              {serverGeneral}
            </div>
          )}
        </div>
      </div>
    </FocusTrapModal>
  );
}
