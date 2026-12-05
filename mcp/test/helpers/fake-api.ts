/**
 * FakeDevDigestApi: in-memory implementation of the DevDigestApi port for tool tests.
 *
 *   const api = new FakeDevDigestApi({
 *     repos: [repo], pulls: { [repo.id]: [pull] }, agents: [agent],
 *     runsScript: (prId, call) => [makeRun({ runId: 'r1', status: call >= 2 ? 'done' : 'running' })],
 *     reviews: { [pull.id]: [review] },
 *   });
 *   api.failWith('listRepos', errors.apiUnreachable('http://x'));   // next calls of that method throw
 *   api.calls                                                        // [{ method, args }] in order
 *   api.count('listRuns')                                            // number of calls to one method
 *
 * Data is keyed by repo id / pr id. `runs` is static; `runsScript` (if set) wins and gets
 * the per-pr call index (1-based) so a run can finish after N polls. `startReview` returns
 * `startResult` (default: one new run for the requested agent, which is then also added
 * to `runs[prId]` as running).
 */
import type { DevDigestApi } from '../../src/ports/devdigest-api.js';
import type {
  AgentInfo,
  BlastRadiusData,
  ConventionsData,
  PullRef,
  RepoRef,
  ReviewRecord,
  RunInfo,
  RunTarget,
} from '../../src/domain/types.js';

export interface FakeData {
  repos?: RepoRef[];
  pulls?: Record<string, PullRef[]>;
  agents?: AgentInfo[];
  activeRuns?: Record<string, RunTarget[]>;
  runs?: Record<string, RunInfo[]>;
  runsScript?: (prId: string, call: number) => RunInfo[];
  reviews?: Record<string, ReviewRecord[]>;
  conventions?: Record<string, ConventionsData>;
  /** Keyed by pr id. */
  blast?: Record<string, BlastRadiusData>;
  startResult?: RunTarget[];
}

export type ApiMethod = keyof DevDigestApi;

export interface RecordedCall {
  method: ApiMethod;
  args: unknown[];
}

export class FakeDevDigestApi implements DevDigestApi {
  readonly calls: RecordedCall[] = [];
  private readonly failures = new Map<ApiMethod, Error>();
  private readonly runPolls = new Map<string, number>();

  constructor(public data: FakeData = {}) {}

  failWith(method: ApiMethod, error: Error): this {
    this.failures.set(method, error);
    return this;
  }

  count(method: ApiMethod): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  private enter(method: ApiMethod, args: unknown[]): void {
    this.calls.push({ method, args });
    const err = this.failures.get(method);
    if (err) throw err;
  }

  async listRepos(_signal: AbortSignal): Promise<RepoRef[]> {
    this.enter('listRepos', []);
    return this.data.repos ?? [];
  }

  async listPulls(repoId: string, _signal: AbortSignal): Promise<PullRef[]> {
    this.enter('listPulls', [repoId]);
    return this.data.pulls?.[repoId] ?? [];
  }

  async listAgents(_signal: AbortSignal): Promise<AgentInfo[]> {
    this.enter('listAgents', []);
    return this.data.agents ?? [];
  }

  async startReview(prId: string, agentId: string, _signal: AbortSignal): Promise<RunTarget[]> {
    this.enter('startReview', [prId, agentId]);
    if (this.data.startResult) return this.data.startResult;
    const agent = this.data.agents?.find((a) => a.id === agentId);
    const target: RunTarget = {
      runId: `run-started-${this.count('startReview')}`,
      agentId,
      agentName: agent?.name ?? null,
    };
    const runs = (this.data.runs ??= {});
    runs[prId] = [
      { runId: target.runId, agentId, agentName: target.agentName, status: 'running', error: null },
      ...(runs[prId] ?? []),
    ];
    return [target];
  }

  async listRuns(prId: string, _signal: AbortSignal): Promise<RunInfo[]> {
    this.enter('listRuns', [prId]);
    const call = (this.runPolls.get(prId) ?? 0) + 1;
    this.runPolls.set(prId, call);
    if (this.data.runsScript) return this.data.runsScript(prId, call);
    return this.data.runs?.[prId] ?? [];
  }

  async listActiveRuns(prId: string, _signal: AbortSignal): Promise<RunTarget[]> {
    this.enter('listActiveRuns', [prId]);
    return this.data.activeRuns?.[prId] ?? [];
  }

  async listReviews(prId: string, _signal: AbortSignal): Promise<ReviewRecord[]> {
    this.enter('listReviews', [prId]);
    return this.data.reviews?.[prId] ?? [];
  }

  async getConventions(repoId: string, _signal: AbortSignal): Promise<ConventionsData> {
    this.enter('getConventions', [repoId]);
    return this.data.conventions?.[repoId] ?? { scan: null, candidates: [] };
  }

  async getBlastRadius(prId: string, _signal: AbortSignal): Promise<BlastRadiusData> {
    this.enter('getBlastRadius', [prId]);
    return (
      this.data.blast?.[prId] ?? {
        changedSymbols: [],
        downstream: [],
        summary: '',
        degraded: false,
        reason: null,
        refSha: null,
      }
    );
  }
}
