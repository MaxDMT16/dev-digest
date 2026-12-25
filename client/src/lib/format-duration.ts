/** Duration display for multi-agent screens: "8.2s"; unknown is "—", never "0s". */

const DASH = "—";

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || Number.isNaN(ms) || ms < 0) return DASH;
  return `${(ms / 1000).toFixed(1)}s`;
}
