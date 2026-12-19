/* RegressionBanner — warns when a metric dropped against the previous run of the latest config version. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { EvalAgentSummary } from "@devdigest/shared";

const METRIC_LABEL = {
  recall: "metric.recall",
  precision: "metric.precision",
  citation_accuracy: "metric.citation",
} as const;

export interface RegressionBannerProps {
  regressions: EvalAgentSummary["regressions"];
  version: number;
}

export function RegressionBanner({ regressions, version }: RegressionBannerProps) {
  const t = useTranslations("eval");
  return (
    <div
      role="status"
      style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", marginBottom: 16, borderRadius: 9, border: "1px solid var(--warn)", background: "rgba(245,158,11,0.08)", fontSize: 14 }}
    >
      <Icon.AlertTriangle size={16} style={{ color: "var(--warn)" }} aria-hidden="true" />
      <span>
        {regressions
          .map((r) => t("detail.regression", { metric: t(METRIC_LABEL[r.metric]), points: Math.round(r.drop_pp), version }))
          .join(" · ")}
      </span>
    </div>
  );
}
