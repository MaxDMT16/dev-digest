import {
  CI_MAX_ARTIFACT_BYTES,
  CI_RESULT_ARTIFACT_PREFIX,
  CI_SYNC_INTERVAL_MS,
  ciWorkflowPath,
  type CiCheckState,
  type CiRejectReason,
  type CiRunsQuery,
  type CiRunsResponse,
  type CiSyncInput,
  type CiSyncResult,
  type GitHubClient,
  type RunArtifactInfo,
  type WorkflowRunInfo,
} from '@devdigest/shared';
import {
  ArtifactTooLargeError,
  ConfigError,
  ExternalServiceError,
  GitHubAccessError,
  RateLimitError,
} from '../../platform/errors.js';
import { nextAllowed } from './backoff.js';
import { DEFAULT_RUNS_LIMIT, UNAVAILABLE_RETRY_MS, WORKFLOW_RUNS_PER_PAGE } from './constants.js';
import { aggregateCheck, splitRepo, toInstallationDto, workflowFileName } from './helpers.js';
import { outcomeOf, toAgentRunValues, toRunTrace } from './mapping.js';
import type { Clock, CiRunsStore, GetGitHub, InstallationRecord } from './types.js';
import { readResultFile } from './unzip.js';
import { validateArtifact } from './validate.js';

export interface CiRunsDeps {
  store: CiRunsStore;
  github: GetGitHub;
  clock: Clock;
}

interface Tally {
  checked: number;
  ingested: number;
  rejected: number;
}

/**
 * Pulls CI review results from GitHub into the studio (no LLM, AC-79).
 * Never deletes anything (AC-138). In-memory state: host backoff + one sync in
 * flight per workspace.
 */
export class CiRunsService {
  private hostBackoffUntil: Date | null = null;
  private inFlight = new Map<string, Promise<CiSyncResult>>();

  constructor(private deps: CiRunsDeps) {}

  sync(workspaceId: string, input: CiSyncInput = {}): Promise<CiSyncResult> {
    const running = this.inFlight.get(workspaceId);
    if (running) return running;
    const p = this.runSync(workspaceId, input.force === true).finally(() => {
      this.inFlight.delete(workspaceId);
    });
    this.inFlight.set(workspaceId, p);
    return p;
  }

  async listRuns(workspaceId: string, query: CiRunsQuery = {}): Promise<CiRunsResponse> {
    const [{ runs, notices }, installations] = await Promise.all([
      this.deps.store.listRuns(workspaceId, {
        agentId: query.agent_id,
        limit: query.limit ?? DEFAULT_RUNS_LIMIT,
      }),
      this.deps.store.listInstallations(workspaceId),
    ]);
    return { runs, notices, installations: installations.map(toInstallationDto) };
  }

  // ------------------------------------------------------------------ sync

  private async runSync(workspaceId: string, force: boolean): Promise<CiSyncResult> {
    const { store, clock } = this.deps;
    const tally: Tally = { checked: 0, ingested: 0, rejected: 0 };
    const all = await store.listInstallations(workspaceId);
    // pr_closed is never checked (AC-118).
    const live = all.filter((i) => i.state === 'pending' || i.state === 'active');
    if (live.length === 0) return this.result(tally, all);

    let github: GitHubClient;
    try {
      github = await this.deps.github();
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      const now = clock.now();
      for (const i of live) {
        await store.updateCheck(i.id, { checkState: 'no_token', lastCheckedAt: now, nextCheckAt: null });
      }
      return this.result(tally, await store.listInstallations(workspaceId));
    }

    const byRepo = new Map<string, InstallationRecord[]>();
    for (const i of live) byRepo.set(i.repo_id, [...(byRepo.get(i.repo_id) ?? []), i]);

    const finished = new Set<string>();
    for (const group of byRepo.values()) {
      const now = clock.now();
      if (this.hostBackoffUntil && this.hostBackoffUntil.getTime() <= now.getTime()) {
        this.hostBackoffUntil = null;
      }
      const last = group.reduce<Date | null>(
        (m, i) => (i.lastCheckedAt && (!m || i.lastCheckedAt > m) ? i.lastCheckedAt : m),
        null,
      );
      const due = nextAllowed(now, { lastCheckedAt: last, backoffUntil: this.hostBackoffUntil, force });
      if (due.getTime() > now.getTime()) {
        if (this.hostBackoffUntil) break; // AC-77: stop all requests until the reset
        continue; // AC-115: one 60 s interval per repository
      }

      tally.checked++;
      try {
        await this.checkRepo(github, group, tally);
        const done = clock.now();
        for (const i of group) {
          await store.updateCheck(i.id, {
            checkState: 'ok',
            lastCheckedAt: done,
            lastSuccessAt: done,
            nextCheckAt: new Date(done.getTime() + CI_SYNC_INTERVAL_MS),
          });
          finished.add(i.id);
        }
      } catch (err) {
        if (err instanceof RateLimitError) {
          const reset = resetAtOf(err, clock.now());
          this.hostBackoffUntil = reset;
          // Every installation not yet checked in this pass is blocked too.
          for (const i of live) {
            if (finished.has(i.id)) continue;
            await this.markCheck(i, 'rate_limited', reset);
          }
          break;
        }
        if (err instanceof GitHubAccessError) {
          for (const i of group) await this.markCheck(i, 'no_access', null);
        } else if (err instanceof ExternalServiceError) {
          const retry = new Date(clock.now().getTime() + UNAVAILABLE_RETRY_MS);
          for (const i of group) await this.markCheck(i, 'github_unavailable', retry);
        } else {
          throw err;
        }
        for (const i of group) finished.add(i.id);
      }
    }
    return this.result(tally, await store.listInstallations(workspaceId));
  }

  private async markCheck(i: InstallationRecord, state: CiCheckState, next: Date | null): Promise<void> {
    await this.deps.store.updateCheck(i.id, {
      checkState: state,
      lastCheckedAt: this.deps.clock.now(),
      nextCheckAt: next,
    });
  }

  private result(tally: Tally, installations: InstallationRecord[]): CiSyncResult {
    const host = aggregateCheck(installations.map(toInstallationDto));
    if (this.hostBackoffUntil && this.hostBackoffUntil.getTime() > this.deps.clock.now().getTime()) {
      return {
        ...tally,
        host: { state: 'rate_limited', last_success_at: host.last_success_at, next_check_at: this.hostBackoffUntil.toISOString() },
      };
    }
    return { ...tally, host };
  }

  /** One pass over all installations of one repository (A2: several workflows per repo). */
  private async checkRepo(github: GitHubClient, group: InstallationRecord[], tally: Tally): Promise<void> {
    for (const inst of group) {
      let active = inst.state === 'active';
      let activatedAt = inst.activatedAt;
      if (inst.state === 'pending') {
        // AC-116: a pending installation only looks at its install PR.
        if (inst.prNumber === null) continue;
        const pr = await github.getPullRequestState(splitRepo(inst.repo_full_name), inst.prNumber);
        if (pr.state === 'merged') {
          activatedAt = new Date(pr.mergedAt ?? this.deps.clock.now().toISOString()); // AC-117
          await this.deps.store.activate(inst.id, activatedAt);
          active = true;
        } else if (pr.state === 'closed') {
          await this.deps.store.markPrClosed(inst.id); // AC-118 (checked once, never again)
        }
      }
      if (active) await this.ingestInstallation(github, inst, activatedAt ?? inst.installedAtDate, tally);
    }
  }

  private async ingestInstallation(
    github: GitHubClient,
    inst: InstallationRecord,
    createdFrom: Date,
    tally: Tally,
  ): Promise<void> {
    const repo = splitRepo(inst.repo_full_name);
    let githubRepoId = inst.github_repo_id;
    if (githubRepoId === null) {
      githubRepoId = (await github.getRepoInfo(repo)).id;
      await this.deps.store.setGithubRepoId(inst.id, githubRepoId);
    }
    const ctxInst = { ...inst, github_repo_id: githubRepoId };

    const workflowPath = ciWorkflowPath(inst.agent_slug);
    const runs = await github.listWorkflowRuns(repo, workflowFileName(workflowPath), {
      createdFrom,
      perPage: WORKFLOW_RUNS_PER_PAGE,
    });
    const candidates = runs.filter((r) => !isIgnoredRun(r, inst.repo_full_name)); // AC-112
    if (candidates.length === 0) return;
    const stored = await this.deps.store.storedAttempts(
      inst.repo_id,
      candidates.map((r) => r.id),
    );

    for (const run of candidates) {
      let artifacts: RunArtifactInfo[] | null = null; // one listing per run, fetched lazily
      for (let attempt = 1; attempt <= run.runAttempt; attempt++) {
        if (stored.has(`${run.id}:${attempt}`)) continue;
        const info = attempt === run.runAttempt ? run : await github.getWorkflowRunAttempt(repo, run.id, attempt);
        if (isIgnoredRun(info, inst.repo_full_name)) continue;
        artifacts ??= await github.listRunArtifacts(repo, run.id);
        const outcome = await this.ingestAttempt(github, ctxInst, info, attempt, artifacts);
        if (outcome === 'ingested') tally.ingested++;
        if (outcome === 'rejected') tally.rejected++;
      }
    }
  }

  private async ingestAttempt(
    github: GitHubClient,
    inst: InstallationRecord,
    run: WorkflowRunInfo,
    attempt: number,
    artifacts: RunArtifactInfo[],
  ): Promise<'ingested' | 'rejected' | 'duplicate'> {
    const { store } = this.deps;
    const repo = splitRepo(inst.repo_full_name);
    const ranAt = new Date(run.createdAt);
    const prNumber = run.prNumbers[0] ?? null;

    const reject = async (reason: CiRejectReason): Promise<'rejected' | 'duplicate'> =>
      (await store.insertRejected({
        workspaceId: inst.workspaceId,
        installationId: inst.id,
        agentId: inst.agent_id,
        repoId: inst.repo_id,
        repoFullName: inst.repo_full_name,
        githubRunId: run.id,
        runAttempt: attempt,
        prNumber,
        headSha: run.headSha,
        ranAt,
        reason,
        conclusion: run.conclusion,
        runUrl: run.htmlUrl,
      }))
        ? 'rejected'
        : 'duplicate';

    // Names repeat across attempts: take this attempt's, newest id first.
    const name = `${CI_RESULT_ARTIFACT_PREFIX}${attempt}`;
    const artifact = artifacts
      .filter((a) => a.name === name)
      .sort((a, b) => b.id - a.id)[0];
    if (!artifact || artifact.expired) return reject('no_artifact'); // AC-111
    if (artifact.sizeInBytes > CI_MAX_ARTIFACT_BYTES) return reject('too_large'); // AC-110, no download

    let zip: Uint8Array;
    try {
      zip = await github.downloadArtifactZip(repo, artifact.id, CI_MAX_ARTIFACT_BYTES);
    } catch (err) {
      if (err instanceof ArtifactTooLargeError) return reject('too_large');
      throw err;
    }
    const file = readResultFile(zip);
    if (!file.ok) return reject(file.reason);

    const verdict = validateArtifact({
      rawJson: file.rawJson,
      sizeBytes: file.sizeBytes,
      run: { id: run.id, runAttempt: attempt, headSha: run.headSha, path: run.path, prNumbers: run.prNumbers },
      installation: { agentSlug: inst.agent_slug, githubRepoId: inst.github_repo_id },
    });
    if (!verdict.ok) return reject(verdict.reason);
    const a = verdict.artifact;

    const jobs = await github.listRunAttemptJobs(repo, run.id, attempt);
    const jobUrl = jobs[0]?.htmlUrl ?? null;
    const inserted = await store.insertAccepted({
      workspaceId: inst.workspaceId,
      installationId: inst.id,
      agentId: inst.agent_id,
      repoId: inst.repo_id,
      repoFullName: inst.repo_full_name,
      githubRunId: run.id,
      runAttempt: attempt,
      prNumber: a.pr_number,
      headSha: a.head_sha,
      ranAt,
      status: outcomeOf(a),
      verdict: a.verdict,
      runnerVersion: a.runner_version, // AC-136
      counts: a.counts,
      findings: a.findings,
      findingsCount: a.findings_count,
      costUsd: a.cost_usd,
      durationMs: a.duration_ms,
      runUrl: run.htmlUrl,
      jobUrl,
      agentRun: toAgentRunValues(a, { workspaceId: inst.workspaceId, agentId: inst.agent_id, ranAt }),
      trace: toRunTrace(a, { agentName: inst.agent_name, installationId: inst.id, jobUrl }),
    });
    return inserted ? 'ingested' : 'duplicate';
  }
}

/** AC-112: fork-PR runs and skipped jobs get no record and no notice. */
function isIgnoredRun(run: WorkflowRunInfo, repoFullName: string): boolean {
  return run.headRepoFullName !== repoFullName || run.conclusion === 'skipped';
}

function resetAtOf(err: RateLimitError, now: Date): Date {
  const raw = (err.details as { reset_at?: string | null } | undefined)?.reset_at;
  const d = raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : new Date(now.getTime() + UNAVAILABLE_RETRY_MS);
}
