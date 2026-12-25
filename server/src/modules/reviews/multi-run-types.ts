/**
 * Domain types and ports of the multi-agent review feature. No Drizzle and no
 * row types: `MultiRunRepository` maps rows to these before returning.
 */
import type { AgentRunStatus, FindingRecord, Verdict } from '@devdigest/shared';
import type { Logger } from './run-executor.js';

/**
 * The slice of an agent the review executor reads. A plain interface (no row
 * type): the agents repository row satisfies it structurally.
 */
export interface ReviewAgent {
  id: string;
  name: string;
  provider: 'openai' | 'anthropic' | 'openrouter';
  model: string;
  systemPrompt: string;
  strategy: 'single-pass' | 'map-reduce' | 'auto';
  ciFailOn: 'never' | 'critical' | 'warning' | 'any';
  repoIntel: boolean;
  version: number;
}

export interface AgentRef {
  id: string;
  name: string;
  description: string;
  provider: string;
  model: string;
}

export interface MultiRunPull {
  id: string;
  number: number;
  title: string;
  repoId: string;
  repoFullName: string | null;
  headSha: string | null;
}

export interface MultiRunAgentRecord {
  runId: string;
  agentId: string | null;
  agentName: string | null;
  agentDescription: string | null;
  status: AgentRunStatus;
  error: string | null;
  ranAt: Date;
  durationMs: number | null;
  /** null = unknown, never 0. */
  costUsd: number | null;
  score: number | null;
  verdict: Verdict | null;
  summary: string | null;
  findingsCount: number | null;
  reviewId: string | null;
  /** Empty for list reads (`listRecent`, `latestForPull`). */
  findings: FindingRecord[];
}

export interface MultiRunRecord {
  id: string;
  ranAt: Date;
  pull: MultiRunPull;
  agents: MultiRunAgentRecord[];
}

export type CreateMultiRunResult =
  | { kind: 'created'; id: string; runs: { runId: string; agentId: string; agentName: string }[] }
  | { kind: 'active'; activeId: string };

export interface AgentEstimateRow {
  runId: string;
  durationMs: number | null;
  costUsd: number | null;
  summary: string | null;
}

export interface MultiRunStore {
  pullInWorkspace(ws: string, prId: string): Promise<MultiRunPull | null>;
  listEnabledAgents(ws: string): Promise<AgentRef[]>;
  createMultiRun(ws: string, prId: string, agents: AgentRef[]): Promise<CreateMultiRunResult>;
  getMultiRun(ws: string, id: string): Promise<MultiRunRecord | null>;
  /** Newest first; agents carry no findings. */
  listRecent(ws: string, limit: number): Promise<MultiRunRecord[]>;
  /** Agents carry no findings. */
  latestForPull(ws: string, prId: string): Promise<MultiRunRecord | null>;
  /** Latest `done` run per agent with `source = 'local'` only (CI runs never count). */
  estimates(ws: string, prId: string, agentIds: string[]): Promise<Map<string, AgentEstimateRow>>;
}

export interface RunLauncher {
  launch(ws: string, prId: string, runs: { runId: string; agentId: string }[], logger?: Logger): void;
}
