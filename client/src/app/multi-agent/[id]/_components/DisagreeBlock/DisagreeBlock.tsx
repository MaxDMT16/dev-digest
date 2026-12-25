/* DisagreeBlock — "Where agents disagree": location groups across the agents of a run, with a conflicts-only
   filter (AC-65..70, AC-87, AC-89, AC-90). Groups come from the server; membership never changes on Accept/Dismiss. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, Toggle } from "@devdigest/ui";
import type { LocationGroup, MultiAgentAgentResult } from "@devdigest/shared";
import { indexAgentsByRun, indexFindings } from "../../helpers";
import { GroupCard } from "./_components/GroupCard";

export function DisagreeBlock({ groups, agents }: { groups: LocationGroup[]; agents: MultiAgentAgentResult[] }) {
  const t = useTranslations("multiAgentResults");
  const [onlyConflicts, setOnlyConflicts] = React.useState(false);
  const findingsById = React.useMemo(() => indexFindings(agents), [agents]);
  const agentsByRun = React.useMemo(() => indexAgentsByRun(agents), [agents]);
  const visible = onlyConflicts ? groups.filter((g) => g.conflict) : groups;

  return (
    <section aria-labelledby="disagree-title" style={{ marginTop: 28 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <h2 id="disagree-title" style={{ display: "flex", alignItems: "center", gap: 8, margin: 0, fontSize: 12, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-muted)" }}>
          <Icon.Activity size={14} aria-hidden="true" />
          {t("disagree.title")}
        </h2>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--text-secondary)", cursor: "pointer" }}>
          {t("disagree.onlyConflicts")}
          <Toggle on={onlyConflicts} onChange={setOnlyConflicts} />
        </label>
      </div>
      {visible.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
          {onlyConflicts ? t("disagree.allAgree") : t("disagree.empty")}
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {visible.map((g) => (
            <GroupCard key={g.key} group={g} agentsByRun={agentsByRun} findingsById={findingsById} />
          ))}
        </div>
      )}
    </section>
  );
}
