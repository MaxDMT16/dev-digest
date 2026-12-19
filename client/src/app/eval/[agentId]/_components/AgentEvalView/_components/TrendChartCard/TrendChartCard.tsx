/* TrendChartCard — recall / precision / citation over the period's completed runs (needs two points). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { LineChart, SectionLabel } from "@devdigest/ui";
import type { EvalRunSummary } from "@devdigest/shared";
import { METRIC_COLOR } from "@/app/eval/helpers";

const LEGEND = [
  { metric: "recall", label: "recall" },
  { metric: "precision", label: "precision" },
  { metric: "citation_accuracy", label: "citation" },
] as const;

export function TrendChartCard({ points }: { points: ReadonlyArray<EvalRunSummary> }) {
  const t = useTranslations("eval");
  return (
    <div style={{ marginTop: 16, padding: 18, background: "var(--bg-elevated)", border: "1px solid var(--border)", borderRadius: 10 }}>
      <SectionLabel
        icon="TrendingUp"
        right={
          <span style={{ display: "flex", gap: 14, fontSize: 12, color: "var(--text-secondary)" }}>
            {LEGEND.map((l) => (
              <span key={l.metric} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span aria-hidden="true" style={{ width: 12, height: 2, background: METRIC_COLOR[l.metric] }} />
                {t(`detail.legend.${l.label}`)}
              </span>
            ))}
          </span>
        }
      >
        {t("detail.trend")}
      </SectionLabel>
      {points.length >= 2 ? (
        <div role="img" aria-label={t("detail.trend")}>
          <LineChart
            w={1000}
            h={220}
            yMin={0}
            yMax={1}
            series={LEGEND.map((l) => ({
              name: t(`detail.legend.${l.label}`),
              color: METRIC_COLOR[l.metric],
              data: points.map((p) => p.metrics[l.metric] ?? 0),
            }))}
          />
        </div>
      ) : (
        <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("detail.chartNeedsTwo")}</p>
      )}
    </div>
  );
}
