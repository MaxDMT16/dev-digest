/** Default and maximum page size of `GET /ci/runs`. */
export const DEFAULT_RUNS_LIMIT = 100;

/** Workflow runs requested per installation and sync pass. */
export const WORKFLOW_RUNS_PER_PAGE = 100;

/** Retry delay after GitHub was unreachable. */
export const UNAVAILABLE_RETRY_MS = 60_000;

/** Source tag written on `agent_runs` / `ci_runs` created from CI artifacts. */
export const CI_SOURCE = 'ci' as const;

/** Provider recorded on CI agent runs (A1: only OpenRouter agents can be exported). */
export const CI_PROVIDER = 'openrouter' as const;
