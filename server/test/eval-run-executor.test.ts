import { describe, expect, it } from 'vitest';
import type { EvalCaseResult, Finding, Review } from '@devdigest/shared';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';
import { EvalCaseExecutor, EvalRunRunner, type EvalRunnerStore } from '../src/modules/eval/run-executor.js';
import type { EvalCaseSnapshot, EvalRunAggregate, RunCaseRow } from '../src/modules/eval/types.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';

const DIFF = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n a\n+b\n c\n';

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  severity: 'WARNING',
  category: 'bug',
  title: 'T',
  file: 'src/a.ts',
  start_line: 2,
  end_line: 2,
  rationale: 'r',
  confidence: 0.9,
  ...over,
});
const review = (findings: Finding[]): Review => ({ verdict: 'comment', summary: 's', score: 80, findings });

const snap = (over: Partial<EvalCaseSnapshot> = {}): EvalCaseSnapshot => ({
  name: 'c',
  inputs: { diff: DIFF, files: [{ path: 'docs/guide.md', content: 'GUIDE-BODY' }], pr_title: 'My PR', pr_description: 'desc' },
  expectations: [{ kind: 'must_find', file: 'src/a.ts', start_line: 2 }],
  ...over,
});

const clock = () => {
  let t = 1_000;
  return () => new Date((t += 5));
};

class FakeStore implements EvalRunnerStore {
  finished: Array<{ position: number; result: EvalCaseResult; finishedCount: number }> = [];
  lastResults = new Map<string, EvalCaseResult>();
  completed: EvalRunAggregate | null = null;
  failed: string | null = null;
  constructor(private rows: RunCaseRow[]) {}
  async runCases() {
    return this.rows;
  }
  async finishRunCase(_runId: string, position: number, result: EvalCaseResult) {
    this.finished.push({ position, result, finishedCount: this.finished.length + 1 });
  }
  async completeRun(_id: string, agg: EvalRunAggregate) {
    this.completed = agg;
  }
  async failRun(_id: string, reason: string) {
    this.failed = reason;
  }
  async setCaseLastResult(caseId: string, result: EvalCaseResult) {
    this.lastResults.set(caseId, result);
  }
}

const rowsOf = (n: number, snapshot = snap()): RunCaseRow[] =>
  Array.from({ length: n }, (_, i) => ({ position: i, caseId: `case-${i}`, status: 'pending' as const, snapshot }));

const log = { info: () => {}, warn: () => {} };
const deps = (store: EvalRunnerStore, timeoutMs = 1000) => ({
  store,
  parseDiff: parseUnifiedDiff,
  now: clock(),
  timeoutMs,
  log,
});
const agentConfig = { systemPrompt: 'SYS', model: 'm' };

describe('EvalCaseExecutor', () => {
  it('makes one call with maxRetries 0 and no callers/repo-map/intent/memory sections (AC-42)', async () => {
    const llm = new ScriptedLLMProvider(() => review([finding()]));
    const ex = new EvalCaseExecutor(deps(new FakeStore([])));
    const res = await ex.executeCase({ snapshot: snap(), agentConfig, skillBlocks: [], llm });

    // Exactly one provider call, no retry budget.
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.maxRetries).toBe(0);
    const text = llm.calls[0]!.messages.map((m) => m.content).join('\n');
    // Case file is fenced as untrusted project context; absent sections stay absent.
    expect(text).toContain('<untrusted source="docs/guide.md">');
    expect(text).toContain('GUIDE-BODY');
    expect(text).not.toMatch(/## (Callers|Repo map|Repository map|Intent|Memory)/i);
    expect(res.status).toBe('pass');
    expect(res.cost_usd).toBe(0.001);
    expect(res.run_id).toBeNull();
  });

  it('maps invalid model output to error/invalid_output with counts null (AC-47)', async () => {
    const llm = new ScriptedLLMProvider(() => new Error('Structured output failed schema validation'));
    const res = await new EvalCaseExecutor(deps(new FakeStore([]))).executeCase({
      snapshot: snap(),
      agentConfig,
      skillBlocks: [],
      llm,
    });
    expect(res.status).toBe('error');
    expect(res.error_reason).toBe('invalid_output');
    expect(res.counts).toBeNull();
    expect(res.got_count).toBeNull();
    expect(res.cost_usd).toBeNull();
  });

  it('times out a hanging provider (AC-47)', async () => {
    const llm = new ScriptedLLMProvider(() => 'hang');
    const res = await new EvalCaseExecutor(deps(new FakeStore([]), 20)).executeCase({
      snapshot: snap(),
      agentConfig,
      skillBlocks: [],
      llm,
    });
    expect(res.status).toBe('error');
    expect(res.error_reason).toBe('timeout');
  });

  it('flags a grounding-dropped finding kept=false and counts it as an invalid citation (AC-85)', async () => {
    const llm = new ScriptedLLMProvider(() => review([finding(), finding({ id: 'f2', start_line: 99, end_line: 99 })]));
    const res = await new EvalCaseExecutor(deps(new FakeStore([]))).executeCase({
      snapshot: snap(),
      agentConfig,
      skillBlocks: [],
      llm,
    });
    expect(res.findings.map((f) => f.kept)).toEqual([true, false]);
    expect(res.counts?.invalid_citations).toBe(1);
    expect(res.got_count).toBe(1);
  });
});

describe('EvalRunRunner', () => {
  it('continues after a throwing case, no retry, finished_count per case, last_result written (AC-31, AC-41, AC-49, AC-56)', async () => {
    const store = new FakeStore(rowsOf(3));
    const llm = new ScriptedLLMProvider((_r, i) => (i === 1 ? new Error('boom') : review([finding()])));
    await new EvalRunRunner(deps(store)).execute({ runId: 'r1', agentConfig, skillBlocks: [], llm });

    // Case 2 threw once; case 3 still ran; three calls total, none repeated.
    expect(llm.calls).toHaveLength(3);
    expect(store.finished.map((f) => f.finishedCount)).toEqual([1, 2, 3]);
    expect(store.finished.map((f) => f.result.status)).toEqual(['pass', 'error', 'pass']);
    expect(store.finished[1]?.result.error_reason).toBe('provider_error: boom');
    expect(store.finished[0]?.result.run_id).toBe('r1');
    expect([...store.lastResults.keys()]).toEqual(['case-0', 'case-1', 'case-2']);
    expect(store.lastResults.get('case-1')?.status).toBe('error');
  });

  it('skips last_result for a case that no longer has a case_id (AC-56)', async () => {
    const rows = rowsOf(2);
    rows[0] = { ...rows[0]!, caseId: null };
    const store = new FakeStore(rows);
    const llm = new ScriptedLLMProvider(() => review([finding()]));
    await new EvalRunRunner(deps(store)).execute({ runId: 'r', agentConfig, skillBlocks: [], llm });
    expect([...store.lastResults.keys()]).toEqual(['case-1']);
    expect(store.finished).toHaveLength(2);
  });

  it('completes with aggregated metrics and summed cost (AC-48, AC-50)', async () => {
    const store = new FakeStore(rowsOf(2));
    const llm = new ScriptedLLMProvider(() => review([finding()]), { costUsd: 0.25 });
    await new EvalRunRunner(deps(store)).execute({ runId: 'r', agentConfig, skillBlocks: [], llm });
    expect(store.failed).toBeNull();
    expect(store.completed?.metrics).toMatchObject({ recall: 1, precision: 1, citation_accuracy: 1 });
    expect(store.completed?.costUsd).toBeCloseTo(0.5);
    expect(store.completed?.costPartial).toBe(false);
  });

  it('marks cost partial when some cases have unknown cost (AC-50)', async () => {
    const store = new FakeStore(rowsOf(3));
    const llm = new ScriptedLLMProvider(() => review([finding()]), { costUsd: (i) => (i === 1 ? null : 0.1) });
    await new EvalRunRunner(deps(store)).execute({ runId: 'r', agentConfig, skillBlocks: [], llm });
    expect(store.completed?.costUsd).toBeCloseTo(0.2);
    expect(store.completed?.costPartial).toBe(true);
  });

  it('completes (not fails) with null metrics and null cost when every case errors (AC-48)', async () => {
    const store = new FakeStore(rowsOf(2));
    const llm = new ScriptedLLMProvider(() => new Error('down'));
    await new EvalRunRunner(deps(store)).execute({ runId: 'r', agentConfig, skillBlocks: [], llm });
    expect(store.failed).toBeNull();
    expect(store.completed).toEqual({
      metrics: { recall: null, precision: null, citation_accuracy: null, invalid_citations: 0, unexpected_findings: 0 },
      costUsd: null,
      costPartial: false,
    });
  });

  it('fails the run when the store throws unexpectedly', async () => {
    const store = new FakeStore(rowsOf(1));
    store.finishRunCase = async () => {
      throw new Error('db gone');
    };
    const llm = new ScriptedLLMProvider(() => review([finding()]));
    await new EvalRunRunner(deps(store)).execute({ runId: 'r', agentConfig, skillBlocks: [], llm });
    expect(store.failed).toBe('db gone');
    expect(store.completed).toBeNull();
  });
});
