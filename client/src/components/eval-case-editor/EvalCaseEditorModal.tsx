/* EvalCaseEditorModal — create, edit or turn-a-finding-into a case (SPEC-03, AC-3..AC-22).
   Resolves the mode to initial values (one request at most), then hands over to the form.
   Cancel or close stores nothing; only Save writes. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import { FocusTrapModal } from "@/components/focus-trap";
import { useAgent } from "@/lib/hooks/agents";
import { useEvalCase, useEvalCaseDraft } from "@/lib/hooks";
import { EvalCaseEditorForm } from "./EvalCaseEditorForm";
import { describeApiError } from "@/lib/eval";
import { emptyInitial, initialFromCase, initialFromDraft, type EditorInitial } from "./helpers";
import { s } from "./styles";

export type EvalCaseEditorMode =
  | { kind: "new"; agentId: string }
  | { kind: "edit"; agentId: string; caseId: string }
  | { kind: "finding"; findingId: string };

export interface EvalCaseEditorModalProps {
  mode: EvalCaseEditorMode;
  onClose: () => void;
}

function Shell({ title, onClose, onRetry, children }: { title: string; onClose: () => void; onRetry?: () => void; children: React.ReactNode }) {
  const t = useTranslations("eval");
  return (
    <FocusTrapModal
      width={560}
      title={title}
      onClose={onClose}
      footer={
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {onRetry && (
            <Button kind="primary" onClick={onRetry}>
              {t("errors.retry")}
            </Button>
          )}
          <Button kind="secondary" onClick={onClose}>
            {t("editor.close")}
          </Button>
        </div>
      }
    >
      <div style={s.message}>{children}</div>
    </FocusTrapModal>
  );
}

export function EvalCaseEditorModal({ mode, onClose }: EvalCaseEditorModalProps) {
  const t = useTranslations("eval");
  const agentId = mode.kind === "finding" ? null : mode.agentId;
  const agent = useAgent(agentId);
  const draft = useEvalCaseDraft(mode.kind === "finding" ? mode.findingId : null, mode.kind === "finding");
  const existing = useEvalCase(agentId, mode.kind === "edit" ? mode.caseId : null);

  const agentName = agent.data?.name ?? null;
  let derived: EditorInitial | null = null;
  if (mode.kind === "new") derived = emptyInitial(mode.agentId, agentName);
  else if (mode.kind === "edit" && existing.data) derived = initialFromCase(existing.data, agentName);
  else if (mode.kind === "finding" && draft.data) derived = initialFromDraft(draft.data);

  // The form is seeded once: later refetches (a save invalidates the draft query) must not reset edits.
  const seed = React.useRef<EditorInitial | null>(null);
  if (!seed.current && derived) seed.current = derived;
  const initial = seed.current;

  const failed = mode.kind === "finding" ? draft : mode.kind === "edit" ? existing : null;
  if (failed?.isError && !failed.data) {
    const e = describeApiError(failed.error);
    return (
      <Shell title={t("editor.fromFindingTitle")} onClose={onClose} onRetry={e.retryable ? () => void failed.refetch() : undefined}>
        <div role="alert" style={s.alert}>
          {e.key ? t(`errors.${e.key}`, { max: 20, confirmed: 0 }) : e.message}
        </div>
      </Shell>
    );
  }

  if (!initial) {
    return (
      <Shell title={t("editor.newTitle")} onClose={onClose}>
        <div role="status" aria-label={t("editor.loading")} style={{ display: "grid", gap: 10 }}>
          <Skeleton height={20} />
          <Skeleton height={120} />
        </div>
      </Shell>
    );
  }
  return (
    <EvalCaseEditorForm initial={initial} agentName={agentName ?? initial.agentName} kind={mode.kind} onClose={onClose} />
  );
}
