import { reviewPullRequest } from '@devdigest/reviewer-core';
import type { EvalCaseResult, LLMProvider } from '@devdigest/shared';
import { aggregateCost, aggregateRun, newSideRanges, scoreCase } from './scoring.js';
import { classifyCaseError, evalTaskLine } from './helpers.js';
import type { DiffParser, EvalCaseSnapshot, EvalStore } from './types.js';

/**
 * Eval case executor + run runner (SPEC-03, D3). Application ring: narrow deps,
 * no Container. One `completeStructured` call per case (single-pass,
 * `maxRetries: 0`), no callers / repo map / intent / memory / specs.
 */

export interface EvalRunLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/**
 * `runCases` is added to the Pick because the runner loads the frozen case
 * snapshots itself (AC-40): they are the run's inputs, never the live cases.
 */
export type EvalRunnerStore = Pick<
  EvalStore,
  'finishRunCase' | 'completeRun' | 'failRun' | 'setCaseLastResult' | 'runCases'
>;

export interface EvalExecutorDeps {
  store: EvalRunnerStore;
  parseDiff: DiffParser;
  now: () => Date;
  timeoutMs: number;
  log: EvalRunLogger;
}

export interface ExecuteCaseInput {
  snapshot: EvalCaseSnapshot;
  agentConfig: { systemPrompt: string; model: string };
  /** Resolved skill bodies (the caller owns resolution). */
  skillBlocks: string[];
  llm: LLMProvider;
  /** null = single-case run (AC-21). */
  runId?: string | null;
}

const TIMEOUT = Symbol('eval-case-timeout');

async function raceTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(TIMEOUT), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class EvalCaseExecutor {
  constructor(private readonly deps: EvalExecutorDeps) {}

  async executeCase(input: ExecuteCaseInput): Promise<EvalCaseResult> {
    const { snapshot, agentConfig, skillBlocks, llm } = input;
    const { parseDiff, now, timeoutMs } = this.deps;
    const startedAt = now();
    const runId = input.runId ?? null;
    const mustFindTotal = snapshot.expectations.filter((e) => e.kind === 'must_find').length;
    const finish = (): { ran_at: string; duration_ms: number } => {
      const end = now();
      return { ran_at: end.toISOString(), duration_ms: Math.max(0, end.getTime() - startedAt.getTime()) };
    };

    try {
      const { inputs } = snapshot;
      const diff = parseDiff(inputs.diff);
      const outcome = await raceTimeout(
        reviewPullRequest({
          systemPrompt: agentConfig.systemPrompt,
          model: agentConfig.model,
          diff,
          llm,
          strategy: 'single-pass',
          maxRetries: 0,
          skills: skillBlocks,
          projectDocs: inputs.files.length > 0 ? inputs.files.map((f) => ({ path: f.path, content: f.content })) : undefined,
          prDescription: inputs.pr_description || undefined,
          task: evalTaskLine(inputs.pr_title),
        }),
        timeoutMs,
      );
      // `kept` is flagged by object identity in scoreCase: reuse the same objects.
      const kept = outcome.review.findings;
      const returned = [...kept, ...outcome.dropped.map((d) => d.finding)];
      const scored = scoreCase({
        expectations: snapshot.expectations,
        kept,
        returned,
        ranges: newSideRanges(diff),
      });
      return {
        status: scored.status,
        error_reason: null,
        expected_count: scored.expected_count,
        got_count: scored.got_count,
        counts: scored.counts,
        findings: scored.findings,
        cost_usd: outcome.costUsd,
        run_id: runId,
        ...finish(),
      };
    } catch (err) {
      return {
        status: 'error',
        error_reason: classifyCaseError(err, TIMEOUT),
        expected_count: mustFindTotal,
        got_count: null,
        counts: null,
        findings: [],
        cost_usd: null,
        run_id: runId,
        ...finish(),
      };
    }
  }
}

export interface RunRunnerInput {
  runId: string;
  agentConfig: { systemPrompt: string; model: string };
  skillBlocks: string[];
  llm: LLMProvider;
}

export class EvalRunRunner {
  constructor(
    private readonly deps: EvalExecutorDeps,
    private readonly executor: EvalCaseExecutor = new EvalCaseExecutor(deps),
  ) {}

  /** Runs the frozen cases of a run sequentially. Never throws: failures end in `failRun`. */
  async execute(run: RunRunnerInput): Promise<void> {
    const { store, now, log } = this.deps;
    try {
      const rows = [...(await store.runCases(run.runId))].sort((a, b) => a.position - b.position);
      const total = rows.length;
      const results: EvalCaseResult[] = [];
      for (const [i, row] of rows.entries()) {
        const t0 = now().getTime();
        const result: EvalCaseResult = row.snapshot
          ? await this.executor.executeCase({
              snapshot: row.snapshot,
              agentConfig: run.agentConfig,
              skillBlocks: run.skillBlocks,
              llm: run.llm,
              runId: run.runId,
            })
          : {
              status: 'error',
              error_reason: 'invalid_snapshot',
              expected_count: 0,
              got_count: null,
              counts: null,
              findings: [],
              duration_ms: 0,
              cost_usd: null,
              ran_at: now().toISOString(),
              run_id: run.runId,
            };
        await store.finishRunCase(run.runId, row.position, result);
        if (row.caseId) await store.setCaseLastResult(row.caseId, result);
        results.push(result);
        log.info(
          `eval: run=${run.runId} case=${i + 1}/${total} status=${result.status} ms=${now().getTime() - t0}`,
        );
      }
      const cost = aggregateCost(results.map((r) => r.cost_usd));
      await store.completeRun(
        run.runId,
        { metrics: aggregateRun(results), costUsd: cost.usd, costPartial: cost.partial },
        now(),
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log.warn({ runId: run.runId }, 'eval: run failed unexpectedly');
      try {
        await store.failRun(run.runId, reason.slice(0, 300), now());
      } catch {
        log.warn({ runId: run.runId }, 'eval: failRun failed');
      }
    }
  }
}
