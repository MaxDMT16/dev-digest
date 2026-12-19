import { assignSkillSlugs, exportedConfigOf, isOutdated } from '../modules/ci-export/generate.js';
import type { ExportAgent, ExportSkill, InstalledConfig } from '../modules/ci-export/types.js';
import type { CiArtifactFinding, CiRejectReason, RunTrace } from '@devdigest/shared';

/**
 * Hand-written CI demo data for `acme/payments-api` PR #482 (SPEC-04). Plain data
 * module (like seed-brief.ts); the select-before-insert logic lives in seed.ts.
 * Idempotency key of the runs is the unique `(repo_id, github_run_id, run_attempt)`.
 * No real-looking secret literal on purpose.
 */
export const SEED_CI_INSTALLATION = {
  githubRepoId: 1001,
  agentSlug: 'security-reviewer',
  runnerVersion: '1.0.0+3f9c2a71b0de',
  workflowTemplateVersion: 1,
  manifestVersion: 1,
  activatedAt: new Date('2026-12-10T09:00:00Z'),
  triggers: ['opened', 'synchronize'] as const,
} as const;

/**
 * The `installed_config` snapshot of the seeded installation, built with the same helper the export
 * uses (`exportedConfigOf`), so the demo installation is not "outdated" from the start (AC-71).
 */
export function buildSeedInstalledConfig(agent: ExportAgent, enabledSkills: ExportSkill[]): InstalledConfig {
  return exportedConfigOf(agent, assignSkillSlugs(enabledSkills));
}

/**
 * True when the stored snapshot (jsonb, shape unknown on old dev DBs) differs from the wanted one,
 * so the seed refreshes it. Uses the export's own comparison (jsonb does not keep key order).
 */
export function ciSnapshotStale(stored: unknown, wanted: InstalledConfig): boolean {
  const s = (stored ?? {}) as Partial<InstalledConfig>;
  const snapshot: InstalledConfig = {
    provider: s.provider ?? wanted.provider,
    model: s.model ?? '',
    system_prompt_sha256: s.system_prompt_sha256 ?? '',
    strategy: s.strategy ?? wanted.strategy,
    ci_fail_on: s.ci_fail_on ?? wanted.ci_fail_on,
    skills: Array.isArray(s.skills) ? s.skills : [],
  };
  return isOutdated(snapshot, wanted);
}

export const SEED_CI_HEAD_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
export const SEED_CI_PR_NUMBER = 482;
const RUN_URL = (id: number) => `https://github.com/acme/payments-api/actions/runs/${id}`;

export const SEED_CI_FINDINGS: CiArtifactFinding[] = [
  {
    file: 'src/config.ts',
    start_line: 12,
    end_line: 12,
    severity: 'CRITICAL',
    title: 'Payment provider key added next to a default value',
    category: 'security',
  },
  {
    file: 'src/middleware/ratelimit.ts',
    start_line: 31,
    end_line: 34,
    severity: 'CRITICAL',
    title: 'Client-supplied header is trusted as the rate limit key',
    category: 'security',
  },
];

export interface SeedCiAccepted {
  githubRunId: number;
  runAttempt: number;
  ranAt: Date;
  status: 'gate_failed' | 'succeeded';
  verdict: 'request_changes' | 'approve';
  counts: { CRITICAL: number; WARNING: number; SUGGESTION: number };
  findings: CiArtifactFinding[];
  costUsd: number | null;
  durationMs: number;
  tokensIn: number;
  tokensOut: number;
  runUrl: string;
  jobUrl: string;
}

export const SEED_CI_ACCEPTED: SeedCiAccepted[] = [
  {
    githubRunId: 9100000001,
    runAttempt: 1,
    ranAt: new Date('2026-12-12T10:15:00Z'),
    status: 'gate_failed',
    verdict: 'request_changes',
    counts: { CRITICAL: 2, WARNING: 0, SUGGESTION: 0 },
    findings: SEED_CI_FINDINGS,
    costUsd: 0.03,
    durationMs: 41_000,
    tokensIn: 9_800,
    tokensOut: 1_450,
    runUrl: RUN_URL(9100000001),
    jobUrl: `${RUN_URL(9100000001)}/job/1`,
  },
  {
    githubRunId: 9100000001,
    runAttempt: 2,
    ranAt: new Date('2026-12-12T11:02:00Z'),
    status: 'succeeded',
    verdict: 'approve',
    counts: { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 },
    findings: [],
    costUsd: null, // unknown on purpose (AC-82)
    durationMs: 38_000,
    tokensIn: 9_800,
    tokensOut: 300,
    runUrl: RUN_URL(9100000001),
    jobUrl: `${RUN_URL(9100000001)}/job/2`,
  },
];

export interface SeedCiNotice {
  githubRunId: number;
  runAttempt: number;
  ranAt: Date;
  reason: CiRejectReason;
  conclusion: string | null;
  runUrl: string;
}

export const SEED_CI_NOTICES: SeedCiNotice[] = [
  {
    githubRunId: 9100000002,
    runAttempt: 1,
    ranAt: new Date('2026-12-13T08:30:00Z'),
    reason: 'credential',
    conclusion: 'success',
    runUrl: RUN_URL(9100000002),
  },
  {
    githubRunId: 9100000003,
    runAttempt: 1,
    ranAt: new Date('2026-12-13T09:10:00Z'),
    reason: 'no_artifact',
    conclusion: 'failure',
    runUrl: RUN_URL(9100000003),
  },
];

/** Trace document of a seeded CI agent run; must pass `RunTrace.parse`. */
export function seedCiTrace(r: SeedCiAccepted, installationId: string, model: string): RunTrace {
  return {
    config: { agent: 'Security Reviewer', version: '1', provider: 'openrouter', model, pr: SEED_CI_PR_NUMBER, source: 'ci' },
    stats: {
      duration_ms: r.durationMs,
      tokens_in: r.tokensIn,
      tokens_out: r.tokensOut,
      cost_usd: r.costUsd,
      findings: r.findings.length,
      grounding: 'ci',
    },
    prompt_assembly: { system: '', user: '' },
    tool_calls: [],
    raw_output: '',
    memory_pulled: [],
    specs_read: [],
    project_context: null,
    ci: {
      installation_id: installationId,
      repo: 'acme/payments-api',
      pr_number: SEED_CI_PR_NUMBER,
      head_sha: SEED_CI_HEAD_SHA,
      manifest_version: SEED_CI_INSTALLATION.manifestVersion,
      model,
      gate_triggered: r.status === 'gate_failed',
      skills: [],
      runner_version: SEED_CI_INSTALLATION.runnerVersion,
      workflow_template_version: SEED_CI_INSTALLATION.workflowTemplateVersion,
      workflow_run_id: r.githubRunId,
      run_attempt: r.runAttempt,
      job_url: r.jobUrl,
    },
    log: [],
  };
}
