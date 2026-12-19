/* Pure helpers of the multi-agent results page (no React, no fetch). */
import type { FindingRecord, MultiAgentAgentResult } from "@devdigest/shared";
import { DEFAULT_MODE, VIEW_MODES, type ViewMode } from "./constants";

/** Stored value to a mode; anything unknown falls back to the default (columns). */
export function parseMode(value: string | null | undefined): ViewMode {
  return VIEW_MODES.find((m) => m === value) ?? DEFAULT_MODE;
}

/** "12" for a single line, "61-74" for a range. */
export function lineRange(start: number, end: number): string {
  return start === end ? `${start}` : `${start}-${end}`;
}

/** Every finding of every agent by id, dismissed ones included (AC-89). */
export function indexFindings(agents: MultiAgentAgentResult[]): Map<string, FindingRecord> {
  const map = new Map<string, FindingRecord>();
  for (const agent of agents) for (const f of agent.findings) map.set(f.id, f);
  return map;
}

export function indexAgentsByRun(agents: MultiAgentAgentResult[]): Map<string, MultiAgentAgentResult> {
  return new Map(agents.map((a) => [a.run_id, a]));
}
