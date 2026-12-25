/* ColumnsView — one column per agent in the run (AC-49). A failed column keeps the others intact (AC-51). */
"use client";

import type { MultiAgentAgentResult } from "@devdigest/shared";
import { AgentColumn } from "./_components/AgentColumn";

export function ColumnsView({
  agents,
  onViewTrace,
}: {
  agents: MultiAgentAgentResult[];
  onViewTrace: (runId: string) => void;
}) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${Math.max(agents.length, 1)}, minmax(240px, 1fr))`,
        gap: 14,
        alignItems: "stretch",
        overflowX: "auto",
      }}
    >
      {agents.map((agent) => (
        <AgentColumn key={agent.run_id} agent={agent} onViewTrace={() => onViewTrace(agent.run_id)} />
      ))}
    </div>
  );
}
