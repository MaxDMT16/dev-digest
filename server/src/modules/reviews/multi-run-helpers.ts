/**
 * Pure helpers of the multi-agent review feature: selection validation, run
 * status, totals and mapping of domain records to the contract DTOs.
 */
import type {
  MultiAgentAgentResult,
  MultiAgentAgentSummary,
  MultiAgentRunDetail,
  MultiAgentRunStatus,
  MultiAgentRunSummary,
  MultiAgentTotals,
} from '@devdigest/shared';
import { MULTI_AGENT_MAX_AGENTS, MULTI_AGENT_MIN_AGENTS } from '@devdigest/shared';
import { groupFindings } from './multi-run-grouping.js';
import type { AgentRef, MultiRunAgentRecord, MultiRunRecord } from './multi-run-types.js';

export type SelectionResult =
  | { ok: true; agents: AgentRef[] }
  | { ok: false; reason: 'agent_count'; min: number; max: number; received: number }
  | { ok: false; reason: 'invalid_agents'; unknown: string[]; duplicate: string[] };

/**
 * Checks the requested agent ids against this workspace's ENABLED agents.
 * Unknown covers missing, foreign-workspace and disabled ids. The count range is
 * checked first, then the ids. Returned agents keep the request order.
 */
export function validateSelection(ids: string[], enabled: AgentRef[]): SelectionResult {
  if (ids.length < MULTI_AGENT_MIN_AGENTS || ids.length > MULTI_AGENT_MAX_AGENTS) {
    return {
      ok: false,
      reason: 'agent_count',
      min: MULTI_AGENT_MIN_AGENTS,
      max: MULTI_AGENT_MAX_AGENTS,
      received: ids.length,
    };
  }
  const byId = new Map(enabled.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const unknown: string[] = [];
  const duplicate: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) {
      if (!duplicate.includes(id)) duplicate.push(id);
      continue;
    }
    seen.add(id);
    if (!byId.has(id) && !unknown.includes(id)) unknown.push(id);
  }
  if (unknown.length > 0 || duplicate.length > 0) {
    return { ok: false, reason: 'invalid_agents', unknown, duplicate };
  }
  return { ok: true, agents: ids.map((id) => byId.get(id)!) };
}

/** A multi-run is running while any of its agent runs is. */
export function multiRunStatus(agents: { status: string }[]): MultiAgentRunStatus {
  return agents.some((a) => a.status === 'running') ? 'running' : 'finished';
}

type TotalsAgent = Pick<MultiRunAgentRecord, 'ranAt' | 'durationMs' | 'costUsd' | 'status'>;

export function multiRunTotals(input: { ranAt: Date; now: Date; agents: TotalsAgent[] }): MultiAgentTotals {
  const { ranAt, now, agents } = input;
  const inProgress = multiRunStatus(agents) === 'running';

  let durationMs: number | null;
  if (inProgress) {
    durationMs = Math.max(0, now.getTime() - ranAt.getTime());
  } else {
    let end: number | null = null;
    for (const a of agents) {
      if (a.durationMs == null) continue;
      const t = a.ranAt.getTime() + a.durationMs;
      if (end === null || t > end) end = t;
    }
    durationMs = end === null ? null : Math.max(0, end - ranAt.getTime());
  }

  const known = agents.filter((a) => a.costUsd != null);
  const costUsd = known.length === 0 ? null : known.reduce((sum, a) => sum + (a.costUsd as number), 0);

  return {
    duration_ms: durationMs,
    duration_in_progress: inProgress,
    cost_usd: costUsd,
    cost_partial: known.length > 0 && known.length < agents.length,
  };
}

/** Name ASC (unnamed last), then run id; plain code-unit comparison keeps it deterministic. */
function compareAgents(a: MultiRunAgentRecord, b: MultiRunAgentRecord): number {
  if (a.agentName !== b.agentName) {
    if (a.agentName === null) return 1;
    if (b.agentName === null) return -1;
    return a.agentName < b.agentName ? -1 : 1;
  }
  return a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

export function sortAgents(agents: MultiRunAgentRecord[]): MultiRunAgentRecord[] {
  return [...agents].sort(compareAgents);
}

function agentSummary(a: MultiRunAgentRecord): MultiAgentAgentSummary {
  return { run_id: a.runId, agent_id: a.agentId, agent_name: a.agentName, status: a.status };
}

export function toSummary(record: MultiRunRecord, now: Date): MultiAgentRunSummary {
  const agents = sortAgents(record.agents);
  return {
    id: record.id,
    pr: {
      id: record.pull.id,
      number: record.pull.number,
      title: record.pull.title,
      repo_id: record.pull.repoId,
      repo_full_name: record.pull.repoFullName,
      head_sha: record.pull.headSha,
    },
    ran_at: record.ranAt.toISOString(),
    status: multiRunStatus(agents),
    agents: agents.map(agentSummary),
    totals: multiRunTotals({ ranAt: record.ranAt, now, agents }),
  };
}

export function toDetail(record: MultiRunRecord, now: Date): MultiAgentRunDetail {
  const agents = sortAgents(record.agents);
  const results: MultiAgentAgentResult[] = agents.map((a) => ({
    ...agentSummary(a),
    agent_description: a.agentDescription,
    error: a.error,
    duration_ms: a.durationMs,
    cost_usd: a.costUsd,
    score: a.score,
    verdict: a.verdict,
    summary: a.summary,
    findings_count: a.findingsCount,
    review_id: a.reviewId,
    findings: a.findings,
  }));
  const groups = groupFindings(
    agents.map((a) => ({ runId: a.runId, agentId: a.agentId, status: a.status })),
    agents.flatMap((a) =>
      a.findings.map((f) => ({
        id: f.id,
        runId: a.runId,
        file: f.file,
        start_line: f.start_line,
        end_line: f.end_line,
        title: f.title,
        category: f.category,
        severity: f.severity,
      })),
    ),
  );
  return { ...toSummary(record, now), agents: results, groups };
}
