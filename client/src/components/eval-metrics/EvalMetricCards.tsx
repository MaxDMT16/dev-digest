/* EvalMetricCards — recall, precision, citation accuracy and cases passed of the latest eval run,
   with the change against the previous run (AC-37, AC-54, AC-55). n/a is shown as text, never 0%. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { EvalMetricDeltas, EvalRunSummary } from "@devdigest/shared";
import { formatDeltaPp, formatMetric } from "@/lib/eval";

export interface EvalMetricCardsProps {
  latest: EvalRunSummary | null;
  deltas: EvalMetricDeltas | null;
}

type MetricKey = "recall" | "precision" | "citation_accuracy";

const METRICS: ReadonlyArray<{ key: MetricKey; labelKey: string; color: string }> = [
  { key: "recall", labelKey: "metric.recall", color: "var(--accent)" },
  { key: "precision", labelKey: "metric.precision", color: "var(--ok)" },
  { key: "citation_accuracy", labelKey: "metric.citation", color: "var(--warn)" },
];

const card: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  background: "var(--bg-elevated)",
  border: "1px solid var(--border)",
  borderRadius: 9,
  padding: 18,
};
const label: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--text-muted)",
  letterSpacing: "0.03em",
  textTransform: "uppercase",
};
const valueRow: React.CSSProperties = { display: "flex", alignItems: "baseline", gap: 10, marginTop: 12 };
const value: React.CSSProperties = { fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" };
const srOnly: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};

function Delta({ delta }: { delta: number | null | undefined }) {
  const t = useTranslations("eval");
  const text = formatDeltaPp(delta);
  if (text == null || delta == null) return <span style={srOnly}>{t("delta.none")}</span>;
  const pp = Math.round(delta * 100);
  const Ico = pp === 0 ? Icon.Slash : pp > 0 ? Icon.ArrowUp : Icon.ArrowDown;
  const color = pp === 0 ? "var(--text-muted)" : pp > 0 ? "var(--ok)" : "var(--crit)";
  const accessible =
    pp === 0 ? t("delta.same") : t(pp > 0 ? "delta.up" : "delta.down", { value: `${Math.abs(pp)}pp` });
  return (
    <span
      role="img"
      aria-label={accessible}
      style={{ display: "inline-flex", alignItems: "center", gap: 2, fontSize: 13, fontWeight: 600, color }}
    >
      <Ico size={12} aria-hidden="true" />
      <span aria-hidden="true" className="tnum">
        {text}
      </span>
    </span>
  );
}

export function EvalMetricCards({ latest, deltas }: EvalMetricCardsProps) {
  const t = useTranslations("eval");
  const na = t("metric.na");
  return (
    <div style={{ display: "flex", gap: 14 }}>
      {METRICS.map((m) => (
        <div key={m.key} style={card} role="group" aria-label={t(m.labelKey)}>
          <span style={label}>{t(m.labelKey)}</span>
          <div style={valueRow}>
            <span className="tnum" style={{ ...value, color: latest ? m.color : "var(--text-muted)" }}>
              {formatMetric(latest?.metrics[m.key], na)}
            </span>
            {latest && <Delta delta={deltas?.[m.key]} />}
          </div>
        </div>
      ))}
      <div style={card} role="group" aria-label={t("metric.casesPassed")}>
        <span style={label}>{t("metric.casesPassed")}</span>
        <div style={valueRow}>
          <span className="tnum" style={{ ...value, color: latest ? "var(--text-primary)" : "var(--text-muted)" }}>
            {latest ? `${latest.passed_count}/${latest.case_count}` : na}
          </span>
        </div>
      </div>
    </div>
  );
}

export default EvalMetricCards;
