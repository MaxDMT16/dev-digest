import type {
  CiArtifactFinding,
  CiCheckState,
  CiInstallation,
  CiRejectReason,
  CiRun,
  CiRunNotice,
  CiRunOutcome,
  CiSeverityCounts,
  GitHubClient,
  RunTrace,
} from '@devdigest/shared';

/** An installation as the sync needs it: the public DTO plus the sync-only columns. */
export type InstallationRecord = CiInstallation & {
  workspaceId: string;
  prNumber: number | null;
  activatedAt: Date | null;
  lastCheckedAt: Date | null;
  installedAtDate: Date;
};

export interface CheckPatch {
  checkState: CiCheckState;
  lastCheckedAt: Date;
  lastSuccessAt?: Date;
  nextCheckAt: Date | null;
}

/** Values of the `agent_runs` row written for an accepted artifact. */
export interface CiAgentRunValues {
  workspaceId: string;
  agentId: string;
  prId: null;
  ranAt: Date;
  provider: string;
  model: string;
  durationMs: number;
  tokensIn: number | null;
  tokensOut: number | null;
  /** null = unknown, never 0 as a stand-in. */
  costUsd: number | null;
  status: 'done';
  source: 'ci';
  findingsCount: number;
  grounding: string;
  score: null;
  blockers: number;
}

export interface AcceptedRunInsert {
  workspaceId: string;
  installationId: string;
  agentId: string;
  repoId: string;
  repoFullName: string;
  githubRunId: number;
  runAttempt: number;
  prNumber: number;
  headSha: string;
  ranAt: Date;
  status: CiRunOutcome;
  verdict: string | null;
  runnerVersion: string;
  counts: CiSeverityCounts;
  findings: CiArtifactFinding[];
  findingsCount: number;
  costUsd: number | null;
  durationMs: number;
  runUrl: string;
  jobUrl: string | null;
  agentRun: CiAgentRunValues;
  trace: RunTrace;
}

export interface RejectedRunInsert {
  workspaceId: string;
  installationId: string;
  agentId: string;
  repoId: string;
  repoFullName: string;
  githubRunId: number;
  runAttempt: number;
  prNumber: number | null;
  headSha: string | null;
  ranAt: Date;
  reason: CiRejectReason;
  conclusion: string | null;
  runUrl: string;
}

/** Data port; `CiRunsRepository` satisfies it. All reads are workspace-scoped. */
export interface CiRunsStore {
  listInstallations(workspaceId: string): Promise<InstallationRecord[]>;
  updateCheck(installationId: string, patch: CheckPatch): Promise<void>;
  activate(installationId: string, activatedAt: Date): Promise<void>;
  markPrClosed(installationId: string): Promise<void>;
  setGithubRepoId(installationId: string, githubRepoId: number): Promise<void>;
  /** Keys `${githubRunId}:${runAttempt}` already stored for the repo (accepted or notice). */
  storedAttempts(repoId: string, githubRunIds: number[]): Promise<Set<string>>;
  /** One transaction: agent_runs + run_traces + ci_runs. false = the unique key already existed. */
  insertAccepted(input: AcceptedRunInsert): Promise<boolean>;
  /** false = the unique key already existed. */
  insertRejected(input: RejectedRunInsert): Promise<boolean>;
  listRuns(
    workspaceId: string,
    q: { agentId?: string; limit: number },
  ): Promise<{ runs: CiRun[]; notices: CiRunNotice[] }>;
}

export type GetGitHub = () => Promise<GitHubClient>;
export interface Clock {
  now(): Date;
}
