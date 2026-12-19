import type {
  EvalCase,
  EvalCaseInputs,
  EvalCaseResult,
  EvalConfigSnapshot,
  EvalDashboardRun,
  EvalExpectation,
  EvalMetrics,
  EvalRunDetail,
  EvalRunSummary,
  EvalSkillRef,
  EvalTrendPoint,
  LLMProvider,
  Provider,
  UnifiedDiff,
} from '@devdigest/shared';

/**
 * Eval module ports (SPEC-03). Contract and domain types only: no Drizzle, no
 * row types. `EvalRepository` implements `EvalStore`; the composition root
 * wires the rest (`SkillsResolver`, `EvalLlmFactory`, `DiffParser`, `AgentPromoter`).
 */

export interface EvalLogger {
  warn(obj: unknown, msg?: string): void;
}

/** The agent config an eval run needs (read-only view of `agents`). */
export interface EvalAgent {
  id: string;
  workspaceId: string;
  name: string;
  provider: Provider;
  model: string;
  systemPrompt: string;
  version: number;
}

/** What a finding contributes to a draft case (D12). `patch` is the stored `@@`-first patch. */
export interface FindingDraftSource {
  finding: {
    id: string;
    file: string;
    startLine: number;
    endLine: number;
    severity: string;
    category: string;
    title: string;
    acceptedAt: Date | null;
    dismissedAt: Date | null;
  };
  agentId: string | null;
  pr: { title: string; body: string | null };
  patch: string | null;
}

/** Frozen copy of a case, stored on its result row at run start (AC-40). */
export interface EvalCaseSnapshot {
  name: string;
  inputs: EvalCaseInputs;
  expectations: EvalExpectation[];
}

export interface NewEvalCase {
  agentId: string;
  name: string;
  draft: boolean;
  sourceFindingId: string | null;
  inputs: EvalCaseInputs;
  expectations: EvalExpectation[];
}

export interface EvalCaseEdit {
  name: string;
  inputs: EvalCaseInputs;
  expectations: EvalExpectation[];
}

export interface CreateRunInput {
  agentId: string;
  config: EvalConfigSnapshot;
  datasetVersion: number;
  startedAt: Date;
  cases: Array<{ caseId: string; snapshot: EvalCaseSnapshot }>;
}

/** A pending/finished result row as the runner needs it. */
export interface RunCaseRow {
  position: number;
  caseId: string | null;
  status: 'pending' | 'pass' | 'fail' | 'error';
  snapshot: EvalCaseSnapshot | null;
}

/** Final numbers written by `completeRun`. */
export interface EvalRunAggregate {
  metrics: EvalMetrics;
  /** Sum of known case costs; null = unknown (never 0). */
  costUsd: number | null;
  costPartial: boolean;
}

export interface DashboardAgentRow {
  id: string;
  name: string;
  provider: Provider;
  model: string;
  /** All cases of the agent, drafts included. */
  casesTotal: number;
  /** Latest completed run, or null. */
  latest: EvalRunSummary | null;
}

export interface SkillVersionRow {
  id: string;
  name: string;
  version: number;
}

export interface EvalStore {
  getAgent(ws: string, agentId: string): Promise<EvalAgent | undefined>;

  // ---- cases (writes are one transaction each, with the AC-24 dataset bump) ----
  listCases(ws: string, agentId: string): Promise<EvalCase[]>;
  getCase(ws: string, agentId: string, caseId: string): Promise<EvalCase | undefined>;
  getCaseBySourceFinding(ws: string, findingId: string): Promise<EvalCase | undefined>;
  /** Throws ConflictError `eval_case_name_taken` / `eval_case_exists_for_finding`. */
  createCase(ws: string, input: NewEvalCase): Promise<EvalCase>;
  /** Throws ConflictError `eval_case_name_taken`; undefined when the case is gone. */
  updateCase(ws: string, agentId: string, caseId: string, edit: EvalCaseEdit): Promise<EvalCase | undefined>;
  deleteCase(ws: string, agentId: string, caseId: string): Promise<boolean>;
  /** draft → confirmed (bumps the dataset version); already confirmed → returned unchanged. */
  confirmCase(ws: string, agentId: string, caseId: string): Promise<EvalCase | undefined>;
  datasetVersion(ws: string, agentId: string): Promise<number>;
  /** Non-draft cases in stable run order (created_at, id). */
  listConfirmedCases(ws: string, agentId: string): Promise<EvalCase[]>;
  /** No-op when the case no longer exists. */
  setCaseLastResult(caseId: string, result: EvalCaseResult): Promise<void>;
  findingDraftSource(ws: string, findingId: string): Promise<FindingDraftSource | undefined>;

  // ---- runs ----
  /** One transaction. Throws ConflictError `eval_run_in_progress` on the partial-unique index. */
  createRun(ws: string, input: CreateRunInput): Promise<EvalRunSummary>;
  runCases(runId: string): Promise<RunCaseRow[]>;
  /** One transaction: result row + run counters. */
  finishRunCase(runId: string, position: number, result: EvalCaseResult): Promise<void>;
  completeRun(runId: string, aggregate: EvalRunAggregate, finishedAt: Date): Promise<void>;
  failRun(runId: string, reason: string, finishedAt: Date): Promise<void>;
  /** Boot reaping (AC-86): returns the number of runs marked failed. */
  failRunningRuns(now: Date): Promise<number>;
  getRun(ws: string, runId: string): Promise<EvalRunDetail | undefined>;
  /** Runs started at or after `since`, newest first. */
  listRuns(ws: string, agentId: string, since: Date): Promise<EvalRunSummary[]>;
  /** Newest first. */
  latestCompletedRuns(ws: string, agentId: string, n: number): Promise<EvalRunSummary[]>;
  activeRun(ws: string, agentId: string): Promise<EvalRunSummary | undefined>;

  // ---- dashboard ----
  /** Agents with at least one case. */
  dashboardAgents(ws: string): Promise<DashboardAgentRow[]>;
  /** Newest first, any status. */
  recentRuns(ws: string, limit: number): Promise<EvalDashboardRun[]>;
  /** Last `n` completed runs per agent, oldest first. */
  trend(ws: string, agentIds: string[], n: number): Promise<Map<string, EvalTrendPoint[]>>;

  /** D15: current versions of the workspace's skills among `ids`, linked/enabled or not. */
  skillVersions(ws: string, ids: string[]): Promise<SkillVersionRow[]>;
}

export interface SkillsResolver {
  resolve(agentId: string): Promise<Array<{ ref: EvalSkillRef; block: string }>>;
}

export type EvalLlmFactory = (provider: Provider) => Promise<LLMProvider>;

export type DiffParser = (raw: string) => UnifiedDiff;

export interface PromoteConfig {
  provider: Provider;
  model: string;
  systemPrompt: string;
  /** null = snapshot has no recorded skills: keep current links (AC-91). */
  skillIds: string[] | null;
}

export interface AgentPromoter {
  promote(
    ws: string,
    agentId: string,
    cfg: PromoteConfig,
  ): Promise<{ version: number; skippedSkillIds: string[] } | undefined>;
}
