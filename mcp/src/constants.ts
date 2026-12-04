/** Shared limits and defaults (spec: mcp/specs/2026-12-04-devdigest-mcp-server.md, "Constants"). */

export const SERVER_NAME = 'devdigest';
export const SERVER_VERSION = '0.1.0';

export const DEFAULT_API_URL = 'http://127.0.0.1:3001';

/** Max characters of one tool result (compact JSON). */
export const CHARACTER_LIMIT = 25_000;

export const FINDINGS_LIMIT_DEFAULT = 20;
export const FINDINGS_LIMIT_MAX = 100;
export const CONVENTIONS_LIMIT_DEFAULT = 50;

export const MAX_FINDING_MESSAGE_CHARS = 500;
export const MAX_SUMMARY_CHARS = 1000;
export const MAX_AGENT_DESCRIPTION_CHARS = 200;
export const MAX_RUN_ERROR_CHARS = 300;
/** Max names/ids listed inside an error message. */
export const MAX_LISTED_NAMES = 20;

export const POLL_MS_DEFAULT = 3000;
export const POLL_MS_MIN = 250;

export const WAIT_SECONDS_DEFAULT = 600;
export const WAIT_SECONDS_MAX = 1800;

export const HTTP_TIMEOUT_MS = 15_000;
/** `GET /repos/:id/pulls` syncs from GitHub first, so it is slower. */
export const HTTP_TIMEOUT_PULLS_MS = 30_000;

/** Server-side limit of `POST /pulls/:id/review` (server/src/modules/reviews/routes.ts:29). */
export const RATE_LIMIT_FALLBACK_SEC = 60;

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
