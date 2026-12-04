/** Time port, injected so polling is testable without real waiting. */
export interface Clock {
  now(): number;
  /** Resolves after `ms`, or earlier (without rejecting) when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}
