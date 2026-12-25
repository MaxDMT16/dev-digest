/* multi-agent.ts — pure domain helpers for the Multi-Agent Review screens (SPEC-05).
   No React, no fetch. Cost and duration text come from format-usage / format-duration. */

import {
  MULTI_AGENT_MAX_AGENTS,
  MULTI_AGENT_MIN_AGENTS,
  type AgentRunStatus,
  type LatestMultiAgentRun,
} from "@devdigest/shared";
import type { IconName } from "@devdigest/ui";
import { ApiError } from "./api";

export const MULTI_AGENT_POLL_MS = 3000;

/** Fixed colour palette; the UI maps `colorIndex` to these. */
export const IDENTITY_COLORS = [
  "#ef4444", // red
  "#f59e0b", // amber
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#22c55e", // green
  "#14b8a6", // teal
  "#ec4899", // pink
  "#06b6d4", // cyan
] as const;

export const IDENTITY_ICONS: IconName[] = [
  "Shield",
  "Zap",
  "Lightbulb",
  "Cpu",
  "Brain",
  "Bug",
  "Eye",
  "Lock",
  "Gauge",
  "Activity",
  "Sparkles",
];

export interface AgentIdentity {
  /** Index into IDENTITY_COLORS; null for an unknown agent (neutral). */
  colorIndex: number | null;
  icon: IconName;
}

const NEUTRAL_IDENTITY: AgentIdentity = { colorIndex: null, icon: "Cpu" };

/** FNV-1a 32-bit over UTF-16 code units. */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Visual identity derived from the agent id only: same id, same result, nothing stored (AC-31). */
export function agentIdentity(agentId: string | null | undefined): AgentIdentity {
  if (!agentId) return NEUTRAL_IDENTITY;
  const h = fnv1a(agentId);
  return {
    colorIndex: h % IDENTITY_COLORS.length,
    // Different bits than the colour so the two vary independently.
    icon: IDENTITY_ICONS[(h >>> 8) % IDENTITY_ICONS.length] as IconName,
  };
}

/** CSS colour for an identity; neutral grey when unknown. */
export function identityColor(identity: AgentIdentity): string {
  return identity.colorIndex == null ? "#9ca3af" : (IDENTITY_COLORS[identity.colorIndex] as string);
}

export interface EstimateItem {
  durationMs: number | null;
  costUsd: number | null;
}

export interface SelectionEstimate {
  /** Largest known duration (parallel fan-out); null when none is known. */
  durationMs: number | null;
  /** At least one selected agent has no known duration. */
  durationPartial: boolean;
  /** Sum of known costs; null when none is known. */
  costUsd: number | null;
  costPartial: boolean;
}

/** AC-26 / AC-27: time = max of known durations, cost = sum of known costs. */
export function estimateSelection(items: EstimateItem[]): SelectionEstimate {
  const durations = items.map((i) => i.durationMs).filter((v): v is number => v != null);
  const costs = items.map((i) => i.costUsd).filter((v): v is number => v != null);
  return {
    durationMs: durations.length ? Math.max(...durations) : null,
    durationPartial: durations.length < items.length,
    costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
    costPartial: costs.length < items.length,
  };
}

export type SelectionProblem = null | "none" | "too_few" | "too_many";

/** Why the current selection size cannot start a multi-agent run (AC-61). */
export function selectionProblem(n: number): SelectionProblem {
  if (n <= 0) return "none";
  if (n < MULTI_AGENT_MIN_AGENTS) return "too_few";
  if (n > MULTI_AGENT_MAX_AGENTS) return "too_many";
  return null;
}

/** The active multi-agent run id carried by a 409 `multi_agent_run_active` error (AC-34). */
export function activeMultiRunId(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== "multi_agent_run_active") return null;
  const d = err.details;
  if (d && typeof d === "object" && "active_multi_agent_run_id" in d) {
    const id = (d as { active_multi_agent_run_id: unknown }).active_multi_agent_run_id;
    return typeof id === "string" && id ? id : null;
  }
  return null;
}

/** AC-84: agents of the PR's latest multi-agent run that are still enabled, in run order. */
export function defaultSelection(
  latest: LatestMultiAgentRun["run"] | null | undefined,
  enabledIds: readonly string[],
): string[] {
  if (!latest) return [];
  const enabled = new Set(enabledIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of latest.agents) {
    if (a.agent_id && enabled.has(a.agent_id) && !seen.has(a.agent_id)) {
      seen.add(a.agent_id);
      out.push(a.agent_id);
    }
  }
  return out;
}

export function isRunActive(status: AgentRunStatus | "finished" | string): boolean {
  return status === "running";
}
