import { CI_SYNC_INTERVAL_MS } from '@devdigest/shared';

export interface CheckTiming {
  /** Latest `last_checked_at` over the repository's installations. */
  lastCheckedAt: Date | null;
  /** Host-wide rate-limit backoff (in memory). */
  backoffUntil: Date | null;
  force: boolean;
}

/**
 * Earliest moment a repository may be checked. A rate-limit backoff beats `force`
 * (AC-77: no request until the reset); otherwise `force` means now, and the
 * normal interval is 60 s per repository (AC-115).
 */
export function nextAllowed(now: Date, s: CheckTiming): Date {
  if (s.backoffUntil && s.backoffUntil.getTime() > now.getTime()) return s.backoffUntil;
  if (s.force || !s.lastCheckedAt) return now;
  return new Date(s.lastCheckedAt.getTime() + CI_SYNC_INTERVAL_MS);
}

export function isDue(now: Date, s: CheckTiming): boolean {
  return nextAllowed(now, s).getTime() <= now.getTime();
}
