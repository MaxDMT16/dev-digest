/* Last-run result line of the case editor (AC-19, AC-81): status text, counts, duration, cost or "unknown". */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { EvalCaseResult } from "@devdigest/shared";
import { formatEvalCost } from "@/lib/eval";
import { s } from "./styles";

export function LastRunBox({ result }: { result: EvalCaseResult | null }) {
  const t = useTranslations("eval");
  if (!result) {
    return (
      <div role="status" style={s.muted}>
        {t("editor.lastRun")}: {t("editor.lastRunNone")}
      </div>
    );
  }
  const Ico = result.status === "pass" ? Icon.CheckCircle : result.status === "fail" ? Icon.XCircle : Icon.AlertTriangle;
  const cost = formatEvalCost(result.cost_usd, false, t("cost.unknown"));
  return (
    <div role="status" style={s.result(result.status)}>
      <Ico size={18} />
      <span>
        {result.status === "error" ? (
          <>
            <strong>{t("editor.lastRunErrorLabel")}</strong>
            {" · "}
            {t("editor.lastRunError", { reason: result.error_reason ?? t("errors.generic") })}
          </>
        ) : (
          <>
            <strong>{result.status === "pass" ? t("editor.lastRunPassed") : t("editor.lastRunFailed")}</strong>
            {" · "}
            {t("editor.lastRunSummary", {
              expected: result.expected_count,
              got: result.got_count == null ? t("metric.na") : String(result.got_count),
              duration: (result.duration_ms / 1000).toFixed(1),
              cost,
            })}
          </>
        )}
      </span>
    </div>
  );
}
