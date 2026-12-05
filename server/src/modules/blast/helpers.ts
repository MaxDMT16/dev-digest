import type { BlastRadius, DownstreamImpact } from '@devdigest/shared';

/**
 * Pure mapping of a flat repo-intel blast result into the grouped `BlastRadius`
 * contract. The input type is LOCAL and structural (compatible with the facade's
 * `BlastResult`), so this module has no dependency on repo-intel types.
 */

export type BlastDegradedReasonInput =
  | 'flag_off'
  | 'index_failed'
  | 'index_partial'
  | 'repo_too_large'
  | 'no_data';

export interface BlastInputSymbol {
  file: string;
  name: string;
  kind: string;
  line?: number;
  endLine?: number;
}

export interface BlastInputCaller {
  /** File of the caller. */
  file: string;
  /** Enclosing symbol of the reference (caller name). */
  symbol: string;
  /** Changed symbol reached by this caller. */
  viaSymbol: string;
  /** File declaring the changed symbol (falls back to the symbol's own file when absent). */
  viaFile?: string;
  line: number;
  /** file_rank of the caller file (0 when unranked). */
  rank: number;
}

export interface BlastInputSecondHop {
  /** File of the hop-1 caller (its enclosing symbol is `viaSymbol`). */
  viaFile: string;
  viaSymbol: string;
  file: string;
  line: number;
}

export interface BlastInput {
  changedSymbols: BlastInputSymbol[];
  callers: BlastInputCaller[];
  secondHop?: BlastInputSecondHop[];
  factsByFile?: Record<string, { endpoints: string[]; crons: string[] }>;
  degraded?: boolean;
  reason?: BlastDegradedReasonInput;
  indexedSha?: string;
}

export interface BuildBlastOptions {
  refSha: string | null;
  maxCallersPerSymbol: number;
}

interface SymbolEntry {
  impact: DownstreamImpact;
  file: string;
  maxRank: number;
  total: number;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function buildBlastRadius(input: BlastInput, opts: BuildBlastOptions): BlastRadius {
  const facts = input.factsByFile ?? {};
  const secondHop = input.secondHop ?? [];
  const entries: SymbolEntry[] = [];
  const allEndpoints = new Set<string>();
  const allCrons = new Set<string>();

  for (const sym of input.changedSymbols) {
    // Group: callers reaching this symbol; declaring file must match, and never the declaring file itself.
    const mine = input.callers
      .filter(
        (c) =>
          c.viaSymbol === sym.name &&
          (c.viaFile ?? sym.file) === sym.file &&
          c.file !== sym.file,
      )
      .sort((a, b) => b.rank - a.rank || byText(a.file, b.file) || a.line - b.line);

    // Dedup (file, name, viaSymbol): sorted, so the first row is the best-ranked / earliest one.
    const seen = new Set<string>();
    const unique: BlastInputCaller[] = [];
    for (const c of mine) {
      const key = `${c.file}\u0000${c.symbol}\u0000${c.viaSymbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(c);
    }

    // Endpoints/crons: facts of every hop-1 file (before the cap) + hop-2 files reached through them.
    const hop1 = new Set(unique.map((c) => c.file));
    const reach = new Set<string>(hop1);
    const hop1Keys = new Set(unique.map((c) => `${c.file}\u0000${c.symbol}`));
    for (const h of secondHop) {
      if (hop1Keys.has(`${h.viaFile}\u0000${h.viaSymbol}`)) reach.add(h.file);
    }
    const endpoints = new Set<string>();
    const crons = new Set<string>();
    for (const f of reach) {
      for (const e of facts[f]?.endpoints ?? []) endpoints.add(e);
      for (const c of facts[f]?.crons ?? []) crons.add(c);
    }
    for (const e of endpoints) allEndpoints.add(e);
    for (const c of crons) allCrons.add(c);

    entries.push({
      file: sym.file,
      maxRank: unique.length > 0 ? unique[0]!.rank : 0,
      total: unique.length,
      impact: {
        symbol: sym.name,
        file: sym.file,
        kind: sym.kind,
        callers: unique
          .slice(0, opts.maxCallersPerSymbol)
          .map((c) => ({ name: c.symbol, file: c.file, line: c.line })),
        endpoints_affected: [...endpoints].sort(byText),
        crons_affected: [...crons].sort(byText),
        callers_total: unique.length,
      },
    });
  }

  // D13: max caller rank DESC, callers_total DESC, name ASC, file ASC.
  entries.sort(
    (a, b) =>
      b.maxRank - a.maxRank ||
      b.total - a.total ||
      byText(a.impact.symbol, b.impact.symbol) ||
      byText(a.file, b.file),
  );

  const totalCallers = entries.reduce((n, e) => n + e.total, 0);
  const summary = [
    plural(entries.length, 'changed symbol', 'changed symbols'),
    plural(totalCallers, 'caller', 'callers'),
    plural(allEndpoints.size, 'endpoint', 'endpoints'),
    `${allCrons.size} cron/job`,
  ].join(' · ');

  return {
    changed_symbols: entries.map((e) => ({
      name: e.impact.symbol,
      file: e.file,
      kind: e.impact.kind ?? '',
    })),
    downstream: entries.filter((e) => e.total > 0).map((e) => e.impact),
    summary,
    degraded: input.degraded,
    reason: input.reason,
    ref_sha: opts.refSha,
  };
}
