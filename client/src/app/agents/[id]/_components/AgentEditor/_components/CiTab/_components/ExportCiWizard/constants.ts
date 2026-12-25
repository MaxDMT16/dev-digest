import type { CiTrigger } from "@devdigest/shared";

/** Debounce of the server preview after an edit (AC-23). */
export const PREVIEW_DEBOUNCE_MS = 400;

/** "Need help?" link target on the Install step. */
export const CI_DOCS_URL = "https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions";

export const STEP_KEYS = ["target", "preview", "configure", "install"] as const;

/** Every PR event the generated workflow can trigger on, in display order. */
export const ALL_TRIGGERS: readonly CiTrigger[] = ["opened", "synchronize", "reopened"];
