import type { CiFailOn, CiResultArtifact, RunTrace } from '@devdigest/shared';
import { CI_PROVIDER, CI_SOURCE } from './constants.js';
import type { CiAgentRunValues } from './types.js';

/** Findings that tripped the agent's gate, from the artifact counts and its threshold. */
export function blockersFor(counts: CiResultArtifact['counts'], failOn: CiFailOn): number {
  switch (failOn) {
    case 'never':
      return 0;
    case 'critical':
      return counts.CRITICAL;
    case 'warning':
      return counts.CRITICAL + counts.WARNING;
    case 'any':
      return counts.CRITICAL + counts.WARNING + counts.SUGGESTION;
  }
}

/** AC-113: accepted = succeeded / gate_failed by `gate_triggered`. */
export function outcomeOf(artifact: CiResultArtifact): 'succeeded' | 'gate_failed' {
  return artifact.gate_triggered ? 'gate_failed' : 'succeeded';
}

export function toAgentRunValues(
  artifact: CiResultArtifact,
  ctx: { workspaceId: string; agentId: string; ranAt: Date },
): CiAgentRunValues {
  return {
    workspaceId: ctx.workspaceId,
    agentId: ctx.agentId,
    prId: null,
    ranAt: ctx.ranAt,
    provider: CI_PROVIDER,
    model: artifact.model,
    durationMs: artifact.duration_ms,
    tokensIn: artifact.tokens_in,
    tokensOut: artifact.tokens_out,
    costUsd: artifact.cost_usd, // null stays null
    status: 'done', // every artifact is a completed review (E1-E3)
    source: CI_SOURCE,
    findingsCount: artifact.findings_count,
    grounding: 'ci',
    score: null,
    blockers: blockersFor(artifact.counts, artifact.ci_fail_on),
  };
}

export function toRunTrace(
  artifact: CiResultArtifact,
  ctx: { agentName: string; installationId: string; jobUrl: string | null },
): RunTrace {
  return {
    config: {
      agent: ctx.agentName,
      version: String(artifact.manifest_version),
      provider: CI_PROVIDER,
      model: artifact.model,
      pr: artifact.pr_number,
      source: CI_SOURCE,
    },
    stats: {
      duration_ms: artifact.duration_ms,
      tokens_in: artifact.tokens_in ?? 0,
      tokens_out: artifact.tokens_out ?? 0,
      cost_usd: artifact.cost_usd,
      findings: artifact.findings_count,
      grounding: 'ci',
    },
    prompt_assembly: { system: '', user: '' },
    tool_calls: [],
    raw_output: '',
    memory_pulled: [],
    specs_read: [],
    project_context: null,
    ci: {
      installation_id: ctx.installationId,
      repo: artifact.repository,
      pr_number: artifact.pr_number,
      head_sha: artifact.head_sha,
      manifest_version: artifact.manifest_version,
      model: artifact.model,
      gate_triggered: artifact.gate_triggered,
      skills: artifact.skills,
      runner_version: artifact.runner_version,
      workflow_template_version: artifact.workflow_template_version,
      workflow_run_id: artifact.workflow_run_id,
      run_attempt: artifact.run_attempt,
      job_url: ctx.jobUrl,
    },
    log: [],
  };
}
