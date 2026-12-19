/* TabsView — a local tablist with one tab per agent; the selected agent shows a summary card and expandable
   finding cards. Learn is disabled until Memory exists; there is no Reply (AC-54..56). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, CircularScore } from "@devdigest/ui";
import type { MultiAgentAgentResult } from "@devdigest/shared";
import { AgentIdentityIcon } from "@/components/agent-identity";
import { FindingCard } from "@/components/finding-card";
import { useFindingAction } from "@/lib/hooks/reviews";
import { agentIdentity, identityColor } from "@/lib/multi-agent";
import { AgentMeta } from "../AgentMeta";
import { ViewTraceButton } from "../ViewTraceButton";

function scoreColor(score: number): string {
  return score >= 75 ? "var(--ok)" : score >= 50 ? "var(--warn)" : "var(--crit)";
}

const muted: React.CSSProperties = { fontSize: 13, color: "var(--text-muted)", margin: 0 };

export function TabsView({
  agents,
  prId,
  repoFullName,
  headSha,
  onViewTrace,
}: {
  agents: MultiAgentAgentResult[];
  prId: string;
  repoFullName: string | null;
  headSha: string | null;
  onViewTrace: (runId: string) => void;
}) {
  const t = useTranslations("multiAgentResults");
  const action = useFindingAction();
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.max(0, agents.findIndex((a) => a.run_id === selectedRunId));
  const agent = agents[index];
  if (!agent) return null;

  const name = agent.agent_name ?? t("disagree.unknownAgent");
  const color = identityColor(agentIdentity(agent.agent_id));
  const done = agent.status === "done";

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (i + step + agents.length) % agents.length;
    setSelectedRunId((agents[next] as MultiAgentAgentResult).run_id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label={t("tabs.label")} style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--border)", overflowX: "auto" }}>
        {agents.map((a, i) => {
          const selected = i === index;
          const tabColor = identityColor(agentIdentity(a.agent_id));
          return (
            <button
              key={a.run_id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`ma-tab-${a.run_id}`}
              aria-selected={selected}
              aria-controls={`ma-panel-${a.run_id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setSelectedRunId(a.run_id)}
              onKeyDown={(e) => onKeyDown(e, i)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 14px",
                background: "none",
                border: "none",
                borderBottom: `2px solid ${selected ? tabColor : "transparent"}`,
                cursor: "pointer",
                fontSize: 14,
                fontWeight: selected ? 600 : 500,
                color: selected ? "var(--text-primary)" : "var(--text-muted)",
                whiteSpace: "nowrap",
              }}
            >
              <AgentIdentityIcon agentId={a.agent_id} size={13} />
              <span>{a.agent_name ?? t("disagree.unknownAgent")}</span>
              {a.status === "done" && a.score != null ? (
                <span className="mono tnum" style={{ fontSize: 13, color: scoreColor(a.score) }}>{a.score}</span>
              ) : (
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t(`status.${a.status}`)}</span>
              )}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`ma-panel-${agent.run_id}`} aria-labelledby={`ma-tab-${agent.run_id}`} style={{ display: "flex", flexDirection: "column", gap: 12, padding: "20px 0", maxWidth: 880 }}>
        <section
          aria-label={name}
          style={{ display: "flex", alignItems: "flex-start", gap: 16, padding: 16, borderRadius: 10, border: "1px solid var(--border)", borderLeft: `3px solid ${color}`, background: "var(--bg-elevated)" }}
        >
          {done && agent.score != null && <CircularScore score={agent.score} size={52} stroke={5} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 600, color }}>{name}</span>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t(`status.${agent.status}`)}</span>
            </div>
            <p style={{ ...muted, color: "var(--text-secondary)", marginTop: 4, overflowWrap: "anywhere" }}>
              {agent.status === "failed"
                ? agent.error || t("column.failedFallback")
                : agent.status === "running"
                  ? t("column.running")
                  : agent.status === "cancelled"
                    ? t("column.cancelled")
                    : agent.summary || t("tabs.noSummary")}
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
            <ViewTraceButton agentName={name} onClick={() => onViewTrace(agent.run_id)} />
            <AgentMeta agent={agent} />
          </div>
        </section>

        {done && agent.findings.length === 0 && <p style={muted}>{t("column.noFindings")}</p>}
        {done &&
          agent.findings.map((f, i) => {
            const hintId = `learn-hint-${f.id}`;
            return (
              <FindingCard
                key={f.id}
                f={f}
                defaultExpanded={i === 0}
                repoFullName={repoFullName}
                headSha={headSha}
                pending={action.isPending}
                onAction={(kind) => action.mutate({ findingId: f.id, action: kind, prId })}
                extraActions={
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <Button kind="ghost" size="sm" icon="Brain" disabled aria-describedby={hintId}>
                      {t("tabs.learn")}
                    </Button>
                    <span id={hintId} style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      {t("tabs.learnHint")}
                    </span>
                  </span>
                }
              />
            );
          })}
      </div>
    </div>
  );
}
