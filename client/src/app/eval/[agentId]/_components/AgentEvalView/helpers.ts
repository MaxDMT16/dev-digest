import type { EvalRunSummary } from "@devdigest/shared";

/** Runs that can feed the trend chart: completed, all three metrics known. Oldest first. */
export function chartRuns(runs: ReadonlyArray<EvalRunSummary>): EvalRunSummary[] {
  return runs
    .filter(
      (r) =>
        r.status === "completed" &&
        r.metrics.recall != null &&
        r.metrics.precision != null &&
        r.metrics.citation_accuracy != null,
    )
    .reverse();
}

/** Selected run ids → [older, newer] by start time (Compare always reads old → new). */
export function orderForCompare(ids: ReadonlyArray<string>, runs: ReadonlyArray<EvalRunSummary>): [string, string] | null {
  if (ids.length !== 2) return null;
  const at = (id: string) => new Date(runs.find((r) => r.id === id)?.started_at ?? 0).getTime();
  const [a, b] = ids as [string, string];
  return at(a) <= at(b) ? [a, b] : [b, a];
}

/** Toggle a run in the selection; a third selection is refused (at most 2). */
export function toggleSelection(ids: ReadonlyArray<string>, id: string): string[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return ids.length >= 2 ? [...ids] : [...ids, id];
}
