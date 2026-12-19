/** Eval pipeline limits (SPEC-03). The module owns its constants; nothing is imported from other modules. */
export const EVAL_MAX_CASES_PER_RUN = 20;
export const EVAL_CASE_TIMEOUT_MS = 120_000;
export const EVAL_PROVIDER_TIMEOUT_MS = 125_000;
/** A metric dropping by at least this many percentage points is a regression (AC-69). */
export const EVAL_REGRESSION_PP = 2;
export const EVAL_DEFAULT_DAYS = 30;
export const EVAL_DASHBOARD_RECENT_RUNS = 20;
export const EVAL_TREND_POINTS = 10;
export const MAX_ERROR_REASON_CHARS = 300;
export const MAX_CASE_NAME_CHARS = 120;
export const EVAL_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const;
export const EVAL_BODY_LIMIT_BYTES = 1_048_576;
/** PR title cap inside the eval task line (mirrors the reviews task line). */
export const MAX_EVAL_PR_TITLE_CHARS = 200;
