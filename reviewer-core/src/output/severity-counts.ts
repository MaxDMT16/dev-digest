import type { Finding, Severity } from '@devdigest/shared';

/** Count findings per severity; every severity key is present (0 when absent). */
export function countBySeverity(
  findings: ReadonlyArray<Pick<Finding, 'severity'>>,
): Record<Severity, number> {
  const counts: Record<Severity, number> = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };
  for (const f of findings) counts[f.severity] += 1;
  return counts;
}
