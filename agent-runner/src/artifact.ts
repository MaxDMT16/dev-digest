import type { AgentManifest, Finding, GitHubReviewPayload } from '@devdigest/shared';
import { CiResultArtifact } from '@devdigest/shared';
import { countBySeverity, scanJsonSecrets } from '@devdigest/reviewer-core';
import type { PrContext } from './context.js';
import { RunnerError } from './errors.js';

/** Contract caps (`CiArtifactFinding`, `CiResultArtifact.findings`). */
const MAX_TITLE = 300;
const MAX_FILE = 500;
const MAX_FINDINGS = 500;

export interface BuildResultArtifactInput {
  manifest: AgentManifest;
  ctx: PrContext;
  runnerVersion: string;
  findings: Finding[];
  /** Deterministic review event (never the model's self-reported verdict). */
  event: GitHubReviewPayload['event'];
  gateTriggered: boolean;
  costUsd: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  durationMs: number;
}

const VERDICT_BY_EVENT = {
  APPROVE: 'approve',
  COMMENT: 'comment',
  REQUEST_CHANGES: 'request_changes',
} as const;

/**
 * Build + validate the `devdigest-result.json` artifact (AC-98, AC-108).
 * Validated with the SAME `CiResultArtifact` contract the studio ingest uses, so
 * an invalid artifact is never written. Failure messages name field paths only.
 */
export function buildResultArtifact(input: BuildResultArtifactInput): CiResultArtifact {
  const { manifest, ctx } = input;
  const candidate = {
    schema_version: 1,
    agent_slug: manifest.slug,
    manifest_version: manifest.manifest_version,
    workflow_template_version: ctx.workflowTemplateVersion,
    runner_version: input.runnerVersion,
    model: manifest.model,
    skills: manifest.skills,
    ci_fail_on: manifest.ci_fail_on,
    gate_triggered: input.gateTriggered,
    repository_id: ctx.repositoryId,
    repository: `${ctx.owner}/${ctx.repo}`,
    pr_number: ctx.prNumber,
    head_sha: ctx.headSha,
    workflow_ref: ctx.workflowRef,
    workflow_run_id: ctx.workflowRunId,
    run_attempt: ctx.runAttempt,
    verdict: VERDICT_BY_EVENT[input.event],
    counts: countBySeverity(input.findings),
    findings_count: input.findings.length,
    findings: input.findings.slice(0, MAX_FINDINGS).map((f) => ({
      file: f.file.slice(0, MAX_FILE),
      start_line: Math.max(1, f.start_line),
      end_line: Math.max(1, f.end_line),
      severity: f.severity,
      title: f.title.slice(0, MAX_TITLE),
      category: f.category,
    })),
    cost_usd: input.costUsd,
    tokens_in: input.tokensIn,
    tokens_out: input.tokensOut,
    duration_ms: Math.max(0, Math.round(input.durationMs)),
  };
  const result = CiResultArtifact.safeParse(candidate);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join('.') || '(root)').join(', ');
    throw new RunnerError(`Result artifact failed CiResultArtifact validation (fields: ${fields})`);
  }
  return result.data;
}

/**
 * Credential gate for the artifact (AC-109): a hit means the file must not be
 * written. The error names JSON field paths and kinds only, never the value.
 */
export function assertArtifactHasNoCredentials(artifact: CiResultArtifact): void {
  const hits = scanJsonSecrets(artifact);
  if (hits.length > 0) {
    const where = hits.map((h) => `${h.path} (${h.kind})`).join(', ');
    throw new CredentialError(`Credential-shaped value in the result artifact at: ${where}`);
  }
}

/** Distinguishes credential hits (which also delete any existing artifact file). */
export class CredentialError extends RunnerError {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialError';
  }
}
