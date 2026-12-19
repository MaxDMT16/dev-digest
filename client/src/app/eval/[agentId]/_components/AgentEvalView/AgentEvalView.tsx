/* /eval/:agentId — one agent's eval history (SPEC-03 AC-66..AC-70): regression banner, metric cards,
   trend chart, runs table with a 2-run Compare and per-run results. The period lives in the URL (?days=). */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { EvalMetricCards } from "@/components/eval-metrics";
import { RunEvalButton } from "@/components/eval-run-button";
import { useAgents } from "@/lib/hooks/agents";
import { useEvalSummary, type EvalPeriodDays } from "@/lib/hooks/evals";
import { CompareRunsModal } from "../CompareRunsModal";
import { RegressionBanner } from "./_components/RegressionBanner";
import { RunsSection } from "./_components/RunsSection";
import { TrendChartCard } from "./_components/TrendChartCard";
import { chartRuns, orderForCompare } from "./helpers";

const PERIODS: ReadonlyArray<EvalPeriodDays> = [7, 30, 90];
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
              <RegressionBanner regressions={summary.regressions} version={latestVersion} />
            )}

            <EvalMetricCards latest={summary.latest} deltas={summary.deltas} />

            <TrendChartCard points={points} />

            <RunsSection
              agentId={agentId}
              runs={runs}
              selected={selected}
              onSelectedChange={setSelected}
              canCompare={!!pair}
              onCompare={() => setComparing(true)}
            />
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
