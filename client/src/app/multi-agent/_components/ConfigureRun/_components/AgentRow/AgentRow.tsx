"use client";

import React from "react";
import { Checkbox } from "@devdigest/ui";
import { AgentIdentityIcon } from "@/components/agent-identity";
import { agentIdentity, identityColor } from "@/lib/multi-agent";
import { s, srOnly } from "../../styles";

interface Props {
  agentId: string;
  name: string;
  summary: string;
  meta: string;
  checked: boolean;
  onToggle: () => void;
}

/** One selectable agent. The icon is decorative: the name is always real text (AC-79). */
export function AgentRow({ agentId, name, summary, meta, checked, onToggle }: Props) {
  const color = identityColor(agentIdentity(agentId));
  const onRowClick = (e: React.MouseEvent) => {
    // The checkbox button handles its own click; a row click anywhere else toggles too.
    if ((e.target as HTMLElement).closest("[role=checkbox]")) return;
    onToggle();
  };
  return (
    <div style={s.row(color, checked)} onClick={onRowClick}>
      <Checkbox checked={checked} onChange={onToggle} label={<span style={srOnly}>{name}</span>} />
      <AgentIdentityIcon agentId={agentId} />
      <div style={s.rowMain}>
        <div style={s.rowName}>{name}</div>
        <div style={s.rowSummary}>{summary}</div>
      </div>
      <span className="tnum mono" style={s.rowMeta}>
        {meta}
      </span>
    </div>
  );
}
