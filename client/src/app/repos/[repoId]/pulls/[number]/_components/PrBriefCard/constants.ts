import type { RiskSeverity } from "@devdigest/shared";

/** Own mapping: the vendored SeverityBadge only knows CRITICAL/WARNING/SUGGESTION.
 *  Icons differ by shape so severity is never colour-only. */
export const RISK_SEVERITY_META: Record<
  RiskSeverity,
  { color: string; bg: string; icon: "AlertOctagon" | "AlertTriangle" | "Info" }
> = {
  high: { color: "var(--crit)", bg: "var(--crit-bg)", icon: "AlertOctagon" },
  medium: { color: "var(--warn)", bg: "var(--warn-bg)", icon: "AlertTriangle" },
  low: { color: "var(--info)", bg: "var(--info-bg)", icon: "Info" },
};

export const SHORT_SHA_LENGTH = 7;
