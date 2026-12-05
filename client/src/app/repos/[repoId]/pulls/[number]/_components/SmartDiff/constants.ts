import type { SmartDiffRole } from "@devdigest/shared";

/** i18n key (under prReview.smartDiff) for each role; exhaustive over all roles. */
export const ROLE_LABEL_KEY = {
  core: "coreLabel",
  tests: "testsLabel",
  wiring: "wiringLabel",
  docs: "docsLabel",
  boilerplate: "boilerplateLabel",
} as const satisfies Record<SmartDiffRole, string>;

export const ALL_ROLES = Object.keys(ROLE_LABEL_KEY) as SmartDiffRole[];

/** Groups that start collapsed (low review value). */
export const DEFAULT_COLLAPSED_ROLES: readonly SmartDiffRole[] = ["docs", "boilerplate"];

/** Accent colour per role (theme tokens; docs has no token, so a fixed violet). */
export const ROLE_COLOR = {
  core: "var(--accent)",
  tests: "var(--ok)",
  wiring: "var(--warn)",
  docs: "#a78bfa",
  boilerplate: "var(--info)",
} as const satisfies Record<SmartDiffRole, string>;
