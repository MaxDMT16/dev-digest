/* MetricBar — a thin horizontal bar plus its percentage; n/a is text, never an empty bar. */
import React from "react";
import { formatMetric } from "@/lib/eval";

export interface MetricBarProps {
  value: number | null | undefined;
  color: string;
  naLabel: string;
  label: string;
}

export function MetricBar({ value, color, naLabel, label }: MetricBarProps) {
  const pct = value == null ? 0 : Math.max(0, Math.min(1, value)) * 100;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
      {value != null && (
        <div aria-hidden="true" style={{ flex: 1, height: 5, borderRadius: 3, background: "var(--bg-hover, rgba(255,255,255,0.08))" }}>
          <div style={{ width: `${pct}%`, height: "100%", borderRadius: 3, background: color }} />
        </div>
      )}
      <span className="tnum" aria-label={`${label} ${formatMetric(value, naLabel)}`} style={{ fontSize: 12, color: "var(--text-secondary)", minWidth: 34, textAlign: "right" }}>
        {formatMetric(value, naLabel)}
      </span>
    </div>
  );
}

export default MetricBar;
