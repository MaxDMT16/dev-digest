/* /eval/:agentId — one agent's eval history (SPEC-03 AC-66..AC-70): regression banner, metric cards,
   trend chart, runs table with a 2-run Compare and per-run results. The period lives in the URL (?days=). */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Icon, LineChart, SectionLabel, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { EvalMetricCards } from "@/components/eval-metrics";
import { RunEvalButton } from "@/components/eval-run-button";
import { useAgents } from "@/lib/hooks/agents";
import { useEvalSummary, type EvalPeriodDays } from "@/lib/hooks/evals";
import { METRIC_COLOR } from "@/app/eval/helpers";
import { CompareRunsModal } from "../CompareRunsModal";
import { RunResults } from "./_components/RunResults";
import { RunsTable } from "./_components/RunsTable";
import { chartRuns, orderForCompare, toggleSelection } from "./helpers";

const PERIODS: ReadonlyArray<EvalPeriodDays> = [7, 30, 90];
const METRIC_LABEL = {
  recall: "metric.recall",
  precision: "metric.precision",
  citation_accuracy: "metric.citation",
} as const;

const control: React.CSSProperties = {
  fontSize: 13,
  padding: "7px 10px",
  borderRadius: 7,
  border: "1px solid var(--border-strong)",
  background: "var(--bg-elevated)",
  color: "var(--text-primary)",
};

export function AgentEvalView({ agentId, days }: { agentId: string; days: EvalPeriodDays }) {
  const t = useTranslations("eval");
  const router = useRouter();
  const { data: agents } = useAgents();
  const { data: summary, isLoading, isError, refetch } = useEvalSummary(agentId, days);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [openRunId, setOpenRunId] = React.useState<string | null>(null);
  const [comparing, setComparing] = React.useState(false);

  const name = summary?.agent.name ?? agents?.find((a) => a.id === agentId)?.name ?? "";
  const crumb = [
    { label: t("detail.breadcrumbLab") },
    { label: t("detail.breadcrumbDashboard"), href: "/eval" },
    { label: name || t("detail.agentSwitcher") },
  ];

  const runs = summary?.runs ?? [];
  const points = chartRuns(runs);
  const pair = orderForCompare(selected, runs);
  const latestVersion = summary?.latest?.config_version;

  const goTo = (id: string, d: EvalPeriodDays) => router.push(`/eval/${id}?days=${d}`);

  return (
    <AppShell crumb={crumb}>
      <div style={{ padding: "24px 32px 44px", maxWidth: 1100, margin: "0 auto" }}>
        <Link href="/eval" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, color: "var(--text-secondary)", textDecoration: "none" }}>
          <Icon.ChevronLeft size={14} aria-hidden="true" />
          {t("detail.back")}
        </Link>

        {isLoading && (
          <div role="status" aria-label={t("detail.loading")} style={{ marginTop: 14 }}>
            <Skeleton height={160} />
          </div>
        )}
        {isError && <ErrorState body={t("errors.load")} onRetry={() => refetch()} />}

        {summary && (
          <>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 14, margin: "14px 0 18px", flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 260 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <h1 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" }}>{summary.agent.name}</h1>
                  <span style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 12, padding: "1px 7px", borderRadius: 5, border: "1px solid var(--border)", color: "var(--text-muted)" }}>
                    {summary.agent.model}
                  </span>
                </div>
                <p style={{ fontSize: 14, color: "var(--text-secondary)", marginTop: 4 }}>
                  {t("detail.subtitle", { runs: runs.length, cases: summary.confirmed_cases })}
                </p>
              </div>
              <select
                aria-label={t("detail.agentSwitcher")}
                value={agentId}
                onChange={(e) => goTo(e.target.value, days)}
                style={control}
              >
                {(agents ?? [{ id: agentId, name }]).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={t("detail.periodLabel")}
                value={days}
                onChange={(e) => goTo(agentId, Number(e.target.value) as EvalPeriodDays)}
                style={control}
              >
                {PERIODS.map((d) => (
                  <option key={d} value={d}>
                    {t("detail.period", { days: d })}
                  </option>
                ))}
              </select>
              <RunEvalButton agentId={agentId} summary={summary} label={t("detail.runEval")} kind="primary" />
            </div>

            {summary.regressions.length > 0 && latestVersion != null && (
              <div
                role="status"
                style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", marginBottom: 16, borderRadius: 9, border: "1px solid var(--warn)", background: "rgba(245,158,11,0.08)", fontSize: 14 }}
              >
                <Icon.AlertTriangle size={16} style={{ color: "var(--warn)" }} aria-hidden="true" />
                <span>
                  {summary.regressions
                    .map((r) =>
                      t("detail.regression", { metric: t(METRIC_LABEL[r.metric]), points: Math.round(r.drop_pp), version: latestVersion }),
                    )
                    .join(" · ")}
                </span>
              </div>
            )}

            <EvalMetricCards latest={summary.latest} deltas={summary.deltas} />

            <div style={{ marginTop: 16, padding: 18, background: "var(--bg-elevated)", border: "1px solid var(--border)", borderRadius: 10 }}>
              <SectionLabel
                icon="TrendingUp"
                right={
                  <span style={{ display: "flex", gap: 14, fontSize: 12, color: "var(--text-secondary)" }}>
                    {(["recall", "precision", "citation_accuracy"] as const).map((k) => (
                      <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <span aria-hidden="true" style={{ width: 12, height: 2, background: METRIC_COLOR[k] }} />
                        {t(`detail.legend.${k === "citation_accuracy" ? "citation" : k}`)}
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
                    series={[
                      { name: t("detail.legend.recall"), color: METRIC_COLOR.recall, data: points.map((p) => p.metrics.recall ?? 0) },
                      { name: t("detail.legend.precision"), color: METRIC_COLOR.precision, data: points.map((p) => p.metrics.precision ?? 0) },
                      { name: t("detail.legend.citation"), color: METRIC_COLOR.citation_accuracy, data: points.map((p) => p.metrics.citation_accuracy ?? 0) },
                    ]}
                  />
                </div>
              ) : (
                <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("detail.chartNeedsTwo")}</p>
              )}
            </div>

            <div style={{ marginTop: 24 }}>
              <SectionLabel
                icon="History"
                right={
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                    <Button kind="primary" size="sm" icon="GitBranch" disabled={!pair} title={pair ? undefined : t("detail.compareHint")} onClick={() => setComparing(true)}>
                      {t("detail.compare")}
                    </Button>
                  </span>
                }
              >
                {t("detail.recentRuns")}
                {selected.length > 0 && (
                  <span style={{ marginLeft: 10, textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>
                    {t("detail.selected", { count: selected.length })}
                  </span>
                )}
              </SectionLabel>
              {runs.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("detail.noRunsInPeriod")}</p>
              ) : (
                <RunsTable
                  runs={runs}
                  selected={selected}
                  openRunId={openRunId}
                  onToggle={(id) => setSelected((cur) => toggleSelection(cur, id))}
                  onOpen={(id) => setOpenRunId((cur) => (cur === id ? null : id))}
                />
              )}
              {openRunId && <RunResults agentId={agentId} runId={openRunId} />}
            </div>
          </>
        )}
      </div>
      {comparing && pair && (
        <CompareRunsModal agentId={agentId} oldRunId={pair[0]} newRunId={pair[1]} onClose={() => setComparing(false)} />
      )}
    </AppShell>
  );
}

export default AgentEvalView;
