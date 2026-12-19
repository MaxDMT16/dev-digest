"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@devdigest/ui";
import type { Agent, AgentEstimate } from "@devdigest/shared";
import { formatDuration } from "@/lib/format-duration";
import { formatUsd } from "@/lib/format-usage";
import { AgentRow } from "../AgentRow";
import { s } from "../../styles";

interface Props {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  hasPr: boolean;
  enabled: Agent[];
  estimateById: Map<string, AgentEstimate>;
  selected: Set<string>;
  onToggle: (id: string) => void;
}

/** Body of step 2: loading, error, no agents, "pick a PR first", or the agent rows. */
export function AgentsStep({ loading, failed, onRetry, hasPr, enabled, estimateById, selected, onToggle }: Props) {
  const t = useTranslations("multiAgent");
  if (loading) {
    return (
      <div role="status" aria-label={t("configure.loadingAgents")} style={s.rows}>
        <Skeleton height={64} />
        <Skeleton height={64} />
      </div>
    );
  }
  if (failed) {
    return (
      <div role="alert" style={s.error}>
        {t("configure.agentsError")}
        <button type="button" style={{ ...s.link, marginLeft: 10 }} onClick={onRetry}>
          {t("configure.retry")}
        </button>
      </div>
    );
  }
  if (enabled.length === 0) {
    return (
      <>
        <EmptyState icon="Users" title={t("configure.noAgentsTitle")} body={t("configure.noAgentsBody")} />
        <Link href="/agents" style={s.link}>
          {t("configure.noAgentsLink")}
        </Link>
      </>
    );
  }
  if (!hasPr) {
    return (
      <div style={s.placeholder}>
        <div style={s.placeholderTitle}>{t("configure.agentsEmptyTitle")}</div>
        <div style={s.placeholderBody}>{t("configure.agentsEmptyBody")}</div>
      </div>
    );
  }
  return (
    <div style={s.rows}>
      {enabled.map((a) => {
        const last = estimateById.get(a.id)?.last_run ?? null;
        const known = last != null && (last.duration_ms != null || last.cost_usd != null);
        return (
          <AgentRow
            key={a.id}
            agentId={a.id}
            name={a.name}
            summary={last?.summary || a.description}
            meta={
              known
                ? t("configure.agentMeta", { duration: formatDuration(last.duration_ms), cost: formatUsd(last.cost_usd) })
                : "—"
            }
            checked={selected.has(a.id)}
            onToggle={() => onToggle(a.id)}
          />
        );
      })}
    </div>
  );
}
