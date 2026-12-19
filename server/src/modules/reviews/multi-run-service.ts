/**
 * Multi-agent review use cases: start a parallel run, read runs, estimates.
 * Narrow deps only (no Container): no LLM, GitHub or git access, so reading,
 * grouping and estimating never call a model.
 */
import type {
  AgentEstimates,
  LatestMultiAgentRun,
  MultiAgentRunDetail,
  MultiAgentRunList,
  StartMultiAgentRunResponse,
} from '@devdigest/shared';
import { AppError, NotFoundError, ValidationError } from '../../platform/errors.js';
import { MULTI_RUN_ACTIVE_CODE, MULTI_RUN_RECENT_LIMIT } from './constants.js';
import { toDetail, toSummary, validateSelection } from './multi-run-helpers.js';
import type { MultiRunStore, RunLauncher } from './multi-run-types.js';
import type { Logger } from './run-executor.js';

/** 409: a multi-agent run is already in progress for this pull request. */
export class MultiRunActiveError extends AppError {
  constructor(activeId: string) {
    super(
      MULTI_RUN_ACTIVE_CODE,
      'A multi-agent run is already in progress for this pull request',
      409,
      { active_multi_agent_run_id: activeId },
    );
    this.name = 'MultiRunActiveError';
  }
}

export interface MultiRunServiceDeps {
  store: MultiRunStore;
  launcher: RunLauncher;
  now: () => Date;
}

export class MultiRunService {
  constructor(private deps: MultiRunServiceDeps) {}

  async start(
    ws: string,
    prId: string,
    agentIds: string[],
    logger?: Logger,
  ): Promise<StartMultiAgentRunResponse> {
    const { store, launcher } = this.deps;
    const pull = await store.pullInWorkspace(ws, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const selection = validateSelection(agentIds, await store.listEnabledAgents(ws));
    if (!selection.ok) {
      if (selection.reason === 'agent_count') {
        throw new ValidationError(
          `A multi-agent run needs ${selection.min} to ${selection.max} agents`,
          { reason: selection.reason, min: selection.min, max: selection.max, received: selection.received },
        );
      }
      const ids = [...selection.unknown, ...selection.duplicate];
      throw new ValidationError(`Invalid agents: ${ids.join(', ')}`, {
        reason: selection.reason,
        unknown_agent_ids: selection.unknown,
        duplicate_agent_ids: selection.duplicate,
      });
    }

    const created = await store.createMultiRun(ws, prId, selection.agents);
    if (created.kind === 'active') {
      throw new MultiRunActiveError(created.activeId);
    }

    launcher.launch(
      ws,
      prId,
      created.runs.map((r) => ({ runId: r.runId, agentId: r.agentId })),
      logger,
    );
    return {
      multi_agent_run_id: created.id,
      runs: created.runs.map((r) => ({ run_id: r.runId, agent_id: r.agentId, agent_name: r.agentName })),
    };
  }

  async get(ws: string, id: string): Promise<MultiAgentRunDetail> {
    const record = await this.deps.store.getMultiRun(ws, id);
    if (!record) throw new NotFoundError('Multi-agent run not found');
    return toDetail(record, this.deps.now());
  }

  async recent(ws: string): Promise<MultiAgentRunList> {
    const records = await this.deps.store.listRecent(ws, MULTI_RUN_RECENT_LIMIT);
    const now = this.deps.now();
    return { items: records.map((r) => toSummary(r, now)) };
  }

  async latest(ws: string, prId: string): Promise<LatestMultiAgentRun> {
    const { store } = this.deps;
    if (!(await store.pullInWorkspace(ws, prId))) throw new NotFoundError('Pull request not found');
    const record = await store.latestForPull(ws, prId);
    return { run: record ? toSummary(record, this.deps.now()) : null };
  }

  /** One entry per enabled agent; `last_run` comes only from local `done` runs (CI runs never count). */
  async estimates(ws: string, prId: string): Promise<AgentEstimates> {
    const { store } = this.deps;
    if (!(await store.pullInWorkspace(ws, prId))) throw new NotFoundError('Pull request not found');
    const agents = await store.listEnabledAgents(ws);
    const byAgent = await store.estimates(ws, prId, agents.map((a) => a.id));
    return {
      agents: agents.map((a) => {
        const e = byAgent.get(a.id);
        return {
          agent_id: a.id,
          agent_name: a.name,
          agent_description: a.description,
          last_run: e
            ? { run_id: e.runId, duration_ms: e.durationMs, cost_usd: e.costUsd, summary: e.summary }
            : null,
        };
      }),
    };
  }
}
