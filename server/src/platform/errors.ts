/**
 * Domain error taxonomy + structured API error envelope. The UX taxonomy
 * (toast/inline/full-screen) is the frontend's concern; the API returns a
 * stable structured body (ApiErrorBody): { error: { code, message, details } }.
 */

export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found', details?: unknown) {
    super('not_found', message, 404, details);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflict', details?: unknown) {
    super('conflict', message, 409, details);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed', details?: unknown) {
    super('validation_error', message, 422, details);
  }
}

export class ExternalServiceError extends AppError {
  constructor(message: string, details?: unknown) {
    super('external_service_error', message, 502, details);
  }
}

/** An upstream (e.g. GitHub) throttled us; adapters map SDK rate-limit errors to this. */
export class RateLimitError extends AppError {
  constructor(message = 'Upstream rate limit exceeded', details?: unknown) {
    super('rate_limited', message, 429, details);
  }
}

export class ConfigError extends AppError {
  constructor(message: string, details?: unknown) {
    super('config_error', message, 500, details);
  }
}

/** The token cannot see the repository (401/403/404 on a repo-level read). */
export class GitHubAccessError extends AppError {
  constructor(message = 'GitHub token has no access to this repository', details?: unknown) {
    super('github_no_access', message, 403, details);
  }
}

export type GitHubWriteStep = 'branch' | 'commit' | 'pr';
export type GitHubMissingPermission = 'contents' | 'pull_requests' | 'workflows';

/** A GitHub write (branch / commit / PR) was refused for lack of a token permission. */
export class GitHubPermissionError extends AppError {
  constructor(
    message: string,
    details: { step: GitHubWriteStep; missing_permission: GitHubMissingPermission | null },
  ) {
    super('github_permission_denied', message, 403, details);
  }
}

/** `createRef` failed because the branch already exists (never overwritten). */
export class BranchExistsError extends AppError {
  constructor(branch: string) {
    super('branch_exists', `Branch ${branch} already exists`, 409, { branch });
  }
}

/** An artifact download exceeded the byte cap and was aborted. */
export class ArtifactTooLargeError extends AppError {
  constructor(maxBytes: number) {
    super('artifact_too_large', `Artifact exceeds ${maxBytes} bytes`, 422, { max_bytes: maxBytes });
  }
}
