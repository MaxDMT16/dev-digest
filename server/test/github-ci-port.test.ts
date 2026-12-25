import { describe, it, expect, vi } from 'vitest';
import type { Octokit } from 'octokit';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import {
  BranchExistsError,
  GitHubAccessError,
  GitHubPermissionError,
  RateLimitError,
  ArtifactTooLargeError,
} from '../src/platform/errors.js';
import type { WorkflowRunInfo } from '@devdigest/shared';

const repo = { owner: 'acme', name: 'api' };

function httpError(status: number, message: string, headers: Record<string, string> = {}) {
  return Object.assign(new Error(message), { status, response: { headers } });
}

/** Fake Octokit: only the pieces the CI port touches. Not type-checked (test/ is outside tsconfig). */
function fakeOctokit(over: Record<string, unknown> = {}) {
  const git = {
    getRef: vi.fn(async () => ({ data: { object: { sha: 'base-sha' } } })),
    getCommit: vi.fn(async () => ({ data: { tree: { sha: 'tree-0' } } })),
    createTree: vi.fn(async () => ({ data: { sha: 'tree-1' } })),
    createCommit: vi.fn(async () => ({ data: { sha: 'commit-1' } })),
    createRef: vi.fn(async () => ({ data: {} })),
    updateRef: vi.fn(async () => {
      throw new Error('updateRef must never be called');
    }),
  };
  const pulls = { get: vi.fn() };
  const actions = {
    listWorkflowRuns: vi.fn(async () => ({ data: { workflow_runs: [] } })),
    getWorkflowRunAttempt: vi.fn(),
    listWorkflowRunArtifacts: vi.fn(),
    listJobsForWorkflowRunAttempt: vi.fn(),
  };
  const repos = { get: vi.fn() };
  const request = vi.fn();
  const octokit = { rest: { git, actions, repos, pulls }, request, ...over };
  return { octokit: octokit as unknown as Octokit, git, actions, repos, pulls, request };
}

const files = [{ path: '.github/workflows/devdigest-review-x.yml', contents: 'name: x' }];
const input = { baseBranch: 'main', newBranch: 'devdigest/ci', message: 'm', files };

describe('OctokitGitHubClient.createBranchWithFiles (AC-44)', () => {
  it('creates the ref with createRef only and never touches updateRef', async () => {
    const f = fakeOctokit();
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    // Expected: one commit on top of base, branch created via createRef, force-update never used.
    const out = await c.createBranchWithFiles(repo, input);
    expect(out).toEqual({ branch: 'devdigest/ci', commitSha: 'commit-1' });
    expect(f.git.createRef).toHaveBeenCalledWith(
      expect.objectContaining({ ref: 'refs/heads/devdigest/ci', sha: 'commit-1' }),
    );
    expect(f.git.updateRef).not.toHaveBeenCalled();
  });

  it('throws BranchExistsError on 422 "Reference already exists" and does not retry', async () => {
    const f = fakeOctokit();
    f.git.createRef.mockRejectedValue(httpError(422, 'Reference already exists'));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    // Expected: domain error, a single createRef attempt, no updateRef fallback.
    await expect(c.createBranchWithFiles(repo, input)).rejects.toBeInstanceOf(BranchExistsError);
    expect(f.git.createRef).toHaveBeenCalledTimes(1);
    expect(f.git.updateRef).not.toHaveBeenCalled();
  });

  it('maps a refused write to GitHubPermissionError with step and missing permission (AC-50)', async () => {
    const f = fakeOctokit();
    f.git.createTree.mockRejectedValue(
      httpError(403, 'refusing to allow a Personal Access Token to create or update workflow without `workflow` scope'),
    );
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const err = await c.createBranchWithFiles(repo, input).catch((e) => e);
    // Expected: 403 domain error naming the commit step and the workflows permission.
    expect(err).toBeInstanceOf(GitHubPermissionError);
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('github_permission_denied');
    expect(err.details).toEqual({ step: 'commit', missing_permission: 'workflows' });
  });

  it('leaves missing_permission null when the message names none', async () => {
    const f = fakeOctokit();
    f.git.createRef.mockRejectedValue(httpError(404, 'Not Found'));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const err = await c.createBranchWithFiles(repo, input).catch((e) => e);
    // Expected: createRef failure is the 'branch' step, permission unknown.
    expect(err.details).toEqual({ step: 'branch', missing_permission: null });
  });
});

describe('OctokitGitHubClient error mapping', () => {
  it('maps 429 to RateLimitError with reset_at from x-ratelimit-reset', async () => {
    const f = fakeOctokit();
    f.repos.get.mockRejectedValue(httpError(403, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const err = await c.getRepoInfo(repo).catch((e) => e);
    // Expected: 403 with exhausted quota is a rate limit (not access), reset as ISO time.
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.details).toEqual({ reset_at: new Date(1800000000 * 1000).toISOString() });
    expect(f.repos.get).toHaveBeenCalledTimes(1);
  });

  it('maps 404 on a repo-level read to GitHubAccessError (AC-77)', async () => {
    const f = fakeOctokit();
    f.repos.get.mockRejectedValue(httpError(404, 'Not Found'));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const err = await c.getRepoInfo(repo).catch((e) => e);
    // Expected: github_no_access, status 403.
    expect(err).toBeInstanceOf(GitHubAccessError);
    expect(err.code).toBe('github_no_access');
    expect(err.statusCode).toBe(403);
  });

  it('branchExists: 404 is false, 403 is an access error', async () => {
    const f = fakeOctokit();
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    f.git.getRef.mockRejectedValueOnce(httpError(404, 'Not Found'));
    // Expected: a missing branch is a normal "false".
    expect(await c.branchExists(repo, 'devdigest/ci')).toBe(false);
    f.git.getRef.mockResolvedValueOnce({ data: { object: { sha: 's' } } });
    expect(await c.branchExists(repo, 'main')).toBe(true);
    f.git.getRef.mockRejectedValueOnce(httpError(403, 'Forbidden'));
    await expect(c.branchExists(repo, 'x')).rejects.toBeInstanceOf(GitHubAccessError);
  });
});

describe('OctokitGitHubClient workflow runs (AC-110, AC-112)', () => {
  it('queries completed pull_request runs and maps head repo and conclusion', async () => {
    const f = fakeOctokit();
    f.actions.listWorkflowRuns.mockResolvedValue({
      data: {
        workflow_runs: [
          {
            id: 9, run_attempt: 2, head_sha: 'abc', head_repository: { full_name: 'forker/api' },
            path: '.github/workflows/devdigest-review-x.yml', html_url: 'https://github.com/acme/api/actions/runs/9',
            conclusion: 'skipped', pull_requests: [{ number: 7 }], created_at: '2026-12-19T10:00:00Z',
          },
        ],
      },
    });
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const from = new Date('2026-12-19T00:00:00Z');
    const runs = await c.listWorkflowRuns(repo, 'devdigest-review-x.yml', { createdFrom: from, perPage: 30 });
    // Expected: request filters, and the fork head repo + conclusion surfaced for ingest.
    expect(f.actions.listWorkflowRuns).toHaveBeenCalledWith(
      expect.objectContaining({
        workflow_id: 'devdigest-review-x.yml', event: 'pull_request', status: 'completed',
        created: `>=${from.toISOString()}`, per_page: 30,
      }),
    );
    expect(runs).toEqual([
      {
        id: 9, runAttempt: 2, headSha: 'abc', headRepoFullName: 'forker/api',
        path: '.github/workflows/devdigest-review-x.yml',
        htmlUrl: 'https://github.com/acme/api/actions/runs/9', conclusion: 'skipped',
        prNumbers: [7], createdAt: '2026-12-19T10:00:00Z',
      },
    ]);
  });
});

describe('OctokitGitHubClient.listWorkflowRuns pagination and path (AC-110, AC-111, AC-113)', () => {
  const mk = (id: number, created = '2026-12-19T10:00:00Z', path = '.github/workflows/w.yml') => ({
    id, head_sha: 'abc', path, html_url: `u/${id}`, conclusion: 'success', pull_requests: [], created_at: created,
  });
  const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => mk(from + i));
  const from = new Date('2026-12-19T00:00:00Z');

  it('follows full pages until a short page', async () => {
    const f = fakeOctokit();
    f.actions.listWorkflowRuns
      .mockResolvedValueOnce({ data: { workflow_runs: page(1, 3) } })
      .mockResolvedValueOnce({ data: { workflow_runs: page(4, 3) } })
      .mockResolvedValueOnce({ data: { workflow_runs: page(7, 1) } });
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const runs = await c.listWorkflowRuns(repo, 'w.yml', { createdFrom: from, perPage: 3 });
    // Expected: 7 runs from 3 requests, pages numbered 1..3, then stop on the short page.
    expect(runs.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(f.actions.listWorkflowRuns.mock.calls.map((c) => (c[0] as { page: number }).page)).toEqual([1, 2, 3]);
  });

  it('never reads more than 5 pages', async () => {
    const f = fakeOctokit();
    f.actions.listWorkflowRuns.mockResolvedValue({ data: { workflow_runs: page(1, 2) } });
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const runs = await c.listWorkflowRuns(repo, 'w.yml', { createdFrom: from, perPage: 2 });
    // Expected: capped at 5 requests even though every page is full.
    expect(f.actions.listWorkflowRuns).toHaveBeenCalledTimes(5);
    expect(runs).toHaveLength(10);
  });

  it('stops when a page reaches back before createdFrom', async () => {
    const f = fakeOctokit();
    f.actions.listWorkflowRuns.mockResolvedValue({
      data: { workflow_runs: [mk(1), mk(2, '2026-12-18T23:00:00Z')] },
    });
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    await c.listWorkflowRuns(repo, 'w.yml', { createdFrom: from, perPage: 2 });
    // Expected: the full page is old at its tail, so no second request.
    expect(f.actions.listWorkflowRuns).toHaveBeenCalledTimes(1);
  });

  it('strips a ref suffix from the run path', async () => {
    const f = fakeOctokit();
    f.actions.listWorkflowRuns.mockResolvedValue({
      data: { workflow_runs: [mk(1, undefined, '.github/workflows/w.yml@refs/heads/main')] },
    });
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    const runs = await c.listWorkflowRuns(repo, 'w.yml', { createdFrom: from, perPage: 30 });
    // Expected: the domain value is the bare path.
    expect(runs[0]!.path).toBe('.github/workflows/w.yml');
  });
});

describe('OctokitGitHubClient.downloadArtifactZip', () => {
  const redirect = { headers: { location: 'https://storage.example/zip' }, data: new ArrayBuffer(0) };

  function streamOf(chunks: Uint8Array[], headers: Record<string, string> = {}) {
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        const c = chunks[i++];
        if (c) ctrl.enqueue(c);
        else ctrl.close();
      },
    });
    return new Response(body, { status: 200, headers });
  }

  it('returns the bytes and follows the redirect without the token', async () => {
    const f = fakeOctokit();
    f.request.mockResolvedValue(redirect);
    const fetchFn = vi.fn(async () => streamOf([new Uint8Array([1, 2]), new Uint8Array([3])]));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit, fetch: fetchFn as unknown as typeof fetch });
    // Expected: chunks concatenated; the storage fetch carries no Authorization header.
    expect([...(await c.downloadArtifactZip(repo, 5, 100))]).toEqual([1, 2, 3]);
    const init = (fetchFn.mock.calls[0] as unknown[])[1] as { headers?: unknown };
    expect(init.headers).toBeUndefined();
  });

  it('aborts above maxBytes while streaming', async () => {
    const f = fakeOctokit();
    f.request.mockResolvedValue(redirect);
    const fetchFn = vi.fn(async () => streamOf([new Uint8Array(60), new Uint8Array(60)]));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit, fetch: fetchFn as unknown as typeof fetch });
    // Expected: ArtifactTooLargeError once the running total passes 100.
    await expect(c.downloadArtifactZip(repo, 5, 100)).rejects.toBeInstanceOf(ArtifactTooLargeError);
  });

  it('rejects early on a declared content-length above maxBytes', async () => {
    const f = fakeOctokit();
    f.request.mockResolvedValue(redirect);
    const fetchFn = vi.fn(async () => streamOf([new Uint8Array(1)], { 'content-length': '999' }));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit, fetch: fetchFn as unknown as typeof fetch });
    await expect(c.downloadArtifactZip(repo, 5, 100)).rejects.toBeInstanceOf(ArtifactTooLargeError);
  });
});

describe('MockGitHubClient CI fakes', () => {
  const run = (over: Partial<WorkflowRunInfo> = {}): WorkflowRunInfo => ({
    id: 1, runAttempt: 1, headSha: 'a', headRepoFullName: 'acme/api', path: 'p', htmlUrl: 'u',
    conclusion: 'success', prNumbers: [3], createdAt: '2026-12-19T10:00:00Z', ...over,
  });

  it('records calls and serves configured data', async () => {
    const gh = new MockGitHubClient({
      repoInfo: { id: 5, fullName: 'acme/api', defaultBranch: 'trunk' },
      workflowRuns: { 'w.yml': [run(), run({ id: 2, headRepoFullName: 'fork/api', conclusion: 'skipped' })] },
      runArtifacts: { 1: [{ id: 11, name: 'devdigest-review', sizeInBytes: 3, expired: false }] },
      artifactBytes: { 11: new Uint8Array([9, 9, 9]) },
      runJobs: { '1:1': [{ id: 4, name: 'devdigest-x', htmlUrl: 'j' }] },
    });
    // Expected: per-file runs, fork + skipped fields intact, calls logged in order.
    expect((await gh.getRepoInfo(repo)).defaultBranch).toBe('trunk');
    const runs = await gh.listWorkflowRuns(repo, 'w.yml', { createdFrom: new Date('2026-12-19T00:00:00Z'), perPage: 10 });
    expect(runs.map((r) => [r.id, r.headRepoFullName, r.conclusion])).toEqual([
      [1, 'acme/api', 'success'], [2, 'fork/api', 'skipped'],
    ]);
    expect((await gh.listRunArtifacts(repo, 1))[0]?.id).toBe(11);
    expect([...(await gh.downloadArtifactZip(repo, 11, 10))]).toEqual([9, 9, 9]);
    await expect(gh.downloadArtifactZip(repo, 11, 2)).rejects.toBeInstanceOf(ArtifactTooLargeError);
    expect((await gh.listRunAttemptJobs(repo, 1, 1))[0]?.name).toBe('devdigest-x');
    expect(gh.calls.map((c) => c.method)).toEqual([
      'getRepoInfo', 'listWorkflowRuns', 'listRunArtifacts', 'downloadArtifactZip', 'downloadArtifactZip', 'listRunAttemptJobs',
    ]);
  });

  it('createBranchWithFiles is create-only and branchExists reflects it (AC-44, AC-45)', async () => {
    const gh = new MockGitHubClient({ branches: ['main', 'devdigest/ci'] });
    // Expected: existing branch rejected, next candidate created, then visible.
    await expect(gh.createBranchWithFiles(repo, input)).rejects.toBeInstanceOf(BranchExistsError);
    expect(await gh.branchExists(repo, 'devdigest/ci-2')).toBe(false);
    await gh.createBranchWithFiles(repo, { ...input, newBranch: 'devdigest/ci-2' });
    expect(await gh.branchExists(repo, 'devdigest/ci-2')).toBe(true);
    expect(gh.createdBranches).toHaveLength(1);
  });

  it('injects an error per method and still records the call', async () => {
    const gh = new MockGitHubClient({
      errors: {
        createBranchWithFiles: new GitHubPermissionError('no', { step: 'commit', missing_permission: 'contents' }),
        listWorkflowRuns: new RateLimitError('slow', { reset_at: 'x' }),
      },
    });
    await expect(gh.createBranchWithFiles(repo, input)).rejects.toBeInstanceOf(GitHubPermissionError);
    await expect(
      gh.listWorkflowRuns(repo, 'w.yml', { createdFrom: new Date(0), perPage: 1 }),
    ).rejects.toBeInstanceOf(RateLimitError);
    // Other methods unaffected.
    expect(await gh.branchExists(repo, 'z')).toBe(false);
    expect(gh.calls.map((c) => c.method)).toEqual(['createBranchWithFiles', 'listWorkflowRuns', 'branchExists']);
  });

  it('openPullRequest returns a PR number and getPullRequest exposes status and number', async () => {
    const gh = new MockGitHubClient();
    expect((await gh.openPullRequest(repo, { title: 't', head: 'h', base: 'b', body: '' })).number).toBe(1);
    const pr = await gh.getPullRequest(repo, 12);
    // Expected: number and status (open|closed|merged) are what state/merged map to.
    expect([pr.number, pr.status]).toEqual([12, 'open']);
  });
});

describe('getPullRequestState (AC-117)', () => {
  it('maps merged, closed-unmerged and open from the Octokit payload', async () => {
    const f = fakeOctokit();
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    f.pulls.get.mockResolvedValueOnce({ data: { number: 4, state: 'closed', merged_at: '2026-12-19T11:00:00Z' } });
    f.pulls.get.mockResolvedValueOnce({ data: { number: 5, state: 'closed', merged_at: null } });
    f.pulls.get.mockResolvedValueOnce({ data: { number: 6, state: 'open', merged_at: null } });
    // Expected: merged_at non-null is merged; closed without it is closed; otherwise open.
    expect(await c.getPullRequestState(repo, 4)).toEqual({ state: 'merged', mergedAt: '2026-12-19T11:00:00Z', number: 4 });
    expect(await c.getPullRequestState(repo, 5)).toEqual({ state: 'closed', mergedAt: null, number: 5 });
    expect(await c.getPullRequestState(repo, 6)).toEqual({ state: 'open', mergedAt: null, number: 6 });
  });

  it('maps a 404 to GitHubAccessError', async () => {
    const f = fakeOctokit();
    f.pulls.get.mockRejectedValue(httpError(404, 'Not Found'));
    const c = new OctokitGitHubClient('t', { octokit: f.octokit });
    await expect(c.getPullRequestState(repo, 1)).rejects.toBeInstanceOf(GitHubAccessError);
  });

  it('mock serves configured states, records calls and injects errors', async () => {
    const gh = new MockGitHubClient({ pullStates: { 8: { state: 'merged', mergedAt: '2026-12-19T09:00:00Z' } } });
    // Expected: configured PR is merged, unknown PR defaults to open, both recorded.
    expect(await gh.getPullRequestState(repo, 8)).toEqual({ state: 'merged', mergedAt: '2026-12-19T09:00:00Z', number: 8 });
    expect((await gh.getPullRequestState(repo, 9)).state).toBe('open');
    expect(gh.calls.map((x) => x.method)).toEqual(['getPullRequestState', 'getPullRequestState']);
    const bad = new MockGitHubClient({ errors: { getPullRequestState: new RateLimitError('x') } });
    await expect(bad.getPullRequestState(repo, 1)).rejects.toBeInstanceOf(RateLimitError);
  });
});
