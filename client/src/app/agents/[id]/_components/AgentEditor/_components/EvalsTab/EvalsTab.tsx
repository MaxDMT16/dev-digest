/* Evals tab — metrics of the latest run, the agent's eval cases and run controls (SPEC-03).
   Server data is read from the query cache through hooks; only the open editor/delete target is local state. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Agent, EvalCase } from "@devdigest/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EvalCaseEditorModal, type EvalCaseEditorMode } from "@/components/eval-case-editor";
import { EvalMetricCards } from "@/components/eval-metrics";
import { RunEvalButton } from "@/components/eval-run-button";
import { describeApiError } from "@/components/eval-case-editor/helpers";
import { useDeleteEvalCase, useEvalCases, useEvalSummary, useRunEvalCase } from "@/lib/hooks/evals";
import { caseStatus } from "@/lib/eval";
import { useToast } from "@/lib/toast";
import { EvalCaseRow } from "./_components/EvalCaseRow";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("eval");
  const toast = useToast();
  const summaryQ = useEvalSummary(agent.id);
  const casesQ = useEvalCases(agent.id);
  const runCase = useRunEvalCase(agent.id);
  const del = useDeleteEvalCase(agent.id);
  const [editor, setEditor] = React.useState<EvalCaseEditorMode | null>(null);
  const [toDelete, setToDelete] = React.useState<EvalCase | null>(null);
  const [runningId, setRunningId] = React.useState<string | null>(null);
  const trigger = React.useRef<HTMLElement | null>(null);

  if (summaryQ.isLoading || casesQ.isLoading) {
    return (
      <div style={s.wrap} aria-busy="true" aria-label={t("tab.loading")}>
        <Skeleton height={96} />
        <div style={{ height: 24 }} />
        <Skeleton height={200} />
      </div>
    );
  }
  if (summaryQ.isError || casesQ.isError || !casesQ.data) {
    return (
      <ErrorState
        body={t("errors.load")}
        onRetry={() => {
          void summaryQ.refetch();
          void casesQ.refetch();
        }}
      />
    );
  }

  const summary = summaryQ.data;
  const cases = casesQ.data.cases;
  const runnable = cases.filter((c) => !c.draft);
  const passed = runnable.filter((c) => caseStatus(c) === "pass").length;
  const anyRunActive = !!summary?.active_run;

  const openEditor = (mode: EvalCaseEditorMode, el: HTMLElement) => {
    trigger.current = el;
    setEditor(mode);
  };
  const closeEditor = () => {
    setEditor(null);
    const el = trigger.current;
    // The modal restores focus best-effort; make sure it lands on our trigger.
    setTimeout(() => el?.isConnected && el.focus(), 0);
  };
  const failToast = (err: unknown) => {
    const view = describeApiError(err);
    toast.error(view.key ? t(`errors.${view.key}`) : (view.message ?? t("errors.generic")));
  };
  const onRun = (c: EvalCase) => {
    setRunningId(c.id);
    runCase.mutate(c.id, { onError: failToast, onSettled: () => setRunningId(null) });
  };
  const confirmDelete = () => {
    if (!toDelete) return;
    del.mutate(toDelete.id, {
      onSuccess: () => setToDelete(null),
      onError: (err) => {
        setToDelete(null);
        failToast(err);
      },
    });
  };

  return (
    <div style={s.wrap}>
      <div style={s.metricsHead}>
        <span style={s.sectionLabel}>{t("tab.metricsTitle")}</span>
        <Link href={`/eval/${agent.id}`} style={s.link}>
          {t("tab.viewDashboard")}
        </Link>
      </div>
      <EvalMetricCards latest={summary?.latest ?? null} deltas={summary?.deltas ?? null} />

      <div style={s.casesHead}>
        <h2 style={s.h2}>{t("tab.casesHeading")}</h2>
        <Badge color="var(--ok)" bg="var(--ok-bg)">
          {t("tab.passing", { passed, total: runnable.length })}
        </Badge>
        <div style={s.actions}>
          <RunEvalButton agentId={agent.id} summary={summary} label={t("tab.runAll")} />
          <Button kind="primary" icon="Plus" onClick={(e) => openEditor({ kind: "new", agentId: agent.id }, e.currentTarget)}>
            {t("tab.newCase")}
          </Button>
        </div>
      </div>

      {cases.length === 0 ? (
        <EmptyState icon="Gauge" title={t("tab.empty")} />
      ) : (
        <ul style={s.list}>
          {cases.map((c) => (
            <EvalCaseRow
              key={c.id}
              evalCase={c}
              runDisabled={anyRunActive || runningId === c.id}
              onRun={onRun}
              onEdit={(row, el) => openEditor({ kind: "edit", agentId: agent.id, caseId: row.id }, el)}
              onDelete={setToDelete}
            />
          ))}
        </ul>
      )}

      {editor && <EvalCaseEditorModal mode={editor} onClose={closeEditor} />}
      {toDelete && (
        <ConfirmDialog
          destructive
          title={t("tab.deleteTitle")}
          message={t("tab.deleteMessage", { name: toDelete.name })}
          confirmLabel={t("tab.deleteConfirm")}
          cancelLabel={t("tab.deleteCancel")}
          pending={del.isPending}
          onConfirm={confirmDelete}
          onCancel={() => setToDelete(null)}
        />
      )}
    </div>
  );
}
