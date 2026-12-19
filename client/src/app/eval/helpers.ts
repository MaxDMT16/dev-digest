/* Pure helpers shared by the /eval routes. */

export const METRIC_COLOR = {
  recall: "var(--accent)",
  precision: "var(--ok)",
  citation_accuracy: "var(--warn)",
} as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO timestamp → "2026-05-29 09:14" in the viewer's local time (monospace column). */
export function formatRanAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Non-null values of a trend, oldest first; Sparkline needs at least two points. */
export function sparkValues(values: ReadonlyArray<number | null>): number[] {
  return values.filter((v): v is number => v != null);
}
