/* RunEvalButton — starts a full eval run of an agent (SPEC-03 AC-56..AC-59).
   The POST happens only after the user confirms the case count and estimated cost.
   While a run is active it shows "Running x/N" and is disabled. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { EvalAgentSummary } from "@devdigest/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { describeApiError } from "@/components/eval-case-editor/helpers";
import { useStartEvalRun } from "@/lib/hooks/evals";
import { formatEvalCost } from "@/lib/eval";
import { ApiError } from "@/lib/api";
import { useToast } from "@/lib/toast";

export interface RunEvalButtonProps {
  agentId: string;
  /** Agent summary; undefined while it loads (the button is then disabled). */
  summary: EvalAgentSummary | undefined;
  /** Idle label, e.g. "Run all evals" or "Run eval". */
  label: string;
  kind?: "primary" | "secondary";
}

export function RunEvalButton({ agentId, summary, label, kind = "secondary" }: RunEvalButtonProps) {
  const t = useTranslations("eval");
  const toast = useToast();
  const start = useStartEvalRun(agentId);
  const [confirming, setConfirming] = React.useState(false);

  const active = summary?.active_run ?? null;
  const count = summary?.confirmed_cases ?? 0;
  const noCases = !!summary && count === 0;
  const running = !!active || start.isPending;
  const disabled = !summary || running || noCases;

  const onConfirm = () => {
    start.mutate(undefined, {
      onSuccess: () => setConfirming(false),
      onError: (err) => {
        setConfirming(false);
        const view = describeApiError(err);
        // The cap in eval_too_many_cases is only known to the server: show its message.
        const serverText = view.key === "eval_too_many_cases" && err instanceof ApiError ? err.message : null;
        toast.error(serverText ?? (view.key ? t(`errors.${view.key}`) : (view.message ?? t("errors.generic"))));
      },
    });
  };

  return (
    <>
      <Button
        kind={kind}
        icon="Play"
        loading={running}
        disabled={disabled}
        title={noCases ? t("errors.eval_no_cases") : undefined}
        onClick={() => setConfirming(true)}
      >
        {active ? t("tab.progress", { done: active.finished_count, total: active.case_count }) : label}
      </Button>
      {confirming && (
        <ConfirmDialog
          title={t("runConfirm.title")}
          message={t("runConfirm.message", {
            count,
            cost: formatEvalCost(summary?.estimated_cost_usd, false, t("runConfirm.estimateUnknown")),
          })}
          confirmLabel={t("runConfirm.confirm")}
          cancelLabel={t("runConfirm.cancel")}
          pending={start.isPending}
          onConfirm={onConfirm}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export default RunEvalButton;
