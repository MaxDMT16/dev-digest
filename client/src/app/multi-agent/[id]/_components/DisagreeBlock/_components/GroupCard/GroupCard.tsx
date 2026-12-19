/* GroupCard — one location (file:line + title) with one cell per participating agent (AC-65..67, AC-90). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { FindingRecord, LocationGroup, MultiAgentAgentResult } from "@devdigest/shared";
import { AgentIdentityIcon } from "@/components/agent-identity";
import { lineRange } from "../../../../helpers";
import { FindingDisclosure } from "../FindingDisclosure";

const NO_VERDICT_KEY = {
  did_not_flag: "disagree.didNotFlag",
  failed: "disagree.failed",
  cancelled: "disagree.cancelled",
  running: "disagree.running",
} as const;

export function GroupCard({
  group,
  agentsByRun,
  findingsById,
}: {
  group: LocationGroup;
  agentsByRun: Map<string, MultiAgentAgentResult>;
  findingsById: Map<string, FindingRecord>;
}) {
  const t = useTranslations("multiAgentResults");

  return (
    <section
      aria-label={`${group.file}:${lineRange(group.start_line, group.end_line)} ${group.title}`}
      style={{ borderRadius: 10, border: "1px solid var(--border)", background: "var(--bg-elevated)", overflow: "hidden" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 14px", borderBottom: "1px solid var(--border)" }}>
        <Icon.Code size={14} aria-hidden="true" />
        <span className="mono" style={{ fontSize: 13, color: "var(--text-secondary)", overflowWrap: "anywhere" }}>
          {group.file}:{lineRange(group.start_line, group.end_line)}
        </span>
        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{group.title}</span>
        {group.conflict && (
          <span style={{ fontSize: 12, fontWeight: 600, color: "var(--warn)", background: "var(--warn-bg)", borderRadius: 5, padding: "2px 8px" }}>
            {t("disagree.conflict")}
          </span>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        {group.cells.map((cell) => {
          const agent = agentsByRun.get(cell.run_id);
          const findings = cell.finding_ids.map((id) => findingsById.get(id)).filter((f): f is FindingRecord => !!f);
          return (
            <div key={cell.run_id} style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 14px", borderRight: "1px solid var(--border)", minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AgentIdentityIcon agentId={cell.agent_id} size={11} />
                <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                  {agent?.agent_name ?? t("disagree.unknownAgent")}
                </span>
              </div>
              {cell.state === "flagged" ? (
                findings.map((f) => <FindingDisclosure key={f.id} finding={f} />)
              ) : (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--text-muted)" }}>
                  <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--text-muted)" }} />
                  {t(NO_VERDICT_KEY[cell.state as keyof typeof NO_VERDICT_KEY])}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
