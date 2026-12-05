import type {
  AgentInfo,
  BlastRadiusData,
  ConventionsData,
  PullRef,
  RepoRef,
  ReviewRecord,
  RunInfo,
  RunTarget,
} from '../domain/types.js';

/**
 * Port to the DevDigest HTTP API. This interface IS the authority limit of the MCP
 * server: exactly these 9 operations exist, there is deliberately no generic
 * `request()`. Every method takes the caller's abort signal; implementations map HTTP,
 * network and contract failures to `ToolError` (see domain/errors.ts).
 */
export interface DevDigestApi {
  /** GET /repos */
  listRepos(signal: AbortSignal): Promise<RepoRef[]>;
  /** GET /repos/:repoId/pulls (also syncs PRs from GitHub when a token is set). */
  listPulls(repoId: string, signal: AbortSignal): Promise<PullRef[]>;
  /** GET /agents */
  listAgents(signal: AbortSignal): Promise<AgentInfo[]>;
  /** POST /pulls/:prId/review {agentId}. Starts a paid LLM run; returns immediately. */
  startReview(prId: string, agentId: string, signal: AbortSignal): Promise<RunTarget[]>;
  /** GET /pulls/:prId/runs (all runs, newest first). */
  listRuns(prId: string, signal: AbortSignal): Promise<RunInfo[]>;
  /** GET /pulls/:prId/runs/active */
  listActiveRuns(prId: string, signal: AbortSignal): Promise<RunTarget[]>;
  /** GET /pulls/:prId/reviews (kind 'summary' rows are dropped by the adapter). */
  listReviews(prId: string, signal: AbortSignal): Promise<ReviewRecord[]>;
  /** GET /repos/:repoId/conventions */
  getConventions(repoId: string, signal: AbortSignal): Promise<ConventionsData>;
  /** GET /pulls/:prId/blast-radius (reads the existing code index; HTTP 404 -> pr_not_found). */
  getBlastRadius(prId: string, signal: AbortSignal): Promise<BlastRadiusData>;
}
