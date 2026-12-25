import { scanSecrets } from '@devdigest/reviewer-core';
import {
  CI_MAX_ARTIFACT_BYTES,
  CiResultArtifact,
  ciWorkflowPath,
  type CiRejectReason,
  type WorkflowRunInfo,
} from '@devdigest/shared';

export interface ValidateInput {
  rawJson: string;
  sizeBytes: number;
  /** The workflow run attempt the artifact belongs to. */
  run: Pick<WorkflowRunInfo, 'id' | 'runAttempt' | 'headSha' | 'path' | 'prNumbers'>;
  installation: { agentSlug: string; githubRepoId: number | null };
}

export type ValidateResult =
  | { ok: true; artifact: CiResultArtifact }
  | { ok: false; reason: CiRejectReason };

/**
 * Validates an untrusted artifact. Order matters: cheap and safest checks first
 * (size, credentials) so nothing is parsed or stored from a leaking artifact.
 * The result never carries a matched value, only the reason.
 */
export function validateArtifact(input: ValidateInput): ValidateResult {
  const { rawJson, sizeBytes, run, installation } = input;
  if (sizeBytes > CI_MAX_ARTIFACT_BYTES) return { ok: false, reason: 'too_large' };

  if (scanSecrets(rawJson, { mode: 'full' }).length > 0) return { ok: false, reason: 'credential' };

  let json: unknown;
  try {
    json = JSON.parse(rawJson);
  } catch {
    return { ok: false, reason: 'schema' };
  }
  const parsed = CiResultArtifact.safeParse(json);
  if (!parsed.success) return { ok: false, reason: 'schema' };
  const artifact = parsed.data;

  const path = ciWorkflowPath(installation.agentSlug);
  if (run.path !== path || !artifact.workflow_ref.includes(path)) {
    return { ok: false, reason: 'workflow_mismatch' };
  }
  if (installation.githubRepoId === null || artifact.repository_id !== installation.githubRepoId) {
    return { ok: false, reason: 'repository_mismatch' };
  }
  if (artifact.head_sha !== run.headSha) return { ok: false, reason: 'commit_mismatch' };
  if (artifact.agent_slug !== installation.agentSlug) return { ok: false, reason: 'agent_mismatch' };
  // The artifact must describe the run attempt it was downloaded from.
  if (artifact.workflow_run_id !== run.id || artifact.run_attempt !== run.runAttempt) {
    return { ok: false, reason: 'workflow_mismatch' };
  }
  // The artifact's self-declared PR must be one the run was actually triggered for, otherwise a
  // same-repo contributor could attribute a forged result to any PR.
  if (run.prNumbers.length > 0 && !run.prNumbers.includes(artifact.pr_number)) {
    return { ok: false, reason: 'workflow_mismatch' };
  }
  return { ok: true, artifact };
}
