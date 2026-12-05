import { MAX_LISTED_NAMES, MAX_RUN_ERROR_CHARS, RATE_LIMIT_FALLBACK_SEC } from '../constants.js';

/**
 * Error catalogue (spec "Error catalogue"). Every model-visible failure is a `ToolError`
 * whose `message` ends with a concrete next step (`next`).
 */

export type ToolErrorCode =
  | 'api_unreachable'
  | 'api_timeout'
  | 'forbidden_host'
  | 'repo_not_found'
  | 'pr_not_found'
  | 'agent_not_found'
  | 'agent_ambiguous'
  | 'no_review'
  | 'run_failed'
  | 'run_missing'
  | 'rate_limited'
  | 'api_validation'
  | 'api_server_error'
  | 'contract_mismatch'
  | 'invalid_arguments'
  | 'internal';

export class ToolError extends Error {
  readonly code: ToolErrorCode;
  /** The next-step sentence (also the tail of `message`). */
  readonly next: string;
  /** Extra structured data for logs/tests, e.g. `retryAfterSec`. Never shown to the model. */
  readonly meta: Readonly<Record<string, unknown>>;

  constructor(code: ToolErrorCode, body: string, next: string, meta: Record<string, unknown> = {}) {
    super(`${body} ${next}`);
    this.name = 'ToolError';
    this.code = code;
    this.next = next;
    this.meta = meta;
  }
}

/** Thrown by the adapter when the caller (MCP client) aborted the request. Not model-visible. */
export class AbortedError extends Error {
  constructor() {
    super('Request aborted by the caller');
    this.name = 'AbortedError';
  }
}

const cap = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const list = (items: readonly string[]): string => {
  if (items.length === 0) return '(none)';
  const shown = items.slice(0, MAX_LISTED_NAMES).join(', ');
  return items.length > MAX_LISTED_NAMES ? `${shown}, … (${items.length} total)` : shown;
};

export const errors = {
  apiUnreachable: (url: string) =>
    new ToolError(
      'api_unreachable',
      `DevDigest API not reachable at ${url}.`,
      'Start it with ./scripts/dev.sh in the DevDigest repo (or set DEVDIGEST_API_URL), then retry.',
    ),
  apiTimeout: (url: string, method: string, path: string, seconds: number) =>
    new ToolError(
      'api_timeout',
      `DevDigest API at ${url} did not answer ${method} ${path} within ${seconds}s.`,
      'Check the API terminal and retry.',
    ),
  forbiddenHost: (host: string) =>
    new ToolError(
      'forbidden_host',
      `DevDigest API rejected host '${host}'.`,
      'Use http://127.0.0.1:3001 or add the hostname to API_ALLOWED_HOSTS in the server env.',
    ),
  repoNotFound: (repo: string, known: readonly string[]) =>
    new ToolError(
      'repo_not_found',
      `Repository '${repo}' is not added to DevDigest.`,
      `Add it in the DevDigest web app (Repos → Add). Known repos: ${list(known)}.`,
    ),
  prNotFound: (pr: number, repo: string) =>
    new ToolError(
      'pr_not_found',
      `PR #${pr} not found for ${repo}.`,
      'DevDigest syncs open and recently closed PRs from GitHub: check the number and that a GitHub token is set in DevDigest Settings, then retry.',
    ),
  /** A 404 from the API for a PR id we just resolved; tools may re-throw `prNotFound` with names. */
  prGone: () =>
    new ToolError(
      'pr_not_found',
      'PR not found in DevDigest.',
      'DevDigest syncs open and recently closed PRs from GitHub: check the number and that a GitHub token is set in DevDigest Settings, then retry.',
    ),
  agentNotFound: (agent: string, names: readonly string[]) =>
    new ToolError('agent_not_found', `Agent '${agent}' not found;`, `call list_agents (available: ${list(names)}).`),
  agentAmbiguous: (agent: string, matches: readonly { id: string; name: string }[]) =>
    new ToolError(
      'agent_ambiguous',
      `Agent name '${agent}' matches ${matches.length} agents;`,
      `pass one id: ${list(matches.map((m) => `${m.id} (${m.name})`))}.`,
    ),
  noReview: (repo: string, pr: number) =>
    new ToolError(
      'no_review',
      `No review for ${repo}#${pr} yet;`,
      'call run_agent_on_pr(repo, pr, agent) (see list_agents).',
    ),
  runFailed: (runId: string, agent: string, error: string | null) =>
    new ToolError(
      'run_failed',
      `Review run ${runId} by '${agent}' failed: ${cap(error ?? 'no error message', MAX_RUN_ERROR_CHARS)}.`,
      'Fix the cause (often a missing provider key in DevDigest Settings) and call run_agent_on_pr again.',
    ),
  runMissing: (runId: string) =>
    new ToolError(
      'run_missing',
      `Run ${runId} no longer exists (deleted in DevDigest).`,
      'Start a new one with run_agent_on_pr.',
    ),
  /** `scope: 'review_starts'` (default) names the review-start limit; `'generic'` does not. */
  rateLimited: (retryAfterSec: number | null, scope: 'review_starts' | 'generic' = 'review_starts') => {
    const sec = retryAfterSec ?? RATE_LIMIT_FALLBACK_SEC;
    return new ToolError(
      'rate_limited',
      scope === 'review_starts'
        ? 'DevDigest rate limit hit (10 review starts per minute).'
        : 'DevDigest rate limit hit.',
      `Retry in ${sec}s.`,
      { retryAfterSec: sec },
    );
  },
  apiValidation: (code: string, message: string) =>
    new ToolError(
      'api_validation',
      `DevDigest rejected the request (${code}): ${cap(message, MAX_RUN_ERROR_CHARS)}.`,
      'This is likely an MCP bug; please report it.',
    ),
  apiServerError: (status: number, code: string, message: string) =>
    new ToolError(
      'api_server_error',
      `DevDigest API error ${status} (${code}): ${cap(message, MAX_RUN_ERROR_CHARS)}.`,
      'Check the API logs, then retry.',
    ),
  contractMismatch: (path: string) =>
    new ToolError(
      'contract_mismatch',
      `Unexpected response from DevDigest ${path}; mcp/ may be out of date with the API.`,
      'Rebuild mcp from the same commit as server/.',
    ),
  invalidArguments: (details: string) =>
    new ToolError('invalid_arguments', `Invalid arguments: ${details}.`, 'Fix the arguments and call the tool again.'),
  internal: () => new ToolError('internal', 'Internal MCP error;', 'see server stderr.'),
} as const;
