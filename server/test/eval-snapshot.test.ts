import { describe, expect, it } from 'vitest';
import type { EvalCase, EvalCaseResult, EvalRunSummary } from '@devdigest/shared';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';
import { EvalService } from '../src/modules/eval/service.js';
import { EvalCaseExecutor, EvalRunRunner, type RunRunnerInput } from '../src/modules/eval/run-executor.js';
import type {
  CreateRunInput,
  EvalAgent,
  EvalRunAggregate,
  EvalStore,
  RunCaseRow,
} from '../src/modules/eval/types.js';
import { diffFor, GatedLLM, reviewOf } from './helpers/eval.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';

/**
 * AC-40 / AC-42: a run executes the inputs frozen at start. Real EvalService and
 * real EvalRunRunner over an in-memory store that, like the real repository,
 * freezes the snapshots by value (the jsonb write) and returns copies on read.
 */

const WS = 'ws-1';
const AGENT_ID = 'agent-1';
const NOW = new Date('2026-12-13T12:00:00.000Z');

const AGENT: EvalAgent = {
  id: AGENT_ID,
  workspaceId: WS,
  name: 'Security Reviewer',
  provider: 'openrouter',
  model: 'm-1',
  systemPrompt: 'Review.',
  version: 3,
};

const originalInputs = () => ({ diff: diffFor('src/a.ts'), files: [], pr_title: 'Original PR', pr_description: 'd' });
const originalExpectations = () => [{ kind: 'must_find' as const, file: 'src/a.ts', start_line: 11, end_line: 11 }];

const makeCase = (id: string): EvalCase => ({
  id,
  agent_id: AGENT_ID,
  name: id,
  draft: false,
  source_finding_id: null,
  inputs: originalInputs(),
  expectations: originalExpectations(),
  last_result: null,
  created_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
});

const notUsed = (name: string) => async (): Promise<never> => {
  throw new Error(`FakeEvalStore.${name} is not used by this test`);
};

class FakeEvalStore implements EvalStore {
  cases: EvalCase[] = [makeCase('case-1'), makeCase('case-2')];
  listConfirmedCasesCalls = 0;
  createRunInputs: CreateRunInput[] = [];
  finished: Array<{ position: number; result: EvalCaseResult }> = [];
  completed: EvalRunAggregate | null = null;
  failed: string | null = null;
  private rowsByRun = new Map<string, RunCaseRow[]>();
  private settle!: () => void;
  /** Resolves when the run ends (completed or failed). */
  readonly settled = new Promise<void>((r) => {
    this.settle = r;
  });

  async getAgent(_ws: string, agentId: string) {
    return agentId === AGENT_ID ? AGENT : undefined;
  }
  async listConfirmedCases() {
    this.listConfirmedCasesCalls += 1;
    return structuredClone(this.cases);
  }
  async activeRun() {
    return undefined;
  }
  async datasetVersion() {
    return 5;
  }
  async createRun(_ws: string, input: CreateRunInput): Promise<EvalRunSummary> {
    this.createRunInputs.push(structuredClone(input));
    // The real repository freezes the snapshots by value (jsonb write).
    this.rowsByRun.set(
      'run-1',
      structuredClone(input.cases).map((c, position) => ({
        position,
        caseId: c.caseId,
        status: 'pending' as const,
        snapshot: c.snapshot,
      })),
    );
    return {
      id: 'run-1',
      agent_id: input.agentId,
      status: 'running',
      started_at: input.startedAt.toISOString(),
      finished_at: null,
      duration_ms: null,
      config_version: input.config.config_version,
      dataset_version: input.datasetVersion,
      provider: input.config.provider,
      model: input.config.model,
      case_count: input.cases.length,
      finished_count: 0,
      passed_count: 0,
      failed_count: 0,
      error_count: 0,
      metrics: { recall: null, precision: null, citation_accuracy: null, invalid_citations: 0, unexpected_findings: 0 },
      cost_usd: null,
      cost_partial: false,
      failure_reason: null,
    };
  }
  async runCases(runId: string): Promise<RunCaseRow[]> {
    // A real read waits for the database: edits made right after start land before it.
    await new Promise<void>((r) => setImmediate(r));
    return structuredClone(this.rowsByRun.get(runId) ?? []);
  }
  async finishRunCase(_runId: string, position: number, result: EvalCaseResult) {
    this.finished.push({ position, result });
  }
  async completeRun(_runId: string, aggregate: EvalRunAggregate) {
    this.completed = aggregate;
    this.settle();
  }
  async failRun(_runId: string, reason: string) {
    this.failed = reason;
    this.settle();
  }
  async setCaseLastResult() {}

  /** Edits and deletes replace objects, never mutate them. */
  async updateCase(_ws: string, _agentId: string, caseId: string, edit: Pick<EvalCase, 'name' | 'inputs' | 'expectations'>) {
    const current = this.cases.find((c) => c.id === caseId);
    if (!current) return undefined;
    const next: EvalCase = { ...current, ...structuredClone(edit) };
    this.cases = this.cases.map((c) => (c.id === caseId ? next : c));
    return next;
  }
  async deleteCase(_ws: string, _agentId: string, caseId: string) {
    const before = this.cases.length;
    this.cases = this.cases.filter((c) => c.id !== caseId);
    return this.cases.length < before;
  }

  listCases = notUsed('listCases');
  getCase = notUsed('getCase');
  getCaseBySourceFinding = notUsed('getCaseBySourceFinding');
  createCase = notUsed('createCase');
  confirmCase = notUsed('confirmCase');
  findingDraftSource = notUsed('findingDraftSource');
  failRunningRuns = notUsed('failRunningRuns');
  getRun = notUsed('getRun');
  listRuns = notUsed('listRuns');
  latestCompletedRuns = notUsed('latestCompletedRuns');
  dashboardAgents = notUsed('dashboardAgents');
  recentRuns = notUsed('recentRuns');
  trend = notUsed('trend');
  skillVersions = notUsed('skillVersions');
}

const warnings: unknown[] = [];
const log = { info: () => {}, warn: (obj: unknown) => void warnings.push(obj) };

const executorDeps = (store: EvalStore) => ({ store, parseDiff: parseUnifiedDiff, now: () => NOW, timeoutMs: 1000, log });

const buildService = (store: FakeEvalStore, llm: ScriptedLLMProvider, runner: { execute(input: RunRunnerInput): Promise<void> }) =>
  new EvalService({
    store,
    skills: { resolve: async () => [] },
    agentPromoter: { promote: notUsed('promote') },
    llm: async () => llm,
    parseDiff: parseUnifiedDiff,
    caseExecutor: new EvalCaseExecutor(executorDeps(store)),
    runner,
    now: () => NOW,
  });

const editAfterStart = async (store: FakeEvalStore) => {
  await store.updateCase(WS, AGENT_ID, 'case-2', {
    name: 'case-2',
    inputs: { ...originalInputs(), pr_title: 'EDITED PR' },
    expectations: [{ kind: 'must_find', file: 'src/a.ts', start_line: 12, end_line: 12 }],
  });
  await store.deleteCase(WS, AGENT_ID, 'case-1');
};

const promptsOf = (llm: ScriptedLLMProvider) => llm.calls.map((c) => c.messages.map((m) => m.content).join('\n'));

const startState = () => [
  { caseId: 'case-1', snapshot: { name: 'case-1', inputs: originalInputs(), expectations: originalExpectations() } },
  { caseId: 'case-2', snapshot: { name: 'case-2', inputs: originalInputs(), expectations: originalExpectations() } },
];

describe('eval run freezes its inputs at start (AC-40, AC-42)', () => {
  it('runs the start-time snapshots after the cases were edited and deleted', async () => {
    warnings.length = 0;
    const store = new FakeEvalStore();
    const llm = new ScriptedLLMProvider(() => reviewOf([{ file: 'src/a.ts', line: 11 }]));
    let captured: RunRunnerInput | undefined;
    const service = buildService(store, llm, {
      execute: async (input) => {
        captured = input;
      },
    });

    await service.startRun(WS, AGENT_ID, log);
    await editAfterStart(store);
    await new EvalRunRunner(executorDeps(store)).execute(captured!);

    // The run stored the cases exactly as they were at start.
    expect(store.createRunInputs[0]?.cases).toEqual(startState());

    // Live cases were read once, at start, never again by the run.
    expect(store.listConfirmedCasesCalls).toBe(1);

    // Both frozen cases were sent to the model, one call each.
    expect(llm.calls).toHaveLength(2);

    // Every prompt carries the title the case had at start.
    expect(promptsOf(llm).every((p) => p.includes('Original PR'))).toBe(true);

    // No prompt leaks the edit made after the start.
    expect(promptsOf(llm).some((p) => p.includes('EDITED PR'))).toBe(false);

    // The edited expectation (line 12) and the deleted case do not change the outcome: both pass.
    expect(store.finished.map((f) => f.result.status)).toEqual(['pass', 'pass']);

    // The run completed with full recall.
    expect(store.completed?.metrics.recall).toBe(1);

    // The run did not fail.
    expect(store.failed).toBeNull();
  });

  it('keeps a run that is already in flight on its snapshots when cases change mid-run', async () => {
    warnings.length = 0;
    const store = new FakeEvalStore();
    const llm = new GatedLLM(() => reviewOf([{ file: 'src/a.ts', line: 11 }]));
    const service = buildService(store, llm, new EvalRunRunner(executorDeps(store)));

    await service.startRun(WS, AGENT_ID, log);
    await editAfterStart(store);
    llm.release();
    await store.settled;

    // The run stored the cases exactly as they were at start.
    expect(store.createRunInputs[0]?.cases).toEqual(startState());

    // Live cases were read once, at start, never again by the run.
    expect(store.listConfirmedCasesCalls).toBe(1);

    // Both frozen cases were sent to the model, including the one deleted mid-run.
    expect(llm.calls).toHaveLength(2);

    // Every prompt carries the title the case had at start.
    expect(promptsOf(llm).every((p) => p.includes('Original PR'))).toBe(true);

    // No prompt leaks the edit made mid-run.
    expect(promptsOf(llm).some((p) => p.includes('EDITED PR'))).toBe(false);

    // Both results pass against the frozen expectations (line 11).
    expect(store.finished.map((f) => f.result.status)).toEqual(['pass', 'pass']);

    // The run completed with full recall.
    expect(store.completed?.metrics.recall).toBe(1);

    // The run did not fail.
    expect(store.failed).toBeNull();

    // The background run never crashed.
    expect(warnings).toEqual([]);
  });
});
