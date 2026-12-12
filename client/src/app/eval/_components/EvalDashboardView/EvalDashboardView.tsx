/* /eval — Eval Dashboard (SPEC-03 AC-60..AC-65): one card per agent with eval cases, plus the recent runs
   of all agents. There is deliberately no "Run all agents" action (non-goal). */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, Icon, SectionLabel, Skeleton, Sparkline } from "@devdigest/ui";
import type { EvalAgentCard, EvalDashboardRun } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { EvalStatusBadge } from "@/components/eval-status";
import { useEvalDashboard } from "@/lib/hooks/evals";
import { formatMetric } from "@/lib/eval";
import { METRIC_COLOR, formatRanAt, sparkValues } from "../../helpers";
import { MetricBar } from "../MetricBar";
import { s } from "./styles";

type MetricKey = "recall" | "precision" | "citation_accuracy";

const CARD_METRICS: ReadonlyArray<{ key: MetricKey; labelKey: string }> = [
  { key: "recall", labelKey: "dashboard.recallShort" },
  { key: "precision", labelKey: "dashboard.precisionShort" },
  { key: "citation_accuracy", labelKey: "dashboard.citationShort" },
];

function AgentCardRow({ card }: { card: EvalAgentCard }) {
  const t = useTranslations("eval");
  const na = t("metric.na");
  const latest = card.latest;
  return (
    <Link href={`/eval/${card.agent_id}`} aria-label={t("dashboard.openAgent", { name: card.name })} style={s.card}>
      <span style={s.cardIcon}>
        <Icon.Cpu size={18} />
      </span>
      <div style={s.cardMain}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={s.cardName}>{card.name}</span>
          <span style={s.modelChip}>{card.model}</span>
        </div>
        <div style={s.cardMeta} className="tnum">
          {latest
            ? t("dashboard.lastRun", {
                version: latest.config_version,
                date: formatRanAt(latest.started_at),
                passed: latest.passed_count,
                total: latest.case_count,
              })
            : t("dashboard.neverRun")}
        </div>
      </div>
      <div style={s.cardMetrics}>
        {CARD_METRICS.map((m) => {
          const values = sparkValues(card.trend.map((p) => p[m.key]));
          return (
            <div key={m.key} style={s.metricCol}>
              <div style={{ height: 24 }}>
                {values.length >= 2 && (
                  <span role="img" aria-label={t("dashboard.trendLabel", { metric: t(m.labelKey) })}>
                    <Sparkline data={values} color={METRIC_COLOR[m.key]} w={64} h={24} />
                  </span>
                )}
              </div>
              <span style={s.metricLabel}>{t(m.labelKey)}</span>
              <span className="tnum" style={{ ...s.metricValue, color: METRIC_COLOR[m.key] }}>
                {formatMetric(latest?.metrics[m.key], na)}
              </span>
            </div>
          );
        })}
      </div>
      <Icon.ChevronRight size={16} style={{ color: "var(--text-muted)" }} />
    </Link>
  );
}

function RecentRunRow({ run }: { run: EvalDashboardRun }) {
  const t = useTranslations("eval");
  const na = t("metric.na");
  const done = run.status === "completed";
  return (
    <div role="row" style={s.runRow}>
      <Link role="cell" href={`/eval/${run.agent_id}`} style={s.runAgent}>
        {run.agent_name}
      </Link>
      <span role="cell" className="tnum" style={s.mono}>
        {formatRanAt(run.started_at)}
      </span>
      <span role="cell" className="tnum" style={s.version}>
        v{run.config_version}
      </span>
      <div role="cell" style={s.runBars}>
        {done ? (
          <>
            <MetricBar value={run.metrics.recall} color={METRIC_COLOR.recall} naLabel={na} label={t("metric.recall")} />
            <MetricBar value={run.metrics.precision} color={METRIC_COLOR.precision} naLabel={na} label={t("metric.precision")} />
            <MetricBar value={run.metrics.citation_accuracy} color={METRIC_COLOR.citation_accuracy} naLabel={na} label={t("metric.citation")} />
          </>
        ) : (
          <EvalStatusBadge status={run.status === "running" ? "running" : "error"} />
        )}
      </div>
      <span role="cell" className="tnum" style={s.pass}>
        {done ? `${run.passed_count}/${run.case_count}` : ""}
      </span>
    </div>
  );
}

export function EvalDashboardView() {
  const t = useTranslations("eval");
  const { data, isLoading, isError, refetch } = useEvalDashboard();
  const cards = (data?.agents ?? []).filter((a) => a.cases_total >= 1);
  const runs = data?.recent_runs ?? [];

  return (
    <AppShell crumb={[{ label: t("dashboard.breadcrumbLab") }, { label: t("dashboard.title") }]}>
      <div style={s.page}>
        <h1 style={s.h1}>{t("dashboard.title")}</h1>
        <p style={s.subtitle}>{t("dashboard.subtitle")}</p>

        {isLoading && (
          <div role="status" aria-label={t("dashboard.loading")} style={{ display: "grid", gap: 12 }}>
            <Skeleton height={84} />
            <Skeleton height={84} />
          </div>
        )}
        {isError && <ErrorState body={t("errors.load")} onRetry={() => refetch()} />}
        {data && cards.length === 0 && (
          <EmptyState icon="FlaskConical" title={t("dashboard.emptyTitle")} body={t("dashboard.emptyBody")} />
        )}
        {cards.length > 0 && (
          <>
            <SectionLabel icon="Cpu">{t("dashboard.agentsHeading")}</SectionLabel>
            <div style={{ display: "grid", gap: 12, marginBottom: 28 }}>
              {cards.map((c) => (
                <AgentCardRow key={c.agent_id} card={c} />
              ))}
            </div>
            <SectionLabel icon="History">{t("dashboard.recentRunsAll")}</SectionLabel>
            {runs.length === 0 ? (
              <p style={s.subtitle}>{t("dashboard.noRuns")}</p>
            ) : (
              <div role="table" aria-label={t("dashboard.recentRunsAll")} style={s.table}>
                {runs.map((r) => (
                  <RecentRunRow key={r.id} run={r} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default EvalDashboardView;
