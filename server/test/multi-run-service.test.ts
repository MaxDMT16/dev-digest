import { describe, it, expect } from 'vitest';
import { NotFoundError, ValidationError } from '../src/platform/errors.js';
import { MultiRunActiveError, MultiRunService } from '../src/modules/reviews/multi-run-service.js';
import type {
  AgentEstimateRow,
  AgentRef,
  CreateMultiRunResult,
  MultiRunAgentRecord,
  MultiRunPull,
  MultiRunRecord,
  MultiRunStore,
  RunLauncher,
} from '../src/modules/reviews/multi-run-types.js';

const WS = 'ws-1';
const PR = 'pr-1';
const NOW = new Date('2026-12-19T10:00:30.000Z');
const RAN_AT = new Date('2026-12-19T10:00:00.000Z');

const PULL: MultiRunPull = {
  id: PR, number: 7, title: 'Add limiter', repoId: 'repo-1', repoFullName: 'acme/widgets', headSha: 'sha',
};
const agent = (id: string, name: string): AgentRef => ({
  id, name, description: `${name} desc`, provider: 'openai', model: 'm',
});
const AGENTS = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id) => agent(id, `Agent ${id}`));

function agentRecord(over: Partial<MultiRunAgentRecord>): MultiRunAgentRecord {
  return {
    runId: 'r1', agentId: 'a1', agentName: 'Agent a1', agentDescription: 'd', status: 'done', error: null,
    ranAt: RAN_AT, durationMs: 1000, costUsd: 0.01, score: 90, verdict: null, summary: 's',
    findingsCount: 0, reviewId: null, findings: [], ...over,
  };
}

class FakeStore implements MultiRunStore {
  pull: MultiRunPull | null = PULL;
  enabled: AgentRef[] = AGENTS;
  createResult: CreateMultiRunResult | null = null;
  record: MultiRunRecord | null = null;
  estimateRows = new Map<string, AgentEstimateRow>();
  createCalls: AgentRef[][] = [];
  recentLimit: number | null = null;
  async pullInWorkspace(ws: string, prId: string) {
    return ws === WS && prId === PR ? this.pull : null;
  }
  async listEnabledAgents() { return this.enabled; }
  async createMultiRun(_ws: string, _pr: string, agents: AgentRef[]): Promise<CreateMultiRunResult> {
    this.createCalls.push(agents);
    return (
      this.createResult ?? {
        kind: 'created', id: 'm1',
        runs: agents.map((a, i) => ({ runId: `run-${i}`, agentId: a.id, agentName: a.name })),
      }
    );
  }
  async getMultiRun(ws: string, id: string) { return ws === WS && id === 'm1' ? this.record : null; }
  async listRecent(_ws: string, limit: number) {
    this.recentLimit = limit;
    return this.record ? [this.record] : [];
  }
  async latestForPull() { return this.record; }
  async estimates() { return this.estimateRows; }
}

class FakeLauncher implements RunLauncher {
  calls: { ws: string; prId: string; runs: { runId: string; agentId: string }[] }[] = [];
  launch(ws: string, prId: string, runs: { runId: string; agentId: string }[]) {
    this.calls.push({ ws, prId, runs });
  }
}

function setup() {
  const store = new FakeStore();
  const launcher = new FakeLauncher();
  const service = new MultiRunService({ store, launcher, now: () => NOW });
  return { store, launcher, service };
}

describe('MultiRunService.start', () => {
  // AC-3: a count outside 2..5 is rejected naming the range; nothing is created or launched.
  it.each([[['a1']], [['a1', 'a2', 'a3', 'a4', 'a5', 'a6']]])('rejects %j with the allowed range', async (ids) => {
    const { store, launcher, service } = setup();
    const err = await service.start(WS, PR, ids).catch((e) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('A multi-agent run needs 2 to 5 agents');
    expect(err.details).toEqual({ reason: 'agent_count', min: 2, max: 5, received: ids.length });
    expect(store.createCalls).toHaveLength(0);
    expect(launcher.calls).toHaveLength(0);
  });

  // AC-4: unknown (incl. disabled/foreign) and duplicate ids are named.
  it('rejects unknown and duplicate ids by name', async () => {
    const { store, launcher, service } = setup();
    const err = await service.start(WS, PR, ['a1', 'a1', 'nope']).catch((e) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toContain('nope');
    expect(err.message).toContain('a1');
    expect(err.details).toMatchObject({
      reason: 'invalid_agents', unknown_agent_ids: ['nope'], duplicate_agent_ids: ['a1'],
    });
    expect(store.createCalls).toHaveLength(0);
    expect(launcher.calls).toHaveLength(0);
  });

  // AC-5: a pull outside the workspace is a 404 before any validation.
  it('throws NotFoundError for a missing pull', async () => {
    const { store, launcher, service } = setup();
    store.pull = null;
    await expect(service.start(WS, PR, ['a1', 'a2'])).rejects.toBeInstanceOf(NotFoundError);
    expect(launcher.calls).toHaveLength(0);
  });

  // AC-6, AC-9: an active run gives a 409 with the domain code and the active id; no launch.
  it('throws MultiRunActiveError (409) with the domain code and active id', async () => {
    const { store, launcher, service } = setup();
    store.createResult = { kind: 'active', activeId: 'm-active' };
    const err = await service.start(WS, PR, ['a1', 'a2']).catch((e) => e);
    expect(err).toBeInstanceOf(MultiRunActiveError);
    expect(err.statusCode).toBe(409);
    expect(err.code).toBe('multi_agent_run_active');
    expect(err.details).toEqual({ active_multi_agent_run_id: 'm-active' });
    expect(launcher.calls).toHaveLength(0);
  });

  // AC-1: a valid selection creates once, launches once with all runs, returns ids and names in request order.
  it('creates, launches once with all runs and returns the ids', async () => {
    const { store, launcher, service } = setup();
    const res = await service.start(WS, PR, ['a2', 'a1', 'a3']);
    expect(store.createCalls).toHaveLength(1);
    expect(store.createCalls[0]!.map((a) => a.id)).toEqual(['a2', 'a1', 'a3']);
    expect(launcher.calls).toEqual([
      {
        ws: WS, prId: PR,
        runs: [
          { runId: 'run-0', agentId: 'a2' },
          { runId: 'run-1', agentId: 'a1' },
          { runId: 'run-2', agentId: 'a3' },
        ],
      },
    ]);
    expect(res).toEqual({
      multi_agent_run_id: 'm1',
      runs: [
        { run_id: 'run-0', agent_id: 'a2', agent_name: 'Agent a2' },
        { run_id: 'run-1', agent_id: 'a1', agent_name: 'Agent a1' },
        { run_id: 'run-2', agent_id: 'a3', agent_name: 'Agent a3' },
      ],
    });
  });
});

describe('MultiRunService reads', () => {
  const record = (): MultiRunRecord => ({
    id: 'm1', ranAt: RAN_AT, pull: PULL,
    agents: [
      agentRecord({ runId: 'r2', agentId: 'a2', agentName: 'Bravo', status: 'running', durationMs: null, costUsd: null }),
      agentRecord({ runId: 'r1', agentId: 'a1', agentName: 'Alpha' }),
    ],
  });

  // AC-18: detail carries agents (name order), totals and groups.
  it('maps a record to the detail with agents ordered by name', async () => {
    const { store, service } = setup();
    store.record = record();
    const d = await service.get(WS, 'm1');
    expect(d.id).toBe('m1');
    expect(d.status).toBe('running');
    expect(d.agents.map((a) => a.agent_name)).toEqual(['Alpha', 'Bravo']);
    expect(d.groups).toEqual([]);
    expect(d.totals.duration_in_progress).toBe(true);
    expect(d.totals.duration_ms).toBe(30_000);
  });

  // AC-23: not found / other workspace is 404.
  it('throws NotFoundError for an unknown run or another workspace', async () => {
    const { store, service } = setup();
    store.record = record();
    await expect(service.get(WS, 'zzz')).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.get('ws-other', 'm1')).rejects.toBeInstanceOf(NotFoundError);
  });

  // AC-21: recent asks the store for 10 and returns summaries.
  it('lists recent summaries with limit 10', async () => {
    const { store, service } = setup();
    store.record = record();
    const list = await service.recent(WS);
    expect(store.recentLimit).toBe(10);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).not.toHaveProperty('groups');
  });

  // AC-22: latest returns the run or null; a missing pull is 404.
  it('returns latest run, null when none, 404 for a missing pull', async () => {
    const { store, service } = setup();
    expect((await service.latest(WS, PR)).run).toBeNull();
    store.record = record();
    expect((await service.latest(WS, PR)).run?.id).toBe('m1');
    await expect(service.latest(WS, 'other-pr')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('MultiRunService.estimates', () => {
  // AC-28: one entry per enabled agent from stored rows only.
  // AC-93/94: the store (source='local' only) returns nothing for a CI-only agent, so last_run is null.
  it('gives one entry per enabled agent; an agent with only CI runs has last_run null', async () => {
    const { store, service } = setup();
    store.enabled = [agent('a1', 'Alpha'), agent('a2', 'CI only')];
    store.estimateRows = new Map([
      ['a1', { runId: 'r1', durationMs: 4200, costUsd: null, summary: 'ok' }],
    ]);
    const res = await service.estimates(WS, PR);
    expect(res.agents).toEqual([
      {
        agent_id: 'a1', agent_name: 'Alpha', agent_description: 'Alpha desc',
        last_run: { run_id: 'r1', duration_ms: 4200, cost_usd: null, summary: 'ok' },
      },
      { agent_id: 'a2', agent_name: 'CI only', agent_description: 'CI only desc', last_run: null },
    ]);
  });

  it('throws NotFoundError for a missing pull', async () => {
    const { service } = setup();
    await expect(service.estimates(WS, 'other-pr')).rejects.toBeInstanceOf(NotFoundError);
  });
});
