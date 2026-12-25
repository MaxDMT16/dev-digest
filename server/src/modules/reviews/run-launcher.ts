/**
 * Launches already-created agent_runs (a multi-agent run) in the background, in
 * parallel. Narrow deps only (no Container): wired once in routes.ts.
 * A run whose agent, pull or repo vanished is completed `failed` with a reason
 * and never left `running`. Fire-and-forget: returns before the runs finish.
 */
import type { RunBus } from '../../platform/sse.js';
import type { ReviewRepository } from './repository.js';
import type { Logger, ReviewRunExecutor } from './run-executor.js';
import type { ReviewAgent, RunLauncher } from './multi-run-types.js';

/** Narrow port: only the agent lookup the launcher needs. */
export interface LauncherAgentsPort {
  getById(workspaceId: string, id: string): Promise<ReviewAgent | undefined>;
}

export interface RunLauncherDeps {
  repo: Pick<ReviewRepository, 'getPull' | 'getRepo' | 'completeAgentRun'>;
  agents: LauncherAgentsPort;
  executor: Pick<ReviewRunExecutor, 'executeRuns'>;
  runBus: Pick<RunBus, 'complete'>;
}

type LaunchRun = { runId: string; agentId: string };

export class ReviewRunLauncher implements RunLauncher {
  constructor(private deps: RunLauncherDeps) {}

  launch(workspaceId: string, prId: string, runs: LaunchRun[], logger?: Logger): void {
    void this.launchAsync(workspaceId, prId, runs, logger).catch((err) => {
      logger?.error({ prId, err: (err as Error).message }, 'multi-agent review: launch crashed');
      void this.failRuns(runs.map((r) => r.runId), 'Run could not be started').catch(() => undefined);
    });
  }

  private async launchAsync(workspaceId: string, prId: string, runs: LaunchRun[], logger?: Logger): Promise<void> {
    const { repo, agents, executor } = this.deps;
    const runIds = runs.map((r) => r.runId);
    const pull = await repo.getPull(workspaceId, prId);
    if (!pull) return this.failRuns(runIds, 'Pull request no longer exists');
    const repoRow = await repo.getRepo(pull.repoId);
    if (!repoRow) return this.failRuns(runIds, 'Repository no longer exists');

    const jobs: { agent: ReviewAgent; runId: string }[] = [];
    for (const { runId, agentId } of runs) {
      const agent = await agents.getById(workspaceId, agentId);
      if (!agent) {
        await this.failRuns([runId], 'Agent no longer exists');
        continue;
      }
      jobs.push({ agent, runId });
    }
    if (jobs.length === 0) return;

    try {
      await executor.executeRuns(workspaceId, pull, repoRow, jobs, logger, { parallel: true });
    } catch (err) {
      logger?.error({ prId, err: (err as Error).message }, 'multi-agent review: background execution crashed');
    }
  }

  /** Complete runs as `failed` (only those still running) and close their SSE streams. */
  private async failRuns(runIds: string[], reason: string): Promise<void> {
    for (const runId of runIds) {
      await this.deps.repo
        .completeAgentRun(runId, {
          status: 'failed',
          durationMs: 0,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: null,
          findingsCount: 0,
          grounding: '0/0 passed',
          error: reason,
        })
        .catch(() => undefined);
      this.deps.runBus.complete(runId);
    }
  }
}
