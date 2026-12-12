/* The editor body: layout of the name, input and expected-output panes. State and save / run / confirm
   live in `useEvalCaseForm`. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { FocusTrapModal } from "@/components/focus-trap";
import { EvalStatusBadge } from "@/components/eval-status";
import { EvalCaseFooter } from "./EvalCaseFooter";
import { ExpectedPane } from "./ExpectedPane";
import type { EditorInitial } from "./helpers";
import { InputPanel } from "./InputPanel";
import { NameField } from "./NameField";
import { s } from "./styles";
import { useEvalCaseForm } from "./useEvalCaseForm";

export interface EvalCaseEditorFormProps {
  initial: EditorInitial;
  agentName: string | null;
  kind: "new" | "edit" | "finding";
  onClose: () => void;
}

export function EvalCaseEditorForm({ initial, agentName, kind, onClose }: EvalCaseEditorFormProps) {
  const t = useTranslations("eval");
  const f = useEvalCaseForm(initial, kind, onClose);
  const nameRef = React.useRef<HTMLInputElement>(null);

  return (
    <FocusTrapModal
      width={980}
      title={f.title}
      subtitle={t("editor.subtitle", { agent: agentName ?? "" })}
      onClose={onClose}
      onEscape={f.busy ? null : onClose}
      initialFocusRef={nameRef}
      footer={
        <EvalCaseFooter
          runOnSave={f.runOnSave}
          onRunOnSaveChange={f.setRunOnSave}
          activeRun={f.activeRun}
          hint={f.hint}
          canRun={!!f.storedId && !f.dirty}
          running={f.running}
          saving={f.saving}
          busy={f.busy}
          onClose={onClose}
          onRun={f.runCase}
          onSave={f.save}
        />
      }
    >
      <div style={s.grid}>
        <div style={s.left}>
          {(f.isDraft || kind === "finding") && (
            <div style={s.topRow}>
              {f.isDraft && <EvalStatusBadge status="draft" />}
              {f.isDraft && f.storedId && (
                <Button kind="secondary" size="sm" icon="Check" disabled={f.busy} onClick={f.confirmCase}>
                  {t("editor.confirmDraft")}
                </Button>
              )}
              {kind === "finding" && !f.storedId && <span style={s.muted}>{t("editor.fromFinding")}</span>}
            </div>
          )}
          <NameField
            value={f.values.name}
            onChange={(name) => f.change({ name })}
            inputRef={nameRef}
            error={f.serverName ?? ((f.submitted && f.nameError) || null)}
          />
          <InputPanel
            values={f.values}
            onChange={f.change}
            diffError={(f.submitted && f.diffError) || f.serverDiff || null}
            missingPatch={initial.missingPatch}
          />
        </div>
        <ExpectedPane
          text={f.values.expectedText}
          onChange={(expectedText) => f.change({ expectedText })}
          parsed={f.parsed}
          lastResult={f.lastResult}
          generalError={f.serverGeneral}
        />
      </div>
    </FocusTrapModal>
  );
}
