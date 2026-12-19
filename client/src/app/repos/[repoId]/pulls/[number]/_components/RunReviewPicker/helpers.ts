/** Duration hint for a picker row: "~6s", or "—" when no earlier run gives one (AC-80). */
export function estimateLabel(durationMs: number | null | undefined): string {
  if (durationMs == null || Number.isNaN(durationMs) || durationMs < 0) return "—";
  return `~${Math.max(1, Math.round(durationMs / 1000))}s`;
}
