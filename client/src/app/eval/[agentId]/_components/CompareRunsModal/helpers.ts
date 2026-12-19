/* Pure helpers for the Compare modal: metric rows and the signed cost delta. No React. */

import type { EvalRunComparison } from "@devdigest/shared";
import { formatUsd } from "@/lib/format-usage";
import { METRIC_COLOR } from "@/app/eval/helpers";

export interface MetricRow {
  key: "recall" | "precision" | "citation";
  label: string;
  color: string;
  from: number | null;
  to: number | null;
  delta: number | null;
}

export interface MetricLabels {
  recall: string;
  precision: string;
  citation: string;
}

/** The three metric cards (old value, new value, delta), in display order. */
export function buildMetricRows(cmp: EvalRunComparison, labels: MetricLabels): MetricRow[] {
  const o = cmp.old.run.metrics;
  const n = cmp.new.run.metrics;
  const d = cmp.deltas;
  return [
    { key: "recall", label: labels.recall, color: METRIC_COLOR.recall, from: o.recall, to: n.recall, delta: d.recall },
    { key: "precision", label: labels.precision, color: METRIC_COLOR.precision, from: o.precision, to: n.precision, delta: d.precision },
    { key: "citation", label: labels.citation, color: METRIC_COLOR.citation_accuracy, from: o.citation_accuracy, to: n.citation_accuracy, delta: d.citation_accuracy },
  ];
}

/** Signed cost delta: "+$0.012", "-$0.004", "$0"-style for zero; null when unknown. */
export function formatCostDelta(delta: number | null | undefined): string | null {
  if (delta == null) return null;
  return `${signOf(delta)}${formatUsd(Math.abs(delta))}`;
}

function signOf(n: number): string {
  if (n > 0) return "+";
  if (n < 0) return "-";
  return "";
}
