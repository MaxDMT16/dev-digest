import type { z } from 'zod';
import type {
  LLMProvider,
  ModelInfo,
  CompletionRequest,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
  Embedder,
  GitHubClient,
  PathPullRequest,
  WorkflowRunInfo,
  RunArtifactInfo,
  RunJobInfo,
  CreateBranchWithFilesInput,
  RepoRef,
  PrMeta,
  PrDetail,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  GitClient,
  CloneOptions,
  UnifiedDiff,
  BlameLine,
  GitCommit,
  CodeIndex,
  CodeMatch,
  CodeSymbol,
  CodeReference,
  AuthProvider,
  AuthUser,
  AuthWorkspace,
  SecretsProvider,
  SecretKey,
} from '@devdigest/shared';
import { parseUnifiedDiff } from './git/diff-parser.js';
import { BranchExistsError, ArtifactTooLargeError } from '../platform/errors.js';

/**
 * Deterministic MOCK adapters for tests/dev — NO real network. Each mirrors the
 * adapter interface. The mock LLM returns a caller-supplied fixture (or a default)
 * for completeStructured, so review/grounding flows can be tested end-to-end.
 */

// ---------- Mock LLM ----------
export interface MockLLMOptions {
  models?: ModelInfo[];
  /** Fixture returned by completeStructured (validated against the schema). */
  structured?: unknown;
  /**
   * Per-schemaName fixtures for multi-call flows. The conventions extractor
   * uses a single schema, 'ConventionExtraction' (file selection is code-only,
   * not a model call). Looked up by req.schemaName; falls back to `structured`
   * when no entry matches.
   */
  structuredBySchema?: Record<string, unknown>;
  completionText?: string;
  embedding?: number[];
}

export class MockLLMProvider implements LLMProvider {
  readonly id: 'openai' | 'anthropic';
  public calls: { method: string; req: unknown }[] = [];

  constructor(
    id: 'openai' | 'anthropic' = 'openai',
    private opts: MockLLMOptions = {},
  ) {
    this.id = id;
  }

  async listModels(): Promise<ModelInfo[]> {
    this.calls.push({ method: 'listModels', req: null });
    return (
      this.opts.models ?? [
        { id: 'gpt-4.1', provider: this.id === 'anthropic' ? 'anthropic' : 'openai' },
      ]
    );
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    this.calls.push({ method: 'complete', req });
    return {
      text: this.opts.completionText ?? 'mock completion',
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
    };
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push({ method: 'completeStructured', req });
    const fixture = this.opts.structuredBySchema?.[req.schemaName] ?? this.opts.structured ?? {};
    const parsed = (req.schema as z.ZodType<T>).safeParse(fixture);
    if (!parsed.success) {
      throw new Error(`MockLLMProvider fixture failed schema: ${parsed.error.message}`);
    }
    return {
      data: parsed.data,
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      raw: JSON.stringify(fixture),
      attempts: 1,
    };
  }

  async embed(texts: string[]): Promise<number[][]> {
    this.calls.push({ method: 'embed', req: texts });
    return texts.map(() => this.opts.embedding ?? new Array(1536).fill(0));
  }
}

// ---------- Mock Embedder ----------
export class MockEmbedder implements Embedder {
  readonly dims = 1536;
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((_, i) => new Array(1536).fill(0).map((_, j) => (i + j) % 2));
  }
}

// ---------- Mock GitHub ----------
export interface MockGitHubOptions {
  pulls?: PrMeta[];
  detail?: Partial<PrDetail>;
  login?: string;
  /** Existing inline review comments returned by listReviewComments. */
  comments?: PrReviewComment[];
  /** Merged PRs returned by listMergedPullsForPath (same list for every path), or per-path map. */
  pathPulls?: PathPullRequest[] | Record<string, PathPullRequest[]>;
  /** Make listMergedPullsForPath reject with this error. */
  pathPullsError?: Error;
  // ---- CI export fakes (SPEC-04) ----
  /** PR states keyed by number for getPullRequestState (default: open, mergedAt null). */
  pullStates?: Record<number, { state: 'open' | 'closed' | 'merged'; mergedAt: string | null }>;
  repoInfo?: { id: number; fullName: string; defaultBranch: string };
  /** Branches that already exist (createBranchWithFiles adds to it). */
  branches?: string[];
  /** Runs per workflow file name (`devdigest-review-x.yml`), or one list for every file. */
  workflowRuns?: WorkflowRunInfo[] | Record<string, WorkflowRunInfo[]>;
  /** Attempt payloads keyed `${runId}:${attempt}`. */
  runAttempts?: Record<string, WorkflowRunInfo>;
  /** Artifacts per run id. */
  runArtifacts?: Record<number, RunArtifactInfo[]>;
  /** Zip bytes per artifact id. */
  artifactBytes?: Record<number, Uint8Array>;
  /** Jobs keyed `${runId}:${attempt}`. */
  runJobs?: Record<string, RunJobInfo[]>;
  /** Make the named method reject (once per call, every call) with this error. */
  errors?: Partial<Record<MockGitHubMethod, Error>>;
}

export type MockGitHubMethod =
  | 'getPullRequestState'
  | 'getRepoInfo'
  | 'branchExists'
  | 'createBranchWithFiles'
  | 'openPullRequest'
  | 'listWorkflowRuns'
  | 'getWorkflowRunAttempt'
  | 'listRunArtifacts'
  | 'downloadArtifactZip'
  | 'listRunAttemptJobs'
  | 'getPullRequest'
  | 'findOpenPr';

export class MockGitHubClient implements GitHubClient {
  public posted: { n: number; review: GitHubReviewPayload }[] = [];
  public openedPrs: OpenPrPayload[] = [];
  public committed: CommitFilesPayload[] = [];
  public createdComments: CreateReviewCommentInput[] = [];
  public pathPullsCalls: { path: string; maxCommits: number }[] = [];
  /** Every CI-port call in order (method name + args), for assertions like "zero GitHub calls". */
  public calls: { method: MockGitHubMethod; args: unknown[] }[] = [];
  public createdBranches: { repo: RepoRef; input: CreateBranchWithFilesInput; commitSha: string }[] = [];
  private branches: Set<string>;

  constructor(private opts: MockGitHubOptions = {}) {
    this.branches = new Set(opts.branches ?? []);
  }

  private record(method: MockGitHubMethod, ...args: unknown[]): void {
    this.calls.push({ method, args });
    const err = this.opts.errors?.[method];
    if (err) throw err;
  }

  async getPullRequestState(repo: RepoRef, n: number) {
    this.record('getPullRequestState', repo, n);
    const st = this.opts.pullStates?.[n] ?? { state: 'open' as const, mergedAt: null };
    return { state: st.state, mergedAt: st.mergedAt, number: n };
  }

  async getRepoInfo(repo: RepoRef) {
    this.record('getRepoInfo', repo);
    return (
      this.opts.repoInfo ?? {
        id: 1,
        fullName: `${repo.owner}/${repo.name}`,
        defaultBranch: 'main',
      }
    );
  }

  async branchExists(repo: RepoRef, branch: string): Promise<boolean> {
    this.record('branchExists', repo, branch);
    return this.branches.has(branch);
  }

  async createBranchWithFiles(
    repo: RepoRef,
    input: CreateBranchWithFilesInput,
  ): Promise<{ branch: string; commitSha: string }> {
    this.record('createBranchWithFiles', repo, input);
    if (this.branches.has(input.newBranch)) throw new BranchExistsError(input.newBranch);
    this.branches.add(input.newBranch);
    const commitSha = `mock-commit-${this.createdBranches.length + 1}`;
    this.createdBranches.push({ repo, input, commitSha });
    return { branch: input.newBranch, commitSha };
  }

  async listWorkflowRuns(
    repo: RepoRef,
    workflowFile: string,
    o: { createdFrom: Date; perPage: number },
  ): Promise<WorkflowRunInfo[]> {
    this.record('listWorkflowRuns', repo, workflowFile, o);
    const r = this.opts.workflowRuns;
    const list = !r ? [] : Array.isArray(r) ? r : (r[workflowFile] ?? []);
    return list
      .filter((x) => new Date(x.createdAt).getTime() >= o.createdFrom.getTime())
      .slice(0, o.perPage);
  }

  async getWorkflowRunAttempt(repo: RepoRef, runId: number, attempt: number): Promise<WorkflowRunInfo> {
    this.record('getWorkflowRunAttempt', repo, runId, attempt);
    const hit = this.opts.runAttempts?.[`${runId}:${attempt}`];
    if (hit) return hit;
    const runs = this.opts.workflowRuns;
    const all = !runs ? [] : Array.isArray(runs) ? runs : Object.values(runs).flat();
    const base = all.find((x) => x.id === runId);
    if (!base) throw Object.assign(new Error('Not Found'), { status: 404 });
    return { ...base, runAttempt: attempt };
  }

  async listRunArtifacts(repo: RepoRef, runId: number): Promise<RunArtifactInfo[]> {
    this.record('listRunArtifacts', repo, runId);
    return this.opts.runArtifacts?.[runId] ?? [];
  }

  async downloadArtifactZip(repo: RepoRef, artifactId: number, maxBytes: number): Promise<Uint8Array> {
    this.record('downloadArtifactZip', repo, artifactId, maxBytes);
    const bytes = this.opts.artifactBytes?.[artifactId];
    if (!bytes) throw Object.assign(new Error('Not Found'), { status: 404 });
    if (bytes.byteLength > maxBytes) throw new ArtifactTooLargeError(maxBytes);
    return bytes;
  }

  async listRunAttemptJobs(repo: RepoRef, runId: number, attempt: number): Promise<RunJobInfo[]> {
    this.record('listRunAttemptJobs', repo, runId, attempt);
    return this.opts.runJobs?.[`${runId}:${attempt}`] ?? [];
  }

  async listMergedPullsForPath(
    _repo: RepoRef,
    path: string,
    opts: { maxCommits: number },
  ): Promise<PathPullRequest[]> {
    this.pathPullsCalls.push({ path, maxCommits: opts.maxCommits });
    if (this.opts.pathPullsError) throw this.opts.pathPullsError;
    const p = this.opts.pathPulls;
    if (!p) return [];
    return Array.isArray(p) ? p : (p[path] ?? []);
  }

  async listPullRequests(_repo: RepoRef): Promise<PrMeta[]> {
    return (
      this.opts.pulls ?? [
        {
          number: 482,
          title: 'Add rate limiting to public API endpoints',
          author: 'marisa.koch',
          branch: 'feat/rate-limit-public',
          base: 'main',
          head_sha: 'a1b2c3d4',
          additions: 247,
          deletions: 38,
          files_count: 9,
          status: 'open',
          opened_at: '2026-06-01T00:00:00Z',
          updated_at: '2026-06-01T03:00:00Z',
        },
      ]
    );
  }

  async getPullRequest(repo: RepoRef, n: number): Promise<PrDetail> {
    this.record('getPullRequest', repo, n);
    const base: PrDetail = {
      number: n,
      title: 'Add rate limiting to public API endpoints',
      author: 'marisa.koch',
      branch: 'feat/rate-limit-public',
      base: 'main',
      head_sha: 'a1b2c3d4',
      additions: 247,
      deletions: 38,
      files_count: 9,
      status: 'open',
      body: 'Add rate limiting. Closes #471.',
      files: [
        {
          path: 'src/config.ts',
          additions: 4,
          deletions: 0,
          patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
        },
      ],
      commits: [
        { sha: 'a1b2c3d4', message: 'Add limiter', author: 'marisa.koch', committed_at: null },
      ],
      linked_issue: null,
    };
    return { ...base, ...this.opts.detail };
  }

  async postReview(_repo: RepoRef, n: number, review: GitHubReviewPayload): Promise<{ id: string }> {
    this.posted.push({ n, review });
    return { id: `mock-review-${n}` };
  }

  async listReviewComments(_repo: RepoRef, _n: number): Promise<PrReviewComment[]> {
    return this.opts.comments ?? [];
  }

  async createReviewComment(
    _repo: RepoRef,
    _n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    this.createdComments.push(input);
    return {
      id: this.createdComments.length,
      path: input.path,
      line: input.line,
      original_line: input.line,
      side: input.side ?? 'RIGHT',
      body: input.body,
      user: this.opts.login ?? 'mock-user',
      created_at: '2026-06-01T00:00:00Z',
      html_url: `https://github.com/mock/mock/pull/1#discussion_r${this.createdComments.length}`,
      in_reply_to_id: input.inReplyTo ?? null,
      is_outdated: false,
    };
  }

  async openPullRequest(
    repo: RepoRef,
    payload: OpenPrPayload,
  ): Promise<{ url: string; number: number }> {
    this.record('openPullRequest', repo, payload);
    this.openedPrs.push(payload);
    return { url: 'https://github.com/mock/mock/pull/1', number: 1 };
  }

  async commitFiles(_repo: RepoRef, payload: CommitFilesPayload): Promise<{ branch: string }> {
    this.committed.push(payload);
    return { branch: payload.branch };
  }

  async findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    this.record('findOpenPr', repo, branch);
    const pr = this.openedPrs.find((p) => p.head === branch);
    return pr ? { url: 'https://github.com/mock/mock/pull/1' } : null;
  }

  async getIssue(_repo: RepoRef, n: number): Promise<IssueMeta> {
    return { number: n, title: `Issue #${n}`, body: 'mock issue', state: 'open' };
  }

  async currentLogin(): Promise<string> {
    return this.opts.login ?? 'mock-user';
  }
}

// ---------- Mock Git ----------
export interface MockGitOptions {
  diff?: string;
  files?: Record<string, string>;
  /** Name-only diff result (drives the incremental indexer's "changed files since X" path). */
  diffNameOnly?: string[];
  /** Override `currentHead()` so tests can simulate "sha unchanged since last index". */
  head?: string;
  /** Head `currentHead()` returns AFTER `sync()` runs — simulates fetch+reset advancing HEAD. */
  syncedHead?: string;
}

export class MockGitClient implements GitClient {
  public cloned: { repo: RepoRef; url: string }[] = [];
  public syncs: { repo: RepoRef; branch: string }[] = [];
  private syncedHead?: string;

  constructor(private opts: MockGitOptions = {}) {}

  clonePathFor(repo: RepoRef): string {
    return `/mock/clones/${repo.owner}/${repo.name}`;
  }
  async clone(repo: RepoRef, url: string, _opts?: CloneOptions): Promise<{ path: string }> {
    this.cloned.push({ repo, url });
    return { path: this.clonePathFor(repo) };
  }
  async fetchPullHead(): Promise<void> {}
  async sync(repo: RepoRef, branch: string): Promise<{ head: string }> {
    this.syncs.push({ repo, branch });
    // After a sync, HEAD advances to syncedHead (or stays at head if unset).
    this.syncedHead = this.opts.syncedHead ?? this.opts.head ?? 'a1b2c3d4';
    return { head: this.syncedHead };
  }
  async currentHead(): Promise<string> {
    return this.syncedHead ?? this.opts.head ?? 'a1b2c3d4';
  }
  async diffNameOnly(): Promise<string[]> {
    return this.opts.diffNameOnly ?? [];
  }
  async diff(): Promise<UnifiedDiff> {
    const raw =
      this.opts.diff ??
      'diff --git a/src/config.ts b/src/config.ts\n--- a/src/config.ts\n+++ b/src/config.ts\n@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,';
    return parseUnifiedDiff(raw);
  }
  async blame(): Promise<BlameLine[]> {
    return [{ line: 1, sha: 'a1b2c3d4', author: 'marisa.koch', date: '2026-06-01', summary: 'init' }];
  }
  async log(): Promise<GitCommit[]> {
    return [{ sha: 'a1b2c3d4', message: 'init', author: 'marisa.koch', date: '2026-06-01' }];
  }
  async readFile(_repo: RepoRef, path: string): Promise<string> {
    return this.opts.files?.[path] ?? '';
  }
}

// ---------- Mock CodeIndex ----------
export class MockCodeIndex implements CodeIndex {
  async grep(_repo: RepoRef, pattern: string): Promise<CodeMatch[]> {
    return [{ path: 'src/config.ts', line: 12, text: `match for ${pattern}` }];
  }
  async symbols(): Promise<CodeSymbol[]> {
    return [{ path: 'src/middleware/ratelimit.ts', name: 'rateLimit', kind: 'function', line: 25 }];
  }
  async references(_repo: RepoRef, symbol: string): Promise<CodeReference[]> {
    return [{ fromPath: 'src/api/public/index.ts', toSymbol: symbol, line: 23 }];
  }
}

// ---------- Mock Auth / Secrets ----------
export class MockAuthProvider implements AuthProvider {
  constructor(
    private user: AuthUser = { id: 'u1', email: 'you@local', name: 'You' },
    private workspace: AuthWorkspace = { id: 'w1', name: 'default' },
  ) {}
  async currentUser(): Promise<AuthUser> {
    return this.user;
  }
  async currentWorkspace(): Promise<AuthWorkspace> {
    return this.workspace;
  }
}

export class MockSecretsProvider implements SecretsProvider {
  constructor(private secrets: Partial<Record<string, string>> = {}) {}
  async get(key: SecretKey): Promise<string | undefined> {
    return this.secrets[key as string];
  }
}
