import { z } from 'zod';
import { Severity, FindingCategory } from './findings.js';
import { Provider } from './knowledge.js';

/**
 * Product eval pipeline (SPEC-03, server/specs/2026-12-12-eval-pipeline.md).
 * Request bodies validate input; response records carry no `.max()` so stored
 * user/model text can never fail response serialization. No `.default()`.
 */

// ---- Expectations (AC-12, AC-13) ----
export const EvalExpectationKind = z.enum(['must_find', 'must_not_flag']);
export type EvalExpectationKind = z.infer<typeof EvalExpectationKind>;

export const EvalExpectation = z
  .object({
    kind: EvalExpectationKind,
    file: z.string().min(1),
    start_line: z.number().int().min(1),
    end_line: z.number().int().min(1).optional(),
    severity: Severity.optional(),
    category: FindingCategory.optional(),
    title: z.string().optional(),
  })
  .refine((e) => e.end_line === undefined || e.end_line >= e.start_line, {
    message: 'end_line must not be below start_line',
    path: ['end_line'],
  });
export type EvalExpectation = z.infer<typeof EvalExpectation>;
export const EvalExpectations = z.array(EvalExpectation);

// ---- Case inputs (AC-5, AC-16, AC-23) ----
export const EvalCaseFile = z.object({ path: z.string().min(1), content: z.string() });
export type EvalCaseFile = z.infer<typeof EvalCaseFile>;

/** Stored/returned inputs. `diff` may be '' only in an unsaved draft (AC-10). */
export const EvalCaseInputs = z.object({
  diff: z.string(),
  files: z.array(EvalCaseFile),
  pr_title: z.string(),
  pr_description: z.string(),
});
export type EvalCaseInputs = z.infer<typeof EvalCaseInputs>;

/** Inputs accepted on save: a non-blank diff is required (AC-16). */
export const EvalCaseInputsBody = EvalCaseInputs.extend({
  diff: z.string().refine((s) => s.trim().length > 0, { message: 'A diff is required' }),
  files: z.array(EvalCaseFile).max(20),
});

export const EvalCaseCreateBody = z.object({
  name: z.string().trim().min(1).max(200),
  draft: z.boolean().optional(),
  source_finding_id: z.string().uuid().nullish(),
  inputs: EvalCaseInputsBody,
  expectations: EvalExpectations,
});
export type EvalCaseCreateBody = z.infer<typeof EvalCaseCreateBody>;

export const EvalCaseUpdateBody = z.object({
  name: z.string().trim().min(1).max(200),
  inputs: EvalCaseInputsBody,
  expectations: EvalExpectations,
});
export type EvalCaseUpdateBody = z.infer<typeof EvalCaseUpdateBody>;

// ---- Results (AC-19, AC-21, AC-38, AC-47, AC-81, AC-85) ----
export const EvalResultStatus = z.enum(['pass', 'fail', 'error']);
export type EvalResultStatus = z.infer<typeof EvalResultStatus>;
export const EvalRunCaseStatus = z.enum(['pending', 'pass', 'fail', 'error']);
export type EvalRunCaseStatus = z.infer<typeof EvalRunCaseStatus>;

export const EvalCaseCounts = z.object({
  must_find_total: z.number().int(),
  must_find_matched: z.number().int(),
  true_positives: z.number().int(),
  must_not_flag_hits: z.number().int(),
  unexpected_findings: z.number().int(),
  findings_returned: z.number().int(),
  findings_grounded: z.number().int(),
  invalid_citations: z.number().int(),
});
export type EvalCaseCounts = z.infer<typeof EvalCaseCounts>;

export const EvalResultFinding = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  severity: z.string(),
  category: z.string(),
  title: z.string(),
  /** Survived the review's grounding gate (scored for recall/precision, D4). */
  kept: z.boolean(),
  /** start_line inside a new-side hunk of the same file (citation accuracy, D4). */
  grounded: z.boolean(),
});
export type EvalResultFinding = z.infer<typeof EvalResultFinding>;

export const EvalCaseResult = z.object({
  status: EvalResultStatus,
  error_reason: z.string().nullable(),
  /** Number of must_find expectations. */
  expected_count: z.number().int(),
  /** Post-gate findings; null when the case ended in error. */
  got_count: z.number().int().nullable(),
  counts: EvalCaseCounts.nullable(),
  findings: z.array(EvalResultFinding),
  duration_ms: z.number().int(),
  /** null = unknown, never 0. */
  cost_usd: z.number().nullable(),
  ran_at: z.string(),
  /** null = single-case run (Run case / Run on save, AC-21). */
  run_id: z.string().nullable(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResult>;

// ---- Cases ----
export const EvalCase = z.object({
  id: z.string(),
  agent_id: z.string(),
  name: z.string(),
  draft: z.boolean(),
  source_finding_id: z.string().nullable(),
  inputs: EvalCaseInputs,
  expectations: EvalExpectations,
  last_result: EvalCaseResult.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type EvalCase = z.infer<typeof EvalCase>;

export const EvalCaseList = z.object({
  dataset_version: z.number().int(),
  cases: z.array(EvalCase),
});
export type EvalCaseList = z.infer<typeof EvalCaseList>;

/** GET /findings/:id/eval-case-draft — read-only, never writes (D12). */
export const EvalCaseDraft = z.object({
  agent: z.object({ id: z.string(), name: z.string() }),
  existing_case: EvalCase.nullable(),
  draft: z
    .object({
      name: z.string(),
      draft: z.boolean(),
      source_finding_id: z.string(),
      inputs: EvalCaseInputs,
      expectations: EvalExpectations,
    })
    .nullable(),
  missing_patch: z.boolean(),
});
export type EvalCaseDraft = z.infer<typeof EvalCaseDraft>;

// ---- Runs (AC-39..AC-50) ----
export const EvalSkillRef = z.object({ id: z.string(), name: z.string(), version: z.number().int() });
export type EvalSkillRef = z.infer<typeof EvalSkillRef>;

export const EvalConfigSnapshot = z.object({
  config_version: z.number().int(),
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  /** null = skills not recorded (AC-91). */
  skills: z.array(EvalSkillRef).nullable(),
});
export type EvalConfigSnapshot = z.infer<typeof EvalConfigSnapshot>;

/** Fractions 0..1; null = denominator 0 ("n/a", AC-37). */
export const EvalMetrics = z.object({
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  citation_accuracy: z.number().nullable(),
  invalid_citations: z.number().int(),
  unexpected_findings: z.number().int(),
});
export type EvalMetrics = z.infer<typeof EvalMetrics>;

export const EvalRunStatus = z.enum(['running', 'completed', 'failed']);
export type EvalRunStatus = z.infer<typeof EvalRunStatus>;

export const EvalRunSummary = z.object({
  id: z.string(),
  agent_id: z.string(),
  status: EvalRunStatus,
  started_at: z.string(),
  finished_at: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  config_version: z.number().int(),
  dataset_version: z.number().int(),
  provider: Provider,
  model: z.string(),
  case_count: z.number().int(),
  finished_count: z.number().int(),
  passed_count: z.number().int(),
  failed_count: z.number().int(),
  error_count: z.number().int(),
  metrics: EvalMetrics,
  /** Sum of known case costs; null = unknown (never 0). */
  cost_usd: z.number().nullable(),
  /** true when at least one executed case had an unknown cost (AC-50). */
  cost_partial: z.boolean(),
  failure_reason: z.string().nullable(),
});
export type EvalRunSummary = z.infer<typeof EvalRunSummary>;

export const EvalRunCaseResult = z.object({
  position: z.number().int(),
  case_id: z.string().nullable(),
  case_name: z.string(),
  status: EvalRunCaseStatus,
  result: EvalCaseResult.nullable(),
});
export type EvalRunCaseResult = z.infer<typeof EvalRunCaseResult>;

export const EvalRunDetail = EvalRunSummary.extend({
  config: EvalConfigSnapshot,
  results: z.array(EvalRunCaseResult),
});
export type EvalRunDetail = z.infer<typeof EvalRunDetail>;

// ---- Agent summary, dashboard (AC-54, AC-61..AC-70) ----
export const EvalPeriodQuery = z.object({ days: z.enum(['7', '30', '90']).optional() });
export type EvalPeriodQuery = z.infer<typeof EvalPeriodQuery>;

export const EvalMetricKey = z.enum(['recall', 'precision', 'citation_accuracy']);
export type EvalMetricKey = z.infer<typeof EvalMetricKey>;

/** latest − previous, as fractions; null when either side is n/a. */
export const EvalMetricDeltas = z.object({
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  citation_accuracy: z.number().nullable(),
});
export type EvalMetricDeltas = z.infer<typeof EvalMetricDeltas>;

export const EvalRegression = z.object({ metric: EvalMetricKey, drop_pp: z.number() });
export type EvalRegression = z.infer<typeof EvalRegression>;

export const EvalAgentSummary = z.object({
  agent: z.object({
    id: z.string(),
    name: z.string(),
    provider: Provider,
    model: z.string(),
    version: z.number().int(),
  }),
  dataset_version: z.number().int(),
  cases_total: z.number().int(),
  confirmed_cases: z.number().int(),
  latest: EvalRunSummary.nullable(),
  previous: EvalRunSummary.nullable(),
  deltas: EvalMetricDeltas.nullable(),
  regressions: z.array(EvalRegression),
  active_run: EvalRunSummary.nullable(),
  /** Total cost of the latest completed run; null = unknown (AC-57). */
  estimated_cost_usd: z.number().nullable(),
  /** Runs started within the period, newest first (AC-66, AC-67). */
  runs: z.array(EvalRunSummary),
});
export type EvalAgentSummary = z.infer<typeof EvalAgentSummary>;

export const EvalTrendPoint = z.object({
  run_id: z.string(),
  started_at: z.string(),
  recall: z.number().nullable(),
  precision: z.number().nullable(),
  citation_accuracy: z.number().nullable(),
});
export type EvalTrendPoint = z.infer<typeof EvalTrendPoint>;

export const EvalAgentCard = z.object({
  agent_id: z.string(),
  name: z.string(),
  provider: Provider,
  model: z.string(),
  cases_total: z.number().int(),
  latest: EvalRunSummary.nullable(),
  trend: z.array(EvalTrendPoint),
});
export type EvalAgentCard = z.infer<typeof EvalAgentCard>;

export const EvalDashboardRun = EvalRunSummary.extend({ agent_name: z.string() });
export type EvalDashboardRun = z.infer<typeof EvalDashboardRun>;

export const EvalDashboard = z.object({
  agents: z.array(EvalAgentCard),
  recent_runs: z.array(EvalDashboardRun),
});
export type EvalDashboard = z.infer<typeof EvalDashboard>;

// ---- Compare and Promote (AC-71..AC-76, AC-89..AC-91) ----
export const EvalCompareQuery = z.object({ a: z.string().uuid(), b: z.string().uuid() });
export type EvalCompareQuery = z.infer<typeof EvalCompareQuery>;

export const EvalSkillChange = z.object({
  id: z.string(),
  name: z.string(),
  change: z.enum(['added', 'removed', 'version_changed']),
  old_version: z.number().int().nullable(),
  new_version: z.number().int().nullable(),
});
export type EvalSkillChange = z.infer<typeof EvalSkillChange>;

/** D15: a snapshot skill whose current version differs from the run's; current_version null = no longer exists. */
export const EvalSkillDrift = z.object({
  id: z.string(),
  name: z.string(),
  run_version: z.number().int(),
  current_version: z.number().int().nullable(),
});
export type EvalSkillDrift = z.infer<typeof EvalSkillDrift>;

export const EvalRunWithConfig = z.object({ run: EvalRunSummary, config: EvalConfigSnapshot });
export type EvalRunWithConfig = z.infer<typeof EvalRunWithConfig>;

export const EvalRunComparison = z.object({
  old: EvalRunWithConfig,
  new: EvalRunWithConfig,
  deltas: EvalMetricDeltas.extend({ cost_usd: z.number().nullable() }),
  provider_changed: z.boolean(),
  model_changed: z.boolean(),
  /** null when either run has no recorded skills. */
  skill_changes: z.array(EvalSkillChange).nullable(),
  dataset_mismatch: z.boolean(),
  promote: z.object({
    run_id: z.string(),
    config_version: z.number().int(),
    is_current_config: z.boolean(),
    skills_recorded: z.boolean(),
    /** D15: drift of the newer run's snapshot skills vs their current versions; [] when none or not recorded. */
    skill_drift: z.array(EvalSkillDrift),
  }),
});
export type EvalRunComparison = z.infer<typeof EvalRunComparison>;

export const EvalPromoteResult = z.object({
  agent_id: z.string(),
  version: z.number().int(),
  skills_kept_current: z.boolean(),
  skipped_skills: z.array(z.string()),
});
export type EvalPromoteResult = z.infer<typeof EvalPromoteResult>;
