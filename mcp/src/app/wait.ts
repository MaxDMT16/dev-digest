import type { RunInfo } from '../domain/types.js';
import { AbortedError, errors } from '../domain/errors.js';
import type { Clock } from '../ports/clock.js';
import type { DevDigestApi } from '../ports/devdigest-api.js';

export type WaitResult =
  /** The run reached a terminal status (`done`, `failed`, `cancelled`). */
  | { state: 'finished'; run: RunInfo }
  /** Still running after `waitSeconds`, or the caller aborted. Not an error. */
  | { state: 'running'; reason: 'timeout' | 'aborted'; run: RunInfo | null };

export interface WaitOptions {
  prId: string;
  runId: string;
  waitSeconds: number;
  pollMs: number;
  /** Called after every poll that found the run still running. */
  onProgress?: (elapsedSeconds: number, totalSeconds: number) => void;
}

export interface WaitDeps {
  api: DevDigestApi;
  clock: Clock;
  signal: AbortSignal;
}

/**
 * Polls `GET /pulls/:id/runs` (the DB row is the source of truth) until the run leaves
 * `running`, `waitSeconds` elapse, or the caller aborts. Throws `run_missing` when the
 * run row is gone. `waitSeconds <= 0` returns immediately without polling.
 */
export async function waitForRun(deps: WaitDeps, opts: WaitOptions): Promise<WaitResult> {
  const { api, clock, signal } = deps;
  const waitMs = opts.waitSeconds * 1000;
  if (waitMs <= 0) return { state: 'running', reason: 'timeout', run: null };
  const start = clock.now();
  let last: RunInfo | null = null;

  for (;;) {
    if (signal.aborted) return { state: 'running', reason: 'aborted', run: last };
    let runs: RunInfo[];
    try {
      runs = await api.listRuns(opts.prId, signal);
    } catch (err) {
      if (err instanceof AbortedError || signal.aborted) return { state: 'running', reason: 'aborted', run: last };
      throw err;
    }
    const run = runs.find((r) => r.runId === opts.runId);
    if (!run) throw errors.runMissing(opts.runId);
    last = run;
    if (run.status !== 'running') return { state: 'finished', run };

    const elapsed = clock.now() - start;
    opts.onProgress?.(Math.round(elapsed / 1000), opts.waitSeconds);
    if (elapsed >= waitMs) return { state: 'running', reason: 'timeout', run };
    await clock.sleep(Math.min(opts.pollMs, waitMs - elapsed), signal);
  }
}
