/* RunsTable — runs of the period with a checkbox per run (max 2 for Compare) and a click-through to results. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalRunSummary } from "@devdigest/shared";
import { EvalStatusBadge } from "@/components/eval-status";
import { formatEvalCost } from "@/lib/eval";
import { METRIC_COLOR, formatRanAt } from "@/app/eval/helpers";
import { MetricBar } from "@/app/eval/_components/MetricBar";

export interface RunsTableProps {
  runs: ReadonlyArray<EvalRunSummary>;
  selected: ReadonlyArray<string>;
  openRunId: string | null;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
}

const GRID = "28px 1.5fr 0.6fr 0.6fr 1.3fr 1.3fr 1.3fr 0.7fr 0.6fr 0.9fr";
const head: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
};
const row: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: GRID,
  gap: 12,
  alignItems: "center",
  padding: "12px 18px",
  borderTop: "1px solid var(--border)",
};

export function RunsTable({ runs, selected, openRunId, onToggle, onOpen }: RunsTableProps) {
  const t = useTranslations("eval");
  const na = t("metric.na");
  const full = selected.length >= 2;
  return (
    <div role="table" aria-label={t("detail.recentRuns")} style={{ background: "var(--bg-elevated)", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
      <div role="row" style={{ ...row, borderTop: "none", background: "var(--bg-surface)" }}>
        <span role="columnheader" />
        <span role="columnheader" style={head}>{t("dashboard.table.ranAt")}</span>
        <span role="columnheader" style={head}>{t("dashboard.table.version")}</span>
        <span role="columnheader" style={head}>{t("detail.table.dataset")}</span>
        <span role="columnheader" style={head}>{t("dashboard.table.recall")}</span>
        <span role="columnheader" style={head}>{t("dashboard.table.precision")}</span>
        <span role="columnheader" style={head}>{t("dashboard.table.citation")}</span>
        <span role="columnheader" style={head}>{t("dashboard.table.pass")}</span>
        <span role="columnheader" style={head}>{t("detail.table.invalid")}</span>
        <span role="columnheader" style={head}>{t("detail.table.cost")}</span>
      </div>
      {runs.map((r) => {
        const date = formatRanAt(r.started_at);
        const checked = selected.includes(r.id);
        const done = r.status === "completed";
        return (
          <div
            key={r.id}
            role="row"
            aria-selected={openRunId === r.id}
            onClick={() => onOpen(r.id)}
            style={{ ...row, cursor: "pointer", background: openRunId === r.id ? "var(--bg-hover, rgba(255,255,255,0.04))" : undefined }}
          >
            <span role="cell" onClick={(e) => e.stopPropagation()}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && full}
                aria-label={t("detail.selectRun", { date })}
                onChange={() => onToggle(r.id)}
              />
            </span>
            <span role="cell">
              <button
                type="button"
                aria-label={t("detail.viewResults", { date })}
                aria-expanded={openRunId === r.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(r.id);
                }}
                className="tnum"
                style={{ background: "none", border: "none", padding: 0, color: "var(--text-secondary)", fontFamily: "var(--font-mono, monospace)", fontSize: 13, cursor: "pointer" }}
              >
                {date}
              </button>
            </span>
            <span role="cell" className="tnum" style={{ color: "var(--accent)", fontFamily: "var(--font-mono, monospace)", fontSize: 13 }}>
              v{r.config_version}
            </span>
            <span role="cell" className="tnum" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              v{r.dataset_version}
            </span>
            {done ? (
              <>
                <span role="cell"><MetricBar value={r.metrics.recall} color={METRIC_COLOR.recall} naLabel={na} label={t("metric.recall")} /></span>
                <span role="cell"><MetricBar value={r.metrics.precision} color={METRIC_COLOR.precision} naLabel={na} label={t("metric.precision")} /></span>
                <span role="cell"><MetricBar value={r.metrics.citation_accuracy} color={METRIC_COLOR.citation_accuracy} naLabel={na} label={t("metric.citation")} /></span>
              </>
            ) : (
              <span role="cell" style={{ gridColumn: "span 3" }}>
                <EvalStatusBadge status={r.status === "running" ? "running" : "error"} />
              </span>
            )}
            <span role="cell" className="tnum" style={{ fontWeight: 700, fontSize: 14 }}>
              {done ? `${r.passed_count}/${r.case_count}` : ""}
            </span>
            <span role="cell" className="tnum" style={{ fontSize: 13 }}>
              {done ? r.metrics.invalid_citations : ""}
            </span>
            <span role="cell" className="tnum" style={{ fontSize: 13 }}>
              {formatEvalCost(r.cost_usd, r.cost_partial, t("cost.unknown"))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default RunsTable;
