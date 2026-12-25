"use client";

import type { MultiAgentAgentResult } from "@devdigest/shared";
import { RunCostBadge } from "@/components/run-cost-badge";
import { formatDuration } from "@/lib/format-duration";

/** "8.2s · $0.06" of one agent run; unknown values show "—", never 0 (AC-80). */
export function AgentMeta({ agent }: { agent: Pick<MultiAgentAgentResult, "duration_ms" | "cost_usd"> }) {
  return (
    <span className="mono tnum" style={{ fontSize: 12, color: "var(--text-muted)" }}>
      {formatDuration(agent.duration_ms)} · <RunCostBadge variant="compact" costUsd={agent.cost_usd} />
    </span>
  );
}
