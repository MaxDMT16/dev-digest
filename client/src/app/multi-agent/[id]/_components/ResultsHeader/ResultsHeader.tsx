/* ResultsHeader — title, mode switch, and the "N agents · parallel fan-out · time · cost" line (AC-44). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { MultiAgentRunDetail } from "@devdigest/shared";
import { AgentIdentityIcon } from "@/components/agent-identity";
import { RunCostBadge } from "@/components/run-cost-badge";
import { formatDuration } from "@/lib/format-duration";
import type { ViewMode } from "../../constants";
import { ModeSwitch } from "../ModeSwitch";

export function ResultsHeader({
  run,
  mode,
  onModeChange,
}: {
  run: MultiAgentRunDetail;
  mode: ViewMode;
  onModeChange: (mode: ViewMode) => void;
}) {
  const t = useTranslations("multiAgentResults");
  const { totals } = run;
  const duration = formatDuration(totals.duration_ms);
  const time = totals.duration_in_progress
    ? t("header.elapsedTime", { duration })
    : t("header.totalTime", { duration });
  const summary = [t("header.agents", { count: run.agents.length }), t("header.fanOut"), time].join(" · ");

  return (
    <header style={{ padding: "20px 32px 14px", borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "var(--text-primary)" }}>{t("page.title")}</h1>
          <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{t("page.subtitle")}</span>
        </div>
        <ModeSwitch mode={mode} onChange={onModeChange} />
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginTop: 14 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0 }}>
          <span className="mono" style={{ fontSize: 13, color: "var(--text-muted)" }}>
            {t("header.prNumber", { number: run.pr.number })}
          </span>
          <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{run.pr.title}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)" }}>
          <AgentIdentityIcon agentId={null} size={14} />
          <span>
            {summary} · <RunCostBadge variant="compact" costUsd={totals.cost_usd} partial={totals.cost_partial} />
          </span>
        </div>
      </div>
    </header>
  );
}
