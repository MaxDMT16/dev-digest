/**
 * Helpers to build a ToolContext in tests.
 *
 *   const { ctx, clock, logs } = makeCtx(api);                 // instant FakeClock, recording logger
 *   const outcome = await tool.run({ repo: 'a/b', pr: 1 }, ctx);
 *   const ctl = new AbortController(); makeCtx(api, { signal: ctl.signal });
 *
 * FakeClock: `now()` is virtual; `sleep(ms)` advances it by ms and resolves immediately
 * (or early without rejecting when the signal is aborted). `clock.sleeps` records every
 * sleep; set `clock.onSleep = () => ctl.abort()` to abort from inside a poll loop.
 */
import type { Clock } from '../../src/ports/clock.js';
import type { Logger } from '../../src/ports/logger.js';
import type { DevDigestApi } from '../../src/ports/devdigest-api.js';
import type { ToolContext } from '../../src/tools/types.js';

export class FakeClock implements Clock {
  private t = 0;
  readonly sleeps: number[] = [];
  onSleep?: (ms: number) => void;

  now(): number {
    return this.t;
  }

  async sleep(ms: number, signal: AbortSignal): Promise<void> {
    this.sleeps.push(ms);
    this.onSleep?.(ms);
    if (signal.aborted) return;
    this.t += ms;
  }
}

export interface LogEntry {
  level: 'error' | 'warn' | 'info' | 'debug';
  msg: string;
  fields?: Record<string, unknown> | undefined;
}

export function recordingLogger(): { log: Logger; logs: LogEntry[] } {
  const logs: LogEntry[] = [];
  const add =
    (level: LogEntry['level']) =>
    (msg: string, fields?: Record<string, unknown>): void => {
      logs.push({ level, msg, fields });
    };
  return { log: { error: add('error'), warn: add('warn'), info: add('info'), debug: add('debug') }, logs };
}

export interface MakeCtxOptions {
  signal?: AbortSignal;
  pollMs?: number;
  reportProgress?: ToolContext['reportProgress'];
}

export function makeCtx(api: DevDigestApi, opts: MakeCtxOptions = {}) {
  const clock = new FakeClock();
  const { log, logs } = recordingLogger();
  const ctx: ToolContext = {
    api,
    log,
    clock,
    signal: opts.signal ?? new AbortController().signal,
    pollMs: opts.pollMs ?? 3000,
    ...(opts.reportProgress ? { reportProgress: opts.reportProgress } : {}),
  };
  return { ctx, clock, logs };
}
