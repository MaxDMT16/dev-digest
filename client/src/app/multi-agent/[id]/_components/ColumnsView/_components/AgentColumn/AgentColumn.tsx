/* AgentColumn — one agent: coloured top border, identity, status, duration · cost, score ring,
   compact finding cards, and a footer with "View trace" and the finding count (AC-49..53). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { CircularScore, SEV, SeverityBadge, type Severity } from "@devdigest/ui";
import type { MultiAgentAgentResult } from "@devdigest/shared";
import { AgentIdentityIcon } from "@/components/agent-identity";
import { agentIdentity, identityColor } from "@/lib/multi-agent";
import { lineRange } from "../../../../helpers";
import { AgentMeta } from "../../../AgentMeta";
import { ViewTraceButton } from "../../../ViewTraceButton";

const muted: React.CSSProperties = { fontSize: 13, color: "var(--text-muted)" };

export function AgentColumn({ agent, onViewTrace }: { agent: MultiAgentAgentResult; onViewTrace: () => void }) {
  const t = useTranslations("multiAgentResults");
  const name = agent.agent_name ?? t("disagree.unknownAgent");
  const color = identityColor(agentIdentity(agent.agent_id));
  const done = agent.status === "done";

  return (
    <section
      aria-label={name}
      style={{
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        borderRadius: 10,
        border: "1px solid var(--border)",
        borderTop: `3px solid ${color}`,
        background: "var(--bg-elevated)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderBottom: "1px solid var(--border)" }}>
        <AgentIdentityIcon agentId={agent.agent_id} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{name}</span>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t(`status.${agent.status}`)}</span>
          </div>
          <AgentMeta agent={agent} />
        </div>
        {done && agent.score != null && <CircularScore score={agent.score} size={38} stroke={4} />}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12, flex: 1 }}>
        {agent.status === "running" && <p style={muted}>{t("column.running")}</p>}
        {agent.status === "cancelled" && <p style={muted}>{t("column.cancelled")}</p>}
        {agent.status === "failed" && (
          <p role="alert" style={{ ...muted, color: "var(--crit)" }}>
            {agent.error || t("column.failedFallback")}
          </p>
        )}
        {done && agent.findings.length === 0 && <p style={muted}>{t("column.noFindings")}</p>}
        {done &&
          agent.findings.map((f) => {
            const dismissed = !!f.dismissed_at;
            return (
              <article
                key={f.id}
                data-finding-id={f.id}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  background: "var(--bg-primary)",
                  borderLeft: `3px solid ${SEV[f.severity as Severity]?.c ?? "var(--text-muted)"}`,
                  opacity: dismissed ? 0.6 : 1,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <SeverityBadge severity={f.severity as Severity} />
                  {dismissed && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("column.dismissed")}</span>}
                </div>
                <div style={{ marginTop: 4, fontSize: 13, fontWeight: 600, color: "var(--text-primary)", textDecoration: dismissed ? "line-through" : "none" }}>
                  {f.title}
                </div>
                <div className="mono" style={{ marginTop: 2, fontSize: 12, color: "var(--text-muted)", overflowWrap: "anywhere" }}>
                  {f.file}:{lineRange(f.start_line, f.end_line)}
                </div>
              </article>
            );
          })}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderTop: "1px solid var(--border)" }}>
        <ViewTraceButton agentName={name} onClick={onViewTrace} />
        {done && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("column.findingsCount", { count: agent.findings.length })}</span>}
      </div>
    </section>
  );
}
