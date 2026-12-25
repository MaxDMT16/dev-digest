import { Octokit } from 'octokit';
import type {
  GitHubClient,
  RepoRef,
  PrMeta,
  PrDetail,
  PrStatus,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  PathPullRequest,
  WorkflowRunInfo,
  RunArtifactInfo,
  RunJobInfo,
  CreateBranchWithFilesInput,
} from '@devdigest/shared';
import {
  RateLimitError,
  GitHubAccessError,
  GitHubPermissionError,
  BranchExistsError,
  ArtifactTooLargeError,
  ExternalServiceError,
  type GitHubWriteStep,
  type GitHubMissingPermission,
} from '../../platform/errors.js';
import { withRetry, withTimeout, TimeoutError } from '../../platform/resilience.js';

const TIMEOUT = 30_000;

/** Octokit rate-limit shapes: 429, or 403 with exhausted quota / "rate limit" message. */
function isRateLimited(err: unknown): boolean {
  const e = err as {
    status?: number;
    message?: string;
    response?: { headers?: Record<string, string | number | undefined> };
  };
  if (e?.status === 429) return true;
  if (e?.status !== 403) return false;
  const remaining = e.response?.headers?.['x-ratelimit-remaining'];
  return (remaining !== undefined && String(remaining) === '0') || /rate limit/i.test(e.message ?? '');
}

type ErrShape = {
  status?: number;
  message?: string;
  code?: string;
  response?: { headers?: Record<string, string | number | undefined> };
};

function headerOf(err: unknown, name: string): string | undefined {
  const v = (err as ErrShape)?.response?.headers?.[name];
  return v === undefined ? undefined : String(v);
}

/** ISO time at which the quota resets, from `x-ratelimit-reset` (epoch s) or `retry-after` (s). */
function resetAtOf(err: unknown): string | null {
  const reset = Number(headerOf(err, 'x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return new Date(reset * 1000).toISOString();
  const retryAfter = Number(headerOf(err, 'retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter >= 0) {
    return new Date(Date.now() + retryAfter * 1000).toISOString();
  }
  return null;
}

/** Which token permission GitHub's message / headers name, if any. */
export function missingPermissionOf(err: unknown): GitHubMissingPermission | null {
  const e = err as ErrShape;
  const hint = `${headerOf(err, 'x-accepted-github-permissions') ?? ''} ${e?.message ?? ''}`;
  if (/workflows?\b/i.test(hint)) return 'workflows';
  if (/pull[ _-]?requests?\b/i.test(hint)) return 'pull_requests';
  if (/\bcontents?\b/i.test(hint)) return 'contents';
  return null;
}

const NETWORK_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN']);

/**
 * SDK error -> domain error. Called OUTSIDE withRetry/withTimeout so retry still sees the raw
 * status. Only the status, a permission name and a reset time survive; never headers or tokens.
 */
function mapGitHubError(err: unknown, kind: 'read' | { write: GitHubWriteStep }): unknown {
  if (err instanceof RateLimitError || err instanceof GitHubAccessError) return err;
  if (err instanceof GitHubPermissionError || err instanceof BranchExistsError) return err;
  if (err instanceof ArtifactTooLargeError) return err;
  if (isRateLimited(err)) {
    return new RateLimitError('GitHub rate limit exceeded', { reset_at: resetAtOf(err) });
  }
  const e = err as ErrShape;
  const status = e?.status;
  if (kind === 'read') {
    if (status === 401 || status === 403 || status === 404) return new GitHubAccessError();
  } else if (status === 401 || status === 403 || status === 404) {
    return new GitHubPermissionError('GitHub refused the write: token lacks a permission', {
      step: kind.write,
      missing_permission: missingPermissionOf(err),
    });
  }
  if (err instanceof TimeoutError || (e?.code && NETWORK_CODES.has(e.code)) || (status === undefined && err instanceof TypeError)) {
    return new ExternalServiceError('GitHub is unreachable');
  }
  return err;
}

interface RunPayload {
  id: number;
  run_attempt?: number;
  head_sha: string;
  head_repository?: { full_name: string } | null;
  path: string;
  html_url: string;
  conclusion: string | null;
  pull_requests?: { number: number }[] | null;
  created_at: string;
}

/** GitHub may return `path` with a ref suffix (`.github/workflows/x.yml@refs/heads/main`). */
function bareWorkflowPath(path: string): string {
  const at = path.indexOf('@');
  return at === -1 ? path : path.slice(0, at);
}

/** Upper bound of pages read per listWorkflowRuns call. */
const WORKFLOW_RUNS_MAX_PAGES = 5;

function mapRun(r: RunPayload): WorkflowRunInfo {
  return {
    id: r.id,
    runAttempt: r.run_attempt ?? 1,
    headSha: r.head_sha,
    headRepoFullName: r.head_repository?.full_name ?? null,
    path: bareWorkflowPath(r.path),
    htmlUrl: r.html_url,
    conclusion: r.conclusion ?? null,
    prNumbers: (r.pull_requests ?? []).map((p) => p.number),
    createdAt: r.created_at,
  };
}

export interface OctokitClientDeps {
  /** Inject a (fake) Octokit in tests. */
  octokit?: Octokit;
  /** Inject fetch for the artifact download hop (tests). */
  fetch?: typeof fetch;
}

const DOWNLOAD_TIMEOUT = 60_000;

function mapStatus(state: string, merged: boolean | undefined): PrStatus {
  if (merged) return 'merged';
  if (state === 'closed') return 'closed';
  return 'open';
}

/**
 * GitHubClient over Octokit REST — thin. PAT auth (fine-grained).
 * Reads PR list/detail/files/commits/issue; posts reviews; opens PRs.
 */
export class OctokitGitHubClient implements GitHubClient {
  private octokit: Octokit;

  private fetchImpl: typeof fetch;

  constructor(token: string, deps: OctokitClientDeps = {}) {
    this.octokit = deps.octokit ?? new Octokit({ auth: token });
    this.fetchImpl = deps.fetch ?? fetch;
  }

  /** retry + timeout inside, error mapping outside (retry must see the raw status). */
  private async call<T>(
    kind: 'read' | { write: GitHubWriteStep },
    fn: () => Promise<T>,
    timeoutMs = TIMEOUT,
  ): Promise<T> {
    try {
      return await withRetry(() => withTimeout(fn(), timeoutMs));
    } catch (err) {
      throw mapGitHubError(err, kind);
    }
  }

  async listPullRequests(repo: RepoRef): Promise<PrMeta[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          // Fetch open + recently merged/closed (most-recently-updated first) so
          // the list shows which PRs are merged vs still open — not just open.
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'all',
            sort: 'updated',
            direction: 'desc',
            per_page: 50,
          });
          return res.data.map((pr) => ({
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: 0,
            deletions: 0,
            files_count: 0, // not present on the list payload; populated by getPullRequest
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
          }));
        })(),
        TIMEOUT,
      ),
    );
  }

  async getPullRequest(repo: RepoRef, n: number): Promise<PrDetail> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const { data: pr } = await this.octokit.rest.pulls.get({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
          });
          const { data: files } = await this.octokit.rest.pulls.listFiles({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const { data: commits } = await this.octokit.rest.pulls.listCommits({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const linkedIssue = await this.resolveLinkedIssue(repo, pr.body ?? '');
          return {
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: pr.additions,
            deletions: pr.deletions,
            files_count: pr.changed_files,
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
            body: pr.body,
            files: files.map((f) => ({
              path: f.filename,
              additions: f.additions,
              deletions: f.deletions,
              patch: f.patch,
            })),
            commits: commits.map((c) => ({
              sha: c.sha,
              message: c.commit.message,
              author: c.commit.author?.name ?? c.author?.login ?? 'unknown',
              committed_at: c.commit.author?.date,
            })),
            linked_issue: linkedIssue,
          };
        })(),
        TIMEOUT,
      ),
    );
  }

  async listMergedPullsForPath(
    repo: RepoRef,
    path: string,
    opts: { maxCommits: number },
  ): Promise<PathPullRequest[]> {
    try {
      return await this.fetchMergedPullsForPath(repo, path, opts);
    } catch (err) {
      // Keep SDK errors inside the adapter: callers see a domain error (no headers/token kept).
      if (isRateLimited(err)) throw new RateLimitError('GitHub rate limit exceeded');
      throw err;
    }
  }

  private fetchMergedPullsForPath(
    repo: RepoRef,
    path: string,
    opts: { maxCommits: number },
  ): Promise<PathPullRequest[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const { data: commits } = await this.octokit.rest.repos.listCommits({
            owner: repo.owner,
            repo: repo.name,
            path,
            per_page: opts.maxCommits,
          });
          const byNumber = new Map<number, PathPullRequest>();
          for (const c of commits.slice(0, opts.maxCommits)) {
            const { data: pulls } = await this.octokit.rest.repos.listPullRequestsAssociatedWithCommit({
              owner: repo.owner,
              repo: repo.name,
              commit_sha: c.sha,
            });
            for (const pr of pulls) {
              if (!pr.merged_at || byNumber.has(pr.number)) continue;
              byNumber.set(pr.number, {
                number: pr.number,
                title: pr.title,
                author: pr.user?.login ?? 'unknown',
                mergedAt: pr.merged_at,
              });
            }
          }
          return [...byNumber.values()];
        })(),
        TIMEOUT * 2,
      ),
    );
  }

  /** linked issue via regex on PR body (#123 / closes #123). */
  private async resolveLinkedIssue(repo: RepoRef, body: string): Promise<IssueMeta | undefined> {
    const m = body.match(/(?:closes|fixes|resolves)?\s*#(\d+)/i);
    if (!m?.[1]) return undefined;
    try {
      return await this.getIssue(repo, Number(m[1]));
    } catch {
      return undefined;
    }
  }

  async postReview(
    repo: RepoRef,
    n: number,
    review: GitHubReviewPayload,
  ): Promise<{ id: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.createReview({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            body: review.body,
            event: review.event,
            comments: review.comments?.map((c) => ({
              path: c.path,
              line: c.line,
              body: c.body,
            })),
          });
          return { id: String(res.data.id) };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** Shape an Octokit review-comment payload into our DTO. */
  private mapReviewComment(c: {
    id: number;
    path: string;
    line?: number | null;
    original_line?: number | null;
    side?: string | null;
    body: string;
    user: { login: string } | null;
    created_at: string;
    html_url: string;
    in_reply_to_id?: number;
  }): PrReviewComment {
    return {
      id: c.id,
      path: c.path,
      line: c.line ?? null,
      original_line: c.original_line ?? null,
      side: c.side === 'LEFT' ? 'LEFT' : 'RIGHT',
      body: c.body,
      user: c.user?.login ?? 'unknown',
      created_at: c.created_at,
      html_url: c.html_url,
      in_reply_to_id: c.in_reply_to_id ?? null,
      // GitHub drops `line` when the comment can no longer be placed on the diff.
      is_outdated: c.line == null,
    };
  }

  async listReviewComments(repo: RepoRef, n: number): Promise<PrReviewComment[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.listReviewComments({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          return res.data.map((c) => this.mapReviewComment(c));
        })(),
        TIMEOUT,
      ),
    );
  }

  async createReviewComment(
    repo: RepoRef,
    n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          if (input.inReplyTo != null) {
            const res = await this.octokit.rest.pulls.createReplyForReviewComment({
              owner: repo.owner,
              repo: repo.name,
              pull_number: n,
              comment_id: input.inReplyTo,
              body: input.body,
            });
            return this.mapReviewComment(res.data);
          }
          const res = await this.octokit.rest.pulls.createReviewComment({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            commit_id: input.commitId,
            path: input.path,
            line: input.line,
            side: input.side ?? 'RIGHT',
            body: input.body,
          });
          return this.mapReviewComment(res.data);
        })(),
        TIMEOUT,
      ),
    );
  }

  async openPullRequest(
    repo: RepoRef,
    payload: OpenPrPayload,
  ): Promise<{ url: string; number: number }> {
    return this.call({ write: 'pr' }, async () => {
      const res = await this.octokit.rest.pulls.create({
        owner: repo.owner,
        repo: repo.name,
        title: payload.title,
        head: payload.head,
        base: payload.base,
        body: payload.body,
      });
      return { url: res.data.html_url, number: res.data.number };
    });
  }

  async commitFiles(
    repo: RepoRef,
    payload: CommitFilesPayload,
  ): Promise<{ branch: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const owner = repo.owner;
          const name = repo.name;
          const g = this.octokit.rest.git;

          // Parent commit: the target branch if it already exists, else the base.
          let parentSha: string;
          let branchExists = false;
          try {
            const ref = await g.getRef({ owner, repo: name, ref: `heads/${payload.branch}` });
            parentSha = ref.data.object.sha;
            branchExists = true;
          } catch {
            const baseRef = await g.getRef({ owner, repo: name, ref: `heads/${payload.base}` });
            parentSha = baseRef.data.object.sha;
          }

          // New tree layered on the parent's tree (so unrelated files are kept).
          const parentCommit = await g.getCommit({ owner, repo: name, commit_sha: parentSha });
          const tree = await g.createTree({
            owner,
            repo: name,
            base_tree: parentCommit.data.tree.sha,
            tree: payload.files.map((f) => ({
              path: f.path,
              mode: '100644',
              type: 'blob',
              content: f.contents,
            })),
          });

          const commit = await g.createCommit({
            owner,
            repo: name,
            message: payload.message,
            tree: tree.data.sha,
            parents: [parentSha],
          });

          if (branchExists) {
            await g.updateRef({
              owner,
              repo: name,
              ref: `heads/${payload.branch}`,
              sha: commit.data.sha,
              force: true,
            });
          } else {
            await g.createRef({
              owner,
              repo: name,
              ref: `refs/heads/${payload.branch}`,
              sha: commit.data.sha,
            });
          }
          return { branch: payload.branch };
        })(),
        TIMEOUT,
      ),
    );
  }

  async findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'open',
            head: `${repo.owner}:${branch}`,
            per_page: 1,
          });
          const pr = res.data[0];
          return pr ? { url: pr.html_url } : null;
        })(),
        TIMEOUT,
      ),
    );
  }

  async getIssue(repo: RepoRef, n: number): Promise<IssueMeta> {
    const res = await withRetry(() =>
      withTimeout(
        this.octokit.rest.issues.get({ owner: repo.owner, repo: repo.name, issue_number: n }),
        TIMEOUT,
      ),
    );
    return {
      number: res.data.number,
      title: res.data.title,
      body: res.data.body,
      state: res.data.state,
    };
  }

  // ---------- CI export (SPEC-04) ----------

  async getPullRequestState(
    repo: RepoRef,
    n: number,
  ): Promise<{ state: 'open' | 'closed' | 'merged'; mergedAt: string | null; number: number }> {
    return this.call('read', async () => {
      const { data } = await this.octokit.rest.pulls.get({
        owner: repo.owner,
        repo: repo.name,
        pull_number: n,
      });
      const mergedAt = data.merged_at ?? null;
      const state = mergedAt ? 'merged' : data.state === 'closed' ? 'closed' : 'open';
      return { state, mergedAt, number: data.number };
    });
  }

  async getRepoInfo(repo: RepoRef): Promise<{ id: number; fullName: string; defaultBranch: string }> {
    return this.call('read', async () => {
      const { data } = await this.octokit.rest.repos.get({ owner: repo.owner, repo: repo.name });
      return { id: data.id, fullName: data.full_name, defaultBranch: data.default_branch };
    });
  }

  async branchExists(repo: RepoRef, branch: string): Promise<boolean> {
    try {
      await withRetry(() =>
        withTimeout(
          this.octokit.rest.git.getRef({ owner: repo.owner, repo: repo.name, ref: `heads/${branch}` }),
          TIMEOUT,
        ),
      );
      return true;
    } catch (err) {
      if ((err as ErrShape)?.status === 404) return false;
      throw mapGitHubError(err, 'read');
    }
  }

  /** Create-only: the single ref write is `createRef`; an existing branch is never moved. */
  async createBranchWithFiles(
    repo: RepoRef,
    input: CreateBranchWithFilesInput,
  ): Promise<{ branch: string; commitSha: string }> {
    const owner = repo.owner;
    const name = repo.name;
    const g = this.octokit.rest.git;
    const baseRef = await this.call({ write: 'branch' }, () =>
      g.getRef({ owner, repo: name, ref: `heads/${input.baseBranch}` }),
    );
    const parentSha = baseRef.data.object.sha;
    const commitSha = await this.call({ write: 'commit' }, async () => {
      const parent = await g.getCommit({ owner, repo: name, commit_sha: parentSha });
      const tree = await g.createTree({
        owner,
        repo: name,
        base_tree: parent.data.tree.sha,
        tree: input.files.map((f) => ({
          path: f.path,
          mode: '100644' as const,
          type: 'blob' as const,
          content: f.contents,
        })),
      });
      const commit = await g.createCommit({
        owner,
        repo: name,
        message: input.message,
        tree: tree.data.sha,
        parents: [parentSha],
      });
      return commit.data.sha;
    });
    try {
      await this.call({ write: 'branch' }, () =>
        g.createRef({ owner, repo: name, ref: `refs/heads/${input.newBranch}`, sha: commitSha }),
      );
    } catch (err) {
      const e = err as ErrShape;
      if (e?.status === 422 && /already exists/i.test(e.message ?? '')) {
        throw new BranchExistsError(input.newBranch);
      }
      throw err;
    }
    return { branch: input.newBranch, commitSha };
  }

  async listWorkflowRuns(
    repo: RepoRef,
    workflowFile: string,
    o: { createdFrom: Date; perPage: number },
  ): Promise<WorkflowRunInfo[]> {
    const out: WorkflowRunInfo[] = [];
    // Bounded page loop: stop on a short page, a page that reaches back before `createdFrom`, or the cap.
    for (let page = 1; page <= WORKFLOW_RUNS_MAX_PAGES; page++) {
      const batch = await this.call('read', async () => {
        const { data } = await this.octokit.rest.actions.listWorkflowRuns({
          owner: repo.owner,
          repo: repo.name,
          workflow_id: workflowFile,
          event: 'pull_request',
          status: 'completed',
          created: `>=${o.createdFrom.toISOString()}`,
          per_page: o.perPage,
          page,
        });
        return data.workflow_runs.map((r) => mapRun(r as RunPayload));
      });
      out.push(...batch);
      if (batch.length < o.perPage) break;
      const oldest = Math.min(...batch.map((r) => Date.parse(r.createdAt)));
      if (oldest < o.createdFrom.getTime()) break;
    }
    return out;
  }

  async getWorkflowRunAttempt(repo: RepoRef, runId: number, attempt: number): Promise<WorkflowRunInfo> {
    return this.call('read', async () => {
      const { data } = await this.octokit.rest.actions.getWorkflowRunAttempt({
        owner: repo.owner,
        repo: repo.name,
        run_id: runId,
        attempt_number: attempt,
      });
      return mapRun({ ...(data as RunPayload), run_attempt: (data as RunPayload).run_attempt ?? attempt });
    });
  }

  async listRunArtifacts(repo: RepoRef, runId: number): Promise<RunArtifactInfo[]> {
    return this.call('read', async () => {
      const { data } = await this.octokit.rest.actions.listWorkflowRunArtifacts({
        owner: repo.owner,
        repo: repo.name,
        run_id: runId,
        per_page: 100,
      });
      return data.artifacts.map((a) => ({
        id: a.id,
        name: a.name,
        sizeInBytes: a.size_in_bytes,
        expired: a.expired,
      }));
    });
  }

  /**
   * GitHub answers 302 to a short-lived pre-signed URL. We take the redirect manually so the
   * token is never sent to the storage host, then stream the body and abort above `maxBytes`.
   */
  async downloadArtifactZip(repo: RepoRef, artifactId: number, maxBytes: number): Promise<Uint8Array> {
    return this.call(
      'read',
      async () => {
        const res = await this.octokit.request(
          'GET /repos/{owner}/{repo}/actions/artifacts/{artifact_id}/{archive_format}',
          {
            owner: repo.owner,
            repo: repo.name,
            artifact_id: artifactId,
            archive_format: 'zip',
            request: { redirect: 'manual' },
          },
        );
        const location = (res.headers as Record<string, string | undefined>).location;
        if (!location) {
          // No redirect: the SDK already buffered the body.
          const data = res.data as unknown;
          if (data instanceof ArrayBuffer) {
            if (data.byteLength > maxBytes) throw new ArtifactTooLargeError(maxBytes);
            return new Uint8Array(data);
          }
          throw new ExternalServiceError('GitHub returned no artifact location');
        }
        const url = new URL(location);
        if (url.protocol !== 'https:') throw new ExternalServiceError('Unexpected artifact location');
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), DOWNLOAD_TIMEOUT);
        try {
          const dl = await this.fetchImpl(url, { signal: ac.signal });
          if (!dl.ok || !dl.body) {
            throw Object.assign(new Error(`Artifact download failed`), { status: dl.status });
          }
          const declared = Number(dl.headers.get('content-length'));
          if (Number.isFinite(declared) && declared > maxBytes) {
            ac.abort();
            throw new ArtifactTooLargeError(maxBytes);
          }
          const reader = dl.body.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
              ac.abort();
              await reader.cancel().catch(() => undefined);
              throw new ArtifactTooLargeError(maxBytes);
            }
            chunks.push(value);
          }
          const out = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            out.set(c, off);
            off += c.byteLength;
          }
          return out;
        } finally {
          clearTimeout(timer);
        }
      },
      DOWNLOAD_TIMEOUT + 5_000,
    );
  }

  async listRunAttemptJobs(repo: RepoRef, runId: number, attempt: number): Promise<RunJobInfo[]> {
    return this.call('read', async () => {
      const { data } = await this.octokit.rest.actions.listJobsForWorkflowRunAttempt({
        owner: repo.owner,
        repo: repo.name,
        run_id: runId,
        attempt_number: attempt,
        per_page: 100,
      });
      return data.jobs.map((j) => ({ id: j.id, name: j.name, htmlUrl: j.html_url ?? '' }));
    });
  }

  async currentLogin(): Promise<string> {
    const res = await withRetry(() =>
      withTimeout(this.octokit.rest.users.getAuthenticated(), TIMEOUT),
    );
    return res.data.login;
  }
}
