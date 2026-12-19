/* RunResults — per-case results of one run (AC-65): status, expected vs got, error reasons. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import { EvalStatusBadge } from "@/components/eval-status";
import { useEvalRun } from "@/lib/hooks/evals";
import { formatEvalCost } from "@/lib/eval";

export function RunResults({ agentId, runId }: { agentId: string; runId: string }) {
  const t = useTranslations("eval");
  const { data: run, isLoading, isError, refetch } = useEvalRun(agentId, runId);

  if (isLoading) return <Skeleton height={80} />;
  if (isError || !run) return <ErrorState body={t("errors.load")} onRetry={() => refetch()} />;

  return (
    <section
      aria-label={t("detail.results", { version: run.config_version })}
      style={{ marginTop: 14, padding: 16, background: "var(--bg-elevated)", border: "1px solid var(--border)", borderRadius: 10 }}
    >
      <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>{t("detail.results", { version: run.config_version })}</h3>
      {run.failure_reason && (
        <p role="alert" style={{ fontSize: 13, color: "var(--crit)", marginBottom: 10 }}>
          {t("detail.runFailed", { reason: run.failure_reason })}
        </p>
      )}
      {run.results.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("detail.noResults")}</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8, maxHeight: 360, overflow: "auto" }}>
          {run.results.map((r) => (
            <li key={r.position} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13 }}>
              <EvalStatusBadge status={r.status} />
              <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: "anywhere" }}>{r.case_name}</span>
              {r.result && r.result.status !== "error" && (
                <span style={{ color: "var(--text-secondary)" }}>
                  {t("tab.expectedGot", { expected: r.result.expected_count, got: r.result.got_count ?? t("metric.na") })}
                </span>
              )}
              {r.result?.status === "error" && (
                <span style={{ color: "var(--warn)" }}>
                  {t("tab.errorReason", { reason: r.result.error_reason ?? t("errors.generic") })}
                </span>
              )}
              {r.result && (
                <span className="tnum" style={{ marginLeft: "auto", color: "var(--text-muted)" }}>
                  {formatEvalCost(r.result.cost_usd, false, t("cost.unknown"))}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default RunResults;
