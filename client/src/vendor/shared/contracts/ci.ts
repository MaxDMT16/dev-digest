import { z } from 'zod';
import { Severity, FindingCategory, Verdict } from './findings.js';
import { Provider, CiFailOn, MemoryKind } from './knowledge.js';

// Export-to-CI contracts (SPEC-04). Byte-identical in server and client vendor/shared.

export const CI_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const ciWorkflowPath = (slug: string): string => `.github/workflows/devdigest-review-${slug}.yml`; // A2
export const ciManifestPath = (slug: string): string => `.devdigest/agents/${slug}.yaml`;
export const CI_MEMORY_PATH = '.devdigest/memory.jsonl';
export const CI_RUNNER_PATH = '.devdigest/runner/index.js';
export const CI_RUNNER_PKG_PATH = '.devdigest/runner/package.json';
export const CI_RUNNER_VERSION_RE = /^\d+\.\d+\.\d+\+[0-9a-f]{12}$/; // E4
export const CI_RESULT_FILE = 'devdigest-result.json';
export const CI_RESULT_ARTIFACT_PREFIX = 'devdigest-result-'; // + run_attempt
export const CI_MAX_ARTIFACT_BYTES = 5 * 1024 * 1024; // AC-110
export const CI_MAX_MEMORY_ENTRIES = 500; // AC-122
export const CI_MAX_MEMORY_BYTES = 256 * 1024; // AC-122
export const CI_MAX_PR_FILES = 20; // AC-53
export const CI_PR_TITLE = 'Add DevDigest CI review'; // AC-43
export const CI_SYNC_INTERVAL_MS = 60_000; // AC-115

const Slug = z.string().regex(CI_SLUG_RE);
const Id = z.string();
const Int = z.number().int();
const Line = z.number().int().min(1);
const Count = z.number().int().min(0);

export const CiTarget = z.enum(['gha', 'circle', 'jenkins', 'cli']);
export type CiTarget = z.infer<typeof CiTarget>;
export const CiExportTarget = z.literal('gha'); // AC-8
export type CiExportTarget = z.infer<typeof CiExportTarget>;
export const CiTrigger = z.enum(['opened', 'synchronize', 'reopened']);
export type CiTrigger = z.infer<typeof CiTrigger>;
export const CiPostAs = z.enum(['github_review', 'pr_comment', 'none']);
export type CiPostAs = z.infer<typeof CiPostAs>;
export const CiSkillRef = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  version: z.number().int().positive(),
});
export type CiSkillRef = z.infer<typeof CiSkillRef>;

export const AgentManifest = z
  .object({
    // AC-12, AC-13
    schema_version: z.literal(1),
    name: z.string().min(1),
    slug: Slug,
    provider: Provider,
    model: z.string().min(1),
    system_prompt: z.string(),
    strategy: z.enum(['auto', 'single-pass', 'map-reduce']),
    ci_fail_on: CiFailOn,
    manifest_version: z.number().int().positive(),
    skills: z.array(CiSkillRef),
  })
  .strict();
export type AgentManifest = z.infer<typeof AgentManifest>;

export const CiMemoryEntry = z
  .object({ kind: MemoryKind, content: z.string().min(1).max(4000), confidence: z.number().min(0).max(1) })
  .strict(); // AC-14
export type CiMemoryEntry = z.infer<typeof CiMemoryEntry>;

export const CiFileKind = z.enum(['manifest', 'skill', 'memory', 'workflow', 'runner']);
export type CiFileKind = z.infer<typeof CiFileKind>;
export const CiFile = z.object({
  path: z.string(),
  kind: CiFileKind,
  contents: z.string(),
  editable: z.boolean(),
  skill_name: z.string().nullable(),
});
export type CiFile = z.infer<typeof CiFile>;

// Must equal reviewer-core SecretMatchKind.
export const SecretKind = z.enum([
  'api_key_prefix',
  'github_token',
  'aws_access_key',
  'private_key',
  'slack_token',
  'high_entropy_assignment',
]);
export type SecretKind = z.infer<typeof SecretKind>;
export const SecretFinding = z.object({ file: z.string(), line: Line, kind: SecretKind }); // never a value (AC-24, AC-27)
export type SecretFinding = z.infer<typeof SecretFinding>;

export const WorkflowPolicyRule = z.enum([
  'pull_request_target',
  'extra_trigger',
  'permissions',
  'unpinned_action',
  'third_party_action',
  'expression_in_run',
  'fork_guard',
]);
export type WorkflowPolicyRule = z.infer<typeof WorkflowPolicyRule>;
export const WorkflowPolicyViolation = z.object({ rule: WorkflowPolicyRule, line: Line.nullable() });
export type WorkflowPolicyViolation = z.infer<typeof WorkflowPolicyViolation>;
export const YamlError = z.object({ message: z.string().max(300), line: Line.nullable() });
export type YamlError = z.infer<typeof YamlError>;

export const CiPreviewInput = z.object({
  repo_id: z.string().uuid(),
  triggers: z.array(CiTrigger).min(1),
  post_as: CiPostAs,
  installation_id: z.string().uuid().optional(),
  workflow: z.string().max(65_536).optional(), // omitted = generate
  memory: z.array(CiMemoryEntry).max(CI_MAX_MEMORY_ENTRIES).optional(), // omitted = from studio
});
export type CiPreviewInput = z.infer<typeof CiPreviewInput>;

export const CiOpenPrBlock = z.enum(['no_token', 'too_many_files']);
export type CiOpenPrBlock = z.infer<typeof CiOpenPrBlock>;
export const CiPreview = z.object({
  agent_slug: Slug,
  manifest_version: Int,
  workflow_template_version: Int,
  repo: z.object({ id: Id, full_name: z.string() }),
  files: z.array(CiFile),
  memory: z.object({ entries: z.array(CiMemoryEntry), total_count: Count, omitted_count: Count }),
  secret_findings: z.array(SecretFinding),
  policy_violations: z.array(WorkflowPolicyViolation),
  yaml_error: YamlError.nullable(),
  provider_supported: z.boolean(), // A1
  open_pr_blocked: CiOpenPrBlock.nullable(), // AC-52, AC-53
  existing_pr: z.object({ url: z.string(), number: Int }).nullable(), // AC-46
  existing_installation_id: z.string().nullable(), // A2: update path
  other_agents_in_repo: z.array(z.object({ agent_id: Id, agent_name: z.string(), agent_slug: z.string() })), // AC-101
  skill_conflicts: z.array(
    z.object({
      agent_id: Id,
      agent_name: z.string(),
      skill_slug: z.string(),
      installed_version: Int,
      exported_version: Int,
    }),
  ), // AC-142
});
export type CiPreview = z.infer<typeof CiPreview>;

export const CiInstallInput = CiPreviewInput.extend({
  target: CiExportTarget,
  workflow: z.string().max(65_536),
  memory: z.array(CiMemoryEntry).max(CI_MAX_MEMORY_ENTRIES),
  confirm_new_pr: z.boolean().optional(), // AC-46
});
export type CiInstallInput = z.infer<typeof CiInstallInput>;

export const CiInstallState = z.enum(['pending', 'active', 'pr_closed']); // D12
export type CiInstallState = z.infer<typeof CiInstallState>;
export const CiCheckState = z.enum(['never', 'ok', 'no_token', 'no_access', 'rate_limited', 'github_unavailable']);
export type CiCheckState = z.infer<typeof CiCheckState>;
export const CiCheckStatus = z.object({
  state: CiCheckState,
  last_success_at: z.string().nullable(),
  next_check_at: z.string().nullable(),
});
export type CiCheckStatus = z.infer<typeof CiCheckStatus>;
export const CiRunOutcome = z.enum(['succeeded', 'gate_failed']); // AC-113
export type CiRunOutcome = z.infer<typeof CiRunOutcome>;

export const CiInstallation = z.object({
  id: Id,
  agent_id: Id,
  agent_name: z.string(),
  agent_slug: Slug,
  repo_id: Id,
  repo_full_name: z.string(),
  github_repo_id: Int.nullable(),
  target: CiTarget,
  triggers: z.array(CiTrigger),
  post_as: CiPostAs,
  manifest_version: Int,
  workflow_template_version: Int,
  runner_version: z.string(), // E4
  install_mode: z.enum(['pr', 'zip']),
  state: CiInstallState,
  pr_url: z.string().nullable(),
  branch: z.string().nullable(),
  workflow_path: z.string(), // A2: ciWorkflowPath(agent_slug)
  installed_at: z.string(),
  outdated: z.boolean(), // AC-71
  latest_run: z.object({ outcome: CiRunOutcome, ran_at: z.string() }).nullable(), // AC-114
  check: CiCheckStatus, // AC-77, AC-78
});
export type CiInstallation = z.infer<typeof CiInstallation>;
export const CiInstallationList = z.object({ agent_slug: z.string(), items: z.array(CiInstallation) });
export type CiInstallationList = z.infer<typeof CiInstallationList>;
export const CiInstallResult = z.object({
  installation: CiInstallation,
  pr_url: z.string(),
  branch: z.string(),
  files: z.array(z.string()),
});
export type CiInstallResult = z.infer<typeof CiInstallResult>;

export const CiArtifactFinding = z.object({
  file: z.string().max(500),
  start_line: Line,
  end_line: Line,
  severity: Severity,
  title: z.string().max(300),
  category: FindingCategory,
});
export type CiArtifactFinding = z.infer<typeof CiArtifactFinding>;
export const CiSeverityCounts = z.object({ CRITICAL: Count, WARNING: Count, SUGGESTION: Count });
export type CiSeverityCounts = z.infer<typeof CiSeverityCounts>;

export const CiResultArtifact = z
  .object({
    // AC-108, AC-98; written only for a completed review (no status/reason)
    schema_version: z.literal(1),
    agent_slug: Slug,
    manifest_version: Int,
    workflow_template_version: Int,
    runner_version: z.string().regex(CI_RUNNER_VERSION_RE), // E4
    model: z.string(),
    skills: z.array(CiSkillRef),
    ci_fail_on: CiFailOn,
    gate_triggered: z.boolean(), // AC-106, AC-113
    repository_id: Int,
    repository: z.string(),
    pr_number: Int,
    head_sha: z.string().regex(/^[0-9a-f]{40}$/),
    workflow_ref: z.string(),
    workflow_run_id: Int,
    run_attempt: Int,
    verdict: Verdict.nullable(),
    counts: CiSeverityCounts,
    findings_count: Int,
    findings: z.array(CiArtifactFinding).max(500), // AC-108
    cost_usd: z.number().nonnegative().nullable(), // null = unknown
    tokens_in: Int.nullable(),
    tokens_out: Int.nullable(),
    duration_ms: Int,
  })
  .strict();
export type CiResultArtifact = z.infer<typeof CiResultArtifact>;

// AC-111, AC-144; no_artifact covers hard failures and skipped jobs (E1-E3)
export const CiRejectReason = z.enum([
  'no_artifact',
  'too_large',
  'schema',
  'repository_mismatch',
  'commit_mismatch',
  'workflow_mismatch',
  'agent_mismatch',
  'credential',
]);
export type CiRejectReason = z.infer<typeof CiRejectReason>;

export const CiRun = z.object({
  id: Id,
  installation_id: z.string().nullable(),
  agent: z.object({ id: z.string().nullable(), name: z.string().nullable() }),
  repo_id: Id,
  repo_full_name: z.string(),
  pr_number: Int,
  pr_github_url: z.string(),
  studio_pr_id: z.string().nullable(), // AC-81
  outcome: CiRunOutcome,
  verdict: Verdict.nullable(),
  findings_count: Int,
  counts: CiSeverityCounts,
  runner_version: z.string(),
  cost_usd: z.number().nullable(),
  duration_ms: Int.nullable(),
  job_url: z.string().nullable(),
  run_url: z.string(),
  run_attempt: Int,
  ran_at: z.string(),
  findings: z.array(CiArtifactFinding),
});
export type CiRun = z.infer<typeof CiRun>;

export const CiRunNotice = z.object({
  id: Id,
  repo_full_name: z.string(),
  agent_id: z.string().nullable(), // AC-143
  agent_name: z.string().nullable(),
  pr_number: Int.nullable(),
  run_url: z.string(),
  run_attempt: Int,
  reason: CiRejectReason,
  conclusion: z.string().nullable(), // GitHub run conclusion (E1-E3)
  ran_at: z.string(),
});
export type CiRunNotice = z.infer<typeof CiRunNotice>;

export const CiRunsQuery = z.object({
  agent_id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export type CiRunsQuery = z.infer<typeof CiRunsQuery>;
export const CiRunsResponse = z.object({
  runs: z.array(CiRun),
  notices: z.array(CiRunNotice),
  installations: z.array(CiInstallation),
});
export type CiRunsResponse = z.infer<typeof CiRunsResponse>;
export const CiSyncInput = z.object({ force: z.boolean().optional() }); // AC-70
export type CiSyncInput = z.infer<typeof CiSyncInput>;
export const CiSyncResult = z.object({ checked: Int, ingested: Int, rejected: Int, host: CiCheckStatus });
export type CiSyncResult = z.infer<typeof CiSyncResult>;

// Declared here (not trace.ts): trace.ts imports ci.ts, ci.ts never imports trace.ts.
export const CiTraceInfo = z.object({
  installation_id: Id,
  repo: z.string(),
  pr_number: Int,
  head_sha: z.string(),
  manifest_version: Int,
  model: z.string(),
  gate_triggered: z.boolean(),
  skills: z.array(CiSkillRef),
  runner_version: z.string(),
  workflow_template_version: Int,
  workflow_run_id: Int,
  run_attempt: Int,
  job_url: z.string().nullable(),
});
export type CiTraceInfo = z.infer<typeof CiTraceInfo>;
