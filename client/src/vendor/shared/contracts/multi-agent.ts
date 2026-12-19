import { z } from 'zod';
import { Verdict } from './findings.js';
import { FindingRecord } from './review-api.js';

export const MULTI_AGENT_MIN_AGENTS = 2;
export const MULTI_AGENT_MAX_AGENTS = 5;

export const AgentRunStatus = z.enum(['running', 'done', 'failed', 'cancelled']);
export type AgentRunStatus = z.infer<typeof AgentRunStatus>;
export const MultiAgentRunStatus = z.enum(['running', 'finished']);
export type MultiAgentRunStatus = z.infer<typeof MultiAgentRunStatus>;

export const StartMultiAgentRunBody = z.object({
  agent_ids: z.array(z.string().trim().min(1).max(64)).max(50), // range 2..5 checked in the service (named message)
});
export type StartMultiAgentRunBody = z.infer<typeof StartMultiAgentRunBody>;
export const StartMultiAgentRunResponse = z.object({
  multi_agent_run_id: z.string(),
  runs: z.array(z.object({ run_id: z.string(), agent_id: z.string(), agent_name: z.string() })),
});
export type StartMultiAgentRunResponse = z.infer<typeof StartMultiAgentRunResponse>;
export const MultiAgentActiveDetails = z.object({ active_multi_agent_run_id: z.string() }); // 409 details
export type MultiAgentActiveDetails = z.infer<typeof MultiAgentActiveDetails>;

export const MultiAgentTotals = z.object({
  duration_ms: z.number().int().nullable(),   // finished: wall clock; running: elapsed
  duration_in_progress: z.boolean(),
  cost_usd: z.number().nullable(),            // null = unknown, never 0
  cost_partial: z.boolean(),
});
export type MultiAgentTotals = z.infer<typeof MultiAgentTotals>;
export const MultiAgentPr = z.object({
  id: z.string(), number: z.number().int(), title: z.string(), repo_id: z.string(),
  repo_full_name: z.string().nullable(), head_sha: z.string().nullable(),
});
export type MultiAgentPr = z.infer<typeof MultiAgentPr>;
export const MultiAgentAgentSummary = z.object({
  run_id: z.string(), agent_id: z.string().nullable(), agent_name: z.string().nullable(), status: AgentRunStatus,
});
export type MultiAgentAgentSummary = z.infer<typeof MultiAgentAgentSummary>;
export const MultiAgentRunSummary = z.object({
  id: z.string(), pr: MultiAgentPr, ran_at: z.string(), status: MultiAgentRunStatus,
  agents: z.array(MultiAgentAgentSummary), totals: MultiAgentTotals,
});
export type MultiAgentRunSummary = z.infer<typeof MultiAgentRunSummary>;
export const MultiAgentRunList = z.object({ items: z.array(MultiAgentRunSummary) });
export type MultiAgentRunList = z.infer<typeof MultiAgentRunList>;
export const LatestMultiAgentRun = z.object({ run: MultiAgentRunSummary.nullable() });
export type LatestMultiAgentRun = z.infer<typeof LatestMultiAgentRun>;

export const MultiAgentAgentResult = MultiAgentAgentSummary.extend({
  agent_description: z.string().nullable(),
  error: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  score: z.number().int().nullable(),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  findings_count: z.number().int().nullable(),
  review_id: z.string().nullable(),
  findings: z.array(FindingRecord),           // ALL findings incl. dismissed (AC-89), unchanged (AC-14)
});
export type MultiAgentAgentResult = z.infer<typeof MultiAgentAgentResult>;
export const GroupCellState = z.enum(['flagged', 'did_not_flag', 'failed', 'cancelled', 'running']);
export type GroupCellState = z.infer<typeof GroupCellState>;
export const LocationGroupCell = z.object({
  run_id: z.string(), agent_id: z.string().nullable(), state: GroupCellState, finding_ids: z.array(z.string()),
});
export type LocationGroupCell = z.infer<typeof LocationGroupCell>;
export const LocationGroup = z.object({
  key: z.string(), file: z.string(), start_line: z.number().int(), end_line: z.number().int(),
  title: z.string(), conflict: z.boolean(), cells: z.array(LocationGroupCell),
});
export type LocationGroup = z.infer<typeof LocationGroup>;
export const MultiAgentRunDetail = MultiAgentRunSummary.extend({
  agents: z.array(MultiAgentAgentResult),
  groups: z.array(LocationGroup),
});
export type MultiAgentRunDetail = z.infer<typeof MultiAgentRunDetail>;
export const AgentEstimate = z.object({
  agent_id: z.string(), agent_name: z.string(), agent_description: z.string(),
  last_run: z.object({
    run_id: z.string(), duration_ms: z.number().int().nullable(), cost_usd: z.number().nullable(), summary: z.string().nullable(),
  }).nullable(),
});
export type AgentEstimate = z.infer<typeof AgentEstimate>;
export const AgentEstimates = z.object({ agents: z.array(AgentEstimate) });
export type AgentEstimates = z.infer<typeof AgentEstimates>;
