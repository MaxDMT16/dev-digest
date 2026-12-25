/* Recent multi-agent runs (AC-21, 63, 64): each row links to the results page. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@devdigest/ui";
import type { MultiAgentRunSummary } from "@devdigest/shared";
import { useRecentMultiAgentRuns } from "@/lib/hooks/multi-agent";
import { formatDuration } from "@/lib/format-duration";
import { formatUsd } from "@/lib/format-usage";
import { s } from "./styles";

function RunRow({ run }: { run: MultiAgentRunSummary }) {
  const t = useTranslations("multiAgent");
  const mark = t("estimate.partialMark");
  const duration = formatDuration(run.totals.duration_ms);
  const cost = formatUsd(run.totals.cost_usd);
  const names = run.agents.map((a) => a.agent_name ?? t("recent.agentUnknown")).join(", ");
  return (
    <li>
      <Link href={`/multi-agent/${run.id}`} style={s.row}>
        <div style={s.main}>
          <div style={s.pr}>{t("recent.row", { number: run.pr.number, title: run.pr.title })}</div>
          <div style={s.agents}>
            {t("recent.agentsCount", { count: run.agents.length })}: {names}
          </div>
        </div>
        <span style={s.status}>{t(`status.${run.status}`)}</span>
        <span className="tnum mono" style={s.cell}>
          {run.totals.duration_in_progress && duration !== "—" ? t("recent.timeInProgress", { duration }) : duration}
          {" · "}
          {run.totals.cost_partial && cost !== "—" ? `${mark}${cost}` : cost}
        </span>
      </Link>
    </li>
  );
}

export function RecentRuns() {
  const t = useTranslations("multiAgent");
  const { data, isLoading, isError, refetch } = useRecentMultiAgentRuns();
  const items = data?.items ?? [];
  return (
    <section style={s.section} aria-labelledby="recent-runs-title">
      <h2 id="recent-runs-title" style={s.title}>
        {t("recent.title")}
      </h2>
      {isLoading && (
        <div role="status" aria-label={t("recent.loading")} style={{ display: "grid", gap: 8 }}>
          <Skeleton height={56} />
          <Skeleton height={56} />
        </div>
      )}
      {isError && (
        <p role="alert" style={s.muted}>
          {t("recent.error")}
          <button type="button" style={s.link} onClick={() => refetch()}>
            {t("recent.retry")}
          </button>
        </p>
      )}
      {data && items.length === 0 && <EmptyState icon="Users" title={t("recent.empty")} body={t("recent.emptyBody")} />}
      {items.length > 0 && <ul style={s.list}>{items.map((r) => <RunRow key={r.id} run={r} />)}</ul>}
    </section>
  );
}

export default RecentRuns;
