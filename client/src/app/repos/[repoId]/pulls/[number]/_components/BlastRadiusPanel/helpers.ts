import type { BlastRadius, DownstreamImpact } from "@devdigest/shared";

export interface BlastTotals {
  symbols: number;
  callers: number;
  endpoints: number;
  crons: number;
}

/** Callers beyond the ones the server returned (the server already caps the list). */
export function hiddenCallers(d: DownstreamImpact): number {
  return Math.max(0, (d.callers_total ?? d.callers.length) - d.callers.length);
}

export function callerTotal(d: DownstreamImpact): number {
  return d.callers_total ?? d.callers.length;
}

export function summarize(blast: BlastRadius): BlastTotals {
  const endpoints = new Set<string>();
  const crons = new Set<string>();
  let callers = 0;
  for (const d of blast.downstream) {
    callers += callerTotal(d);
    d.endpoints_affected.forEach((e) => endpoints.add(e));
    d.crons_affected.forEach((c) => crons.add(c));
  }
  return { symbols: blast.changed_symbols.length, callers, endpoints: endpoints.size, crons: crons.size };
}

const CALLABLE_KINDS = new Set(["function", "method"]);

/** Display name of a changed symbol: callables render as `name()`; variables/classes stay bare. */
export function symbolLabel(name: string, kind: string | undefined): string {
  return kind && CALLABLE_KINDS.has(kind) && !name.endsWith(")") ? `${name}()` : name;
}
