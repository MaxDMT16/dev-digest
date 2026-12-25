import { describe, it, expect } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  CI_RESULT_FILE,
  CI_SYNC_INTERVAL_MS,
  RunTrace,
  ciWorkflowPath,
  type CiResultArtifact,
  type CiRun,
  type CiRunNotice,
  type WorkflowRunInfo,
} from '@devdigest/shared';
import { MockGitHubClient, type MockGitHubOptions } from '../src/adapters/mocks.js';
import { CiRunsService } from '../src/modules/ci-runs/service.js';
import { toInstallationDto } from '../src/modules/ci-runs/helpers.js';
import type {
  AcceptedRunInsert,
  CheckPatch,
  CiRunsStore,
  InstallationRecord,
  RejectedRunInsert,
} from '../src/modules/ci-runs/types.js';
import { ConfigError, ExternalServiceError, GitHubAccessError, RateLimitError } from '../src/platform/errors.js';

const WS = 'ws-1';
const REPO = 'acme/payments-api';
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const RUNNER = '1.0.0+3f9c2a71b0de';
const NOW = new Date('2026-12-19T12:00:00Z');
const ACTIVATED = new Date('2026-12-10T00:00:00Z');
const CREATED = '2026-12-15T10:00:00Z';

function inst(over: Partial<InstallationRecord> & { agent_slug?: string } = {}): InstallationRecord {
  const slug = over.agent_slug ?? 'security-reviewer';
  return {
    id: `inst-${slug}`,
    agent_id: `agent-${slug}`,
    agent_name: slug,
    agent_slug: slug,
    repo_id: 'repo-1',
    repo_full_name: REPO,
    github_repo_id: 1001,
    target: 'gha',
    triggers: ['opened'],
    post_as: 'github_review',
    manifest_version: 1,
    workflow_template_version: 1,
    runner_version: RUNNER,
    install_mode: 'zip',
    state: 'active',
    pr_url: null,
    branch: null,
    workflow_path: ciWorkflowPath(slug),
    installed_at: ACTIVATED.toISOString(),
    outdated: false,
    latest_run: null,
    check: { state: 'never', last_success_at: null, next_check_at: null },
    workspaceId: WS,
    prNumber: null,
    activatedAt: ACTIVATED,
    lastCheckedAt: null,
    installedAtDate: ACTIVATED,
    ...over,
  };
}

/** In-memory CiRunsStore: same unique key and filters as the repository, nothing else. */
class FakeStore implements CiRunsStore {
  installations: InstallationRecord[];
  accepted: (AcceptedRunInsert & { id: string })[] = [];
  rejected: (RejectedRunInsert & { id: string })[] = [];
  agentRuns: AcceptedRunInsert['agentRun'][] = [];
  constructor(installations: InstallationRecord[]) {
    this.installations = installations;
  }
  async listInstallations() {
    return this.installations.map((i) => ({ ...i }));
  }
  private find(id: string) {
    return this.installations.find((i) => i.id === id)!;
  }
  async updateCheck(id: string, p: CheckPatch) {
    const i = this.find(id);
    i.check = {
      state: p.checkState,
      last_success_at: p.lastSuccessAt ? p.lastSuccessAt.toISOString() : i.check.last_success_at,
      next_check_at: p.nextCheckAt ? p.nextCheckAt.toISOString() : null,
    };
    i.lastCheckedAt = p.lastCheckedAt;
  }
  async activate(id: string, at: Date) {
    const i = this.find(id);
    i.state = 'active';
    i.activatedAt = at;
  }
  async markPrClosed(id: string) {
    this.find(id).state = 'pr_closed';
  }
  async setGithubRepoId(id: string, n: number) {
    this.find(id).github_repo_id = n;
  }
  private has(repoId: string, run: number, attempt: number) {
    return [...this.accepted, ...this.rejected].some(
      (r) => r.repoId === repoId && r.githubRunId === run && r.runAttempt === attempt,
    );
  }
  async storedAttempts(repoId: string, ids: number[]) {
    const out = new Set<string>();
    for (const r of [...this.accepted, ...this.rejected]) {
      if (r.repoId === repoId && ids.includes(r.githubRunId)) out.add(`${r.githubRunId}:${r.runAttempt}`);
    }
    return out;
  }
  async insertAccepted(i: AcceptedRunInsert) {
    if (this.has(i.repoId, i.githubRunId, i.runAttempt)) return false;
    this.agentRuns.push(i.agentRun);
    this.accepted.push({ ...i, id: `run-${this.accepted.length + 1}` });
    return true;
  }
  async insertRejected(i: RejectedRunInsert) {
    if (this.has(i.repoId, i.githubRunId, i.runAttempt)) return false;
    this.rejected.push({ ...i, id: `notice-${this.rejected.length + 1}` });
    return true;
  }
  async listRuns(_ws: string, q: { agentId?: string; limit: number }) {
    const ok = (agentId: string) => !q.agentId || agentId === q.agentId;
    const byTime = <T extends { ranAt: Date }>(a: T, b: T) => b.ranAt.getTime() - a.ranAt.getTime();
    const runs: CiRun[] = this.accepted
      .filter((r) => ok(r.agentId))
      .sort(byTime)
      .slice(0, q.limit)
      .map((r) => ({
        id: r.id,
        installation_id: this.installations.some((i) => i.id === r.installationId) ? r.installationId : null,
        agent: { id: r.agentId, name: r.agentId },
        repo_id: r.repoId,
        repo_full_name: r.repoFullName,
        pr_number: r.prNumber,
        pr_github_url: `https://github.com/${r.repoFullName}/pull/${r.prNumber}`,
        studio_pr_id: null,
        outcome: r.status,
        verdict: r.verdict as CiRun['verdict'],
        findings_count: r.findingsCount,
        counts: r.counts,
        runner_version: r.runnerVersion,
        cost_usd: r.costUsd,
        duration_ms: r.durationMs,
        job_url: r.jobUrl,
        run_url: r.runUrl,
        run_attempt: r.runAttempt,
        ran_at: r.ranAt.toISOString(),
        findings: r.findings,
      }));
    const notices: CiRunNotice[] = this.rejected
      .filter((r) => ok(r.agentId))
      .sort(byTime)
      .slice(0, q.limit)
      .map((r) => ({
        id: r.id,
        repo_full_name: r.repoFullName,
        agent_id: r.agentId,
        agent_name: r.agentId,
        pr_number: r.prNumber,
        run_url: r.runUrl,
        run_attempt: r.runAttempt,
        reason: r.reason,
        conclusion: r.conclusion,
        ran_at: r.ranAt.toISOString(),
      }));
    return { runs, notices };
  }
}

// ---------------------------------------------------------------- GitHub fixtures

function run(over: Partial<WorkflowRunInfo> & { slug?: string } = {}): WorkflowRunInfo {
  return {
    id: 100,
    runAttempt: 1,
    headSha: SHA,
    headRepoFullName: REPO,
    path: ciWorkflowPath(over.slug ?? 'security-reviewer'),
    htmlUrl: `https://github.com/${REPO}/actions/runs/${over.id ?? 100}`,
    conclusion: 'success',
    prNumbers: [482],
    createdAt: CREATED,
    ...over,
  };
}

function artifact(r: WorkflowRunInfo, attempt: number, over: Partial<CiResultArtifact> = {}): CiResultArtifact {
  const slug = over.agent_slug ?? 'security-reviewer';
  return {
    schema_version: 1,
    agent_slug: slug,
    manifest_version: 1,
    workflow_template_version: 1,
    runner_version: RUNNER,
    model: 'deepseek/deepseek-v4-flash',
    skills: [],
    ci_fail_on: 'critical',
    gate_triggered: false,
    repository_id: 1001,
    repository: REPO,
    pr_number: 482,
    head_sha: SHA,
    workflow_ref: `${REPO}/${ciWorkflowPath(slug)}@refs/pull/482/merge`,
    workflow_run_id: r.id,
    run_attempt: attempt,
    verdict: 'approve',
    counts: { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 },
    findings_count: 0,
    findings: [],
    cost_usd: null,
    tokens_in: null,
    tokens_out: null,
    duration_ms: 900,
    ...over,
  };
}

const zipOf = (a: unknown) => zipSync({ [CI_RESULT_FILE]: strToU8(typeof a === 'string' ? a : JSON.stringify(a)) });

/** Artifact id scheme: runId * 10 + attempt. */
function withArtifacts(
  r: WorkflowRunInfo,
  items: Array<{ attempt: number; art?: unknown; zip?: Uint8Array; sizeInBytes?: number; expired?: boolean }>,
): Pick<MockGitHubOptions, 'runArtifacts' | 'artifactBytes'> {
  const runArtifacts: NonNullable<MockGitHubOptions['runArtifacts']> = { [r.id]: [] };
  const artifactBytes: NonNullable<MockGitHubOptions['artifactBytes']> = {};
  for (const it of items) {
    const id = r.id * 10 + it.attempt;
    const zip = it.zip ?? zipOf(it.art);
    runArtifacts[r.id]!.push({
      id,
      name: `devdigest-result-${it.attempt}`,
      sizeInBytes: it.sizeInBytes ?? zip.byteLength,
      expired: it.expired ?? false,
    });
    artifactBytes[id] = zip;
  }
  return { runArtifacts, artifactBytes };
}

function make(
  installations: InstallationRecord[],
  gh: MockGitHubOptions,
  opts: { github?: () => Promise<MockGitHubClient>; now?: { d: Date } } = {},
) {
  const store = new FakeStore(installations);
  const mock = new MockGitHubClient(gh);
  const clock = opts.now ?? { d: NOW };
  const svc = new CiRunsService({
    store,
    github: opts.github ?? (async () => mock),
    clock: { now: () => clock.d },
  });
  return { store, mock, svc, clock };
}

const methods = (m: MockGitHubClient) => m.calls.map((c) => c.method);

describe('CiRunsService.sync: ingest', () => {
  it('stores a completed run without artifact as a no_artifact notice with the conclusion and PR (AC-111)', async () => {
    const r = run({ conclusion: 'failure' });
    const { store, svc } = make([inst()], { workflowRuns: [r] });
    const res = await svc.sync(WS, {});
    // Expected: a notice, no agent run, no accepted row.
    expect(res).toMatchObject({ ingested: 0, rejected: 1 });
    expect(store.rejected).toHaveLength(1);
    expect(store.rejected[0]).toMatchObject({ reason: 'no_artifact', conclusion: 'failure', prNumber: 482 });
    expect(store.agentRuns).toHaveLength(0);
    expect(store.accepted).toHaveLength(0);
  });

  it('treats an expired artifact as no_artifact', async () => {
    const r = run();
    const { store, svc } = make([inst()], { workflowRuns: [r], ...withArtifacts(r, [{ attempt: 1, art: artifact(r, 1), expired: true }]) });
    await svc.sync(WS, {});
    // Expected: expired = missing.
    expect(store.rejected[0]?.reason).toBe('no_artifact');
  });

  it('ignores fork runs and skipped runs: no row, no notice (AC-112)', async () => {
    const fork = run({ id: 1, headRepoFullName: 'someone/payments-api' });
    const forkGone = run({ id: 2, headRepoFullName: null });
    const skipped = run({ id: 3, conclusion: 'skipped' });
    const { store, mock, svc } = make([inst()], { workflowRuns: [fork, forkGone, skipped] });
    const res = await svc.sync(WS, {});
    // Expected: nothing stored and no artifact lookups for them.
    expect(res).toMatchObject({ ingested: 0, rejected: 0 });
    expect(store.accepted).toHaveLength(0);
    expect(store.rejected).toHaveLength(0);
    expect(methods(mock)).not.toContain('listRunArtifacts');
  });

  it('accepts an artifact: succeeded / gate_failed by gate_triggered, runner_version stored, cost null kept (AC-113, AC-136, D-storage)', async () => {
    const ok = run({ id: 100 });
    const gate = run({ id: 101, htmlUrl: 'https://github.com/x/actions/runs/101' });
    const gh = {
      workflowRuns: [ok, gate],
      ...withArtifacts(ok, [{ attempt: 1, art: artifact(ok, 1) }]),
      runJobs: { '100:1': [{ id: 7, name: 'devdigest-security-reviewer', htmlUrl: 'https://job/7' }] },
    };
    const g2 = withArtifacts(gate, [
      { attempt: 1, art: artifact(gate, 1, { gate_triggered: true, verdict: 'request_changes', counts: { CRITICAL: 2, WARNING: 0, SUGGESTION: 0 }, findings_count: 2, cost_usd: 0.03 }) },
    ]);
    const { store, svc } = make([inst()], {
      ...gh,
      runArtifacts: { ...gh.runArtifacts, ...g2.runArtifacts },
      artifactBytes: { ...gh.artifactBytes, ...g2.artifactBytes },
    });
    const res = await svc.sync(WS, {});
    // Expected: two accepted rows with the outcome from gate_triggered.
    expect(res).toMatchObject({ ingested: 2, rejected: 0 });
    const byRun = Object.fromEntries(store.accepted.map((a) => [a.githubRunId, a]));
    expect(byRun[100]).toMatchObject({ status: 'succeeded', runnerVersion: RUNNER, costUsd: null, jobUrl: 'https://job/7' });
    expect(byRun[101]).toMatchObject({ status: 'gate_failed', costUsd: 0.03, jobUrl: null });
    // Expected: agent run is a CI run with no PR link and unknown cost kept null; trace parses with the runner version.
    expect(store.agentRuns[0]).toMatchObject({ source: 'ci', prId: null, status: 'done', costUsd: null });
    const trace = RunTrace.parse(byRun[100]!.trace);
    expect(trace.ci?.runner_version).toBe(RUNNER);
    expect(trace.stats.cost_usd).toBeNull();
  });

  it('stores every attempt of a run as its own entry (AC-137)', async () => {
    const r3 = run({ runAttempt: 3 });
    const { store, svc } = make([inst()], {
      workflowRuns: [r3],
      ...withArtifacts(r3, [
        { attempt: 1, art: artifact(r3, 1, { gate_triggered: true }) },
        { attempt: 2, art: artifact(r3, 2) },
        { attempt: 3, art: artifact(r3, 3) },
      ]),
    });
    const res = await svc.sync(WS, {});
    // Expected: attempts 1..3 stored, 1 via getWorkflowRunAttempt.
    expect(res.ingested).toBe(3);
    expect(store.accepted.map((a) => a.runAttempt).sort()).toEqual([1, 2, 3]);
    const list = await svc.listRuns(WS, {});
    expect(list.runs.map((x) => x.run_attempt).sort()).toEqual([1, 2, 3]);
  });

  it('is idempotent: a second sync inserts nothing and fetches no artifacts', async () => {
    const r = run();
    const { store, mock, svc, clock } = make([inst()], { workflowRuns: [r], ...withArtifacts(r, [{ attempt: 1, art: artifact(r, 1) }]) });
    await svc.sync(WS, {});
    clock.d = new Date(NOW.getTime() + 2 * CI_SYNC_INTERVAL_MS);
    mock.calls.length = 0;
    const second = await svc.sync(WS, {});
    // Expected: same counts in the store, nothing ingested, no download.
    expect(second.ingested).toBe(0);
    expect(store.accepted).toHaveLength(1);
    expect(methods(mock)).not.toContain('downloadArtifactZip');
  });

  it('picks the artifact of this attempt, newest id first when names repeat', async () => {
    const r = run();
    const good = artifact(r, 1);
    const stale = artifact(r, 1, { gate_triggered: true });
    const { store, svc } = make([inst()], {
      workflowRuns: [r],
      runArtifacts: {
        [r.id]: [
          { id: 1, name: 'devdigest-result-1', sizeInBytes: 10, expired: false },
          { id: 2, name: 'devdigest-result-1', sizeInBytes: 10, expired: false },
        ],
      },
      artifactBytes: { 1: zipOf(stale), 2: zipOf(good) },
    });
    await svc.sync(WS, {});
    // Expected: id 2 (the newest) is used.
    expect(store.accepted[0]?.status).toBe('succeeded');
  });

  it('rejects a credential in the artifact: notice, no agent run, reason carries no value (AC-24)', async () => {
    const r = run();
    const fake = 'sk-or-v1-' + 'a1b2c3d4e5f6a7b8c9d0e1f2';
    const { store, svc } = make([inst()], { workflowRuns: [r], ...withArtifacts(r, [{ attempt: 1, art: artifact(r, 1, { model: fake }) }]) });
    await svc.sync(WS, {});
    // Expected: credential reason, nothing from the artifact stored anywhere.
    expect(store.rejected[0]?.reason).toBe('credential');
    expect(store.agentRuns).toHaveLength(0);
    expect(JSON.stringify(store.rejected)).not.toContain(fake);
  });

  it('rejects an oversized zip before download and a bomb entry after (AC-110)', async () => {
    const big = run({ id: 200 });
    const bomb = run({ id: 201 });
    const gh = withArtifacts(big, [{ attempt: 1, art: {}, sizeInBytes: 6 * 1024 * 1024 }]);
    const gb = withArtifacts(bomb, [{ attempt: 1, zip: zipSync({ [CI_RESULT_FILE]: new Uint8Array(6 * 1024 * 1024) }) }]);
    const { store, mock, svc } = make([inst()], {
      workflowRuns: [big, bomb],
      runArtifacts: { ...gh.runArtifacts, ...gb.runArtifacts },
      artifactBytes: { ...gh.artifactBytes, ...gb.artifactBytes },
    });
    await svc.sync(WS, {});
    // Expected: both too_large, and the listed-too-big one never downloaded.
    expect(store.rejected.map((n) => [n.githubRunId, n.reason]).sort()).toEqual([[200, 'too_large'], [201, 'too_large']]);
    expect(mock.calls.filter((c) => c.method === 'downloadArtifactZip').map((c) => c.args[1])).toEqual([2011]);
  });

  it('maps validation failures to their reasons', async () => {
    const r1 = run({ id: 301 });
    const r2 = run({ id: 302 });
    const r3 = run({ id: 303 });
    const a1 = withArtifacts(r1, [{ attempt: 1, art: artifact(r1, 1, { repository_id: 5 }) }]);
    const a2 = withArtifacts(r2, [{ attempt: 1, art: artifact(r2, 1, { head_sha: 'b'.repeat(40) }) }]);
    const a3 = withArtifacts(r3, [{ attempt: 1, art: '{"nope":1}' }]);
    const { store, svc } = make([inst()], {
      workflowRuns: [r1, r2, r3],
      runArtifacts: { ...a1.runArtifacts, ...a2.runArtifacts, ...a3.runArtifacts },
      artifactBytes: { ...a1.artifactBytes, ...a2.artifactBytes, ...a3.artifactBytes },
    });
    await svc.sync(WS, {});
    // Expected: repository / commit / schema reasons.
    const reasons = Object.fromEntries(store.rejected.map((n) => [n.githubRunId, n.reason]));
    expect(reasons).toEqual({ 301: 'repository_mismatch', 302: 'commit_mismatch', 303: 'schema' });
  });
});

describe('CiRunsService.sync: installations and states', () => {
  it('a pending installation only checks its PR, never lists runs (AC-116)', async () => {
    const { mock, svc } = make([inst({ state: 'pending', prNumber: 9, activatedAt: null, install_mode: 'pr' })], {
      pullStates: { 9: { state: 'open', mergedAt: null } },
    });
    const res = await svc.sync(WS, {});
    // Expected: one PR state call, nothing else.
    expect(methods(mock)).toEqual(['getPullRequestState']);
    expect(res.checked).toBe(1);
  });

  it('merge activates with activated_at = merged_at and only later runs are listed (AC-117)', async () => {
    const mergedAt = '2026-12-14T08:00:00Z';
    const early = run({ id: 1, createdAt: '2026-12-13T00:00:00Z', conclusion: 'failure' }); // the install PR's own run
    const late = run({ id: 2, createdAt: '2026-12-15T00:00:00Z', conclusion: 'failure' });
    const { store, mock, svc } = make([inst({ state: 'pending', prNumber: 9, activatedAt: null, install_mode: 'pr' })], {
      pullStates: { 9: { state: 'merged', mergedAt } },
      workflowRuns: [early, late],
    });
    await svc.sync(WS, {});
    // Expected: active at the merge time, createdFrom = merge time, the earlier run ignored.
    expect(store.installations[0]).toMatchObject({ state: 'active', activatedAt: new Date(mergedAt) });
    const list = mock.calls.find((c) => c.method === 'listWorkflowRuns')!;
    expect((list.args[2] as { createdFrom: Date }).createdFrom.toISOString()).toBe(new Date(mergedAt).toISOString());
    expect(store.rejected.map((n) => n.githubRunId)).toEqual([2]);
  });

  it('a PR closed without merge becomes pr_closed (AC-118), and is never called again', async () => {
    const { store, mock, svc, clock } = make([inst({ state: 'pending', prNumber: 9, activatedAt: null, install_mode: 'pr' })], {
      pullStates: { 9: { state: 'closed', mergedAt: null } },
    });
    await svc.sync(WS, {});
    // Expected: state flips, no run listing.
    expect(store.installations[0]?.state).toBe('pr_closed');
    expect(methods(mock)).toEqual(['getPullRequestState']);
    mock.calls.length = 0;
    clock.d = new Date(NOW.getTime() + 10 * CI_SYNC_INTERVAL_MS);
    const res = await svc.sync(WS, { force: true });
    // Expected: no GitHub call at all.
    expect(mock.calls).toHaveLength(0);
    expect(res.checked).toBe(0);
  });

  it('lists runs of a zip-installed (active) installation from its activation (AC-140)', async () => {
    const r = run({ conclusion: 'failure' });
    const { mock, store, svc } = make([inst({ install_mode: 'zip' })], { workflowRuns: [r] });
    await svc.sync(WS, {});
    // Expected: the run was listed for the agent's own workflow file and stored.
    const list = mock.calls.find((c) => c.method === 'listWorkflowRuns')!;
    expect(list.args[1]).toBe('devdigest-review-security-reviewer.yml');
    expect(store.rejected).toHaveLength(1);
  });

  it('backfills github_repo_id when it is unknown', async () => {
    const { store, svc } = make([inst({ github_repo_id: null })], { repoInfo: { id: 1001, fullName: REPO, defaultBranch: 'main' } });
    await svc.sync(WS, {});
    // Expected: stored from getRepoInfo.
    expect(store.installations[0]?.github_repo_id).toBe(1001);
  });

  it('two installations in one repo: per workflow file, one pass, one interval; another agent workflow is workflow_mismatch (A2)', async () => {
    const a = inst({ agent_slug: 'security-reviewer' });
    const b = inst({ agent_slug: 'test-quality-reviewer' });
    const rb = run({ id: 400, slug: 'test-quality-reviewer' });
    const ra = run({ id: 401 });
    const { store, mock, svc } = make([a, b], {
      workflowRuns: {
        'devdigest-review-security-reviewer.yml': [ra],
        'devdigest-review-test-quality-reviewer.yml': [rb],
      },
      // Agent B's workflow produced an artifact claiming to be agent A's, and A's run holds B's workflow ref.
      ...withArtifacts(rb, [{ attempt: 1, art: artifact(rb, 1, { agent_slug: 'test-quality-reviewer' }) }]),
    });
    const res = await svc.sync(WS, {});
    // Expected: both workflow files listed in the same pass; the repo counts as one check.
    expect(res.checked).toBe(1);
    expect(mock.calls.filter((c) => c.method === 'listWorkflowRuns').map((c) => c.args[1])).toEqual([
      'devdigest-review-security-reviewer.yml',
      'devdigest-review-test-quality-reviewer.yml',
    ]);
    // Expected: B's run is accepted for B only; A's run has no artifact.
    expect(store.accepted.map((x) => [x.githubRunId, x.agentId])).toEqual([[400, 'agent-test-quality-reviewer']]);
    expect(store.rejected.map((x) => [x.githubRunId, x.reason])).toEqual([[401, 'no_artifact']]);

    // A run of B's workflow returned for A's file is rejected as workflow_mismatch.
    const cross = run({ id: 500, slug: 'test-quality-reviewer' });
    const m = make([inst()], { workflowRuns: [cross], ...withArtifacts(cross, [{ attempt: 1, art: artifact(cross, 1) }]) });
    await m.svc.sync(WS, {});
    expect(m.store.rejected[0]?.reason).toBe('workflow_mismatch');
  });

  it('no live installation: no GitHub call at all, even without a token', async () => {
    const { mock, svc } = make([inst({ state: 'pr_closed' })], {}, { github: async () => { throw new ConfigError('no token'); } });
    const res = await svc.sync(WS, {});
    // Expected: neutral result.
    expect(mock.calls).toHaveLength(0);
    expect(res).toMatchObject({ checked: 0, ingested: 0, rejected: 0 });
  });
});

describe('CiRunsService.sync: intervals and failures', () => {
  it('skips a repository checked less than 60 s ago, force overrides it (AC-115, AC-70)', async () => {
    const { mock, svc } = make([inst({ lastCheckedAt: new Date(NOW.getTime() - 30_000) })], {});
    const skipped = await svc.sync(WS, {});
    // Expected: skipped without any call.
    expect(skipped.checked).toBe(0);
    expect(mock.calls).toHaveLength(0);
    const forced = await svc.sync(WS, { force: true });
    expect(forced.checked).toBe(1);
    expect(methods(mock)).toContain('listWorkflowRuns');
  });

  it('records ok + last_success_at + next_check_at after a pass', async () => {
    const { svc } = make([inst()], {});
    const res = await svc.sync(WS, {});
    // Expected: host ok, next check one interval later.
    expect(res.host).toEqual({
      state: 'ok',
      last_success_at: NOW.toISOString(),
      next_check_at: new Date(NOW.getTime() + CI_SYNC_INTERVAL_MS).toISOString(),
    });
  });

  it('rate limit: host backoff, no further GitHub calls until the reset, status rate_limited (AC-77)', async () => {
    const reset = new Date(NOW.getTime() + 600_000);
    const a = inst({ agent_slug: 'security-reviewer', repo_id: 'repo-1' });
    const b = inst({ agent_slug: 'other', repo_id: 'repo-2', repo_full_name: 'acme/other' });
    const { store, mock, svc, clock } = make([a, b], { errors: { listWorkflowRuns: new RateLimitError('limited', { reset_at: reset.toISOString() }) } });
    const res = await svc.sync(WS, {});
    // Expected: one call only (second repo not attempted), both installations marked.
    expect(mock.calls).toHaveLength(1);
    expect(res.host).toMatchObject({ state: 'rate_limited', next_check_at: reset.toISOString() });
    expect(store.installations.map((i) => i.check.state)).toEqual(['rate_limited', 'rate_limited']);
    // Expected: forced sync before the reset makes no call.
    const again = await svc.sync(WS, { force: true });
    expect(mock.calls).toHaveLength(1);
    expect(again.host.state).toBe('rate_limited');
    // Expected: after the reset requests resume.
    clock.d = new Date(reset.getTime() + 1000);
    await svc.sync(WS, { force: true });
    expect(mock.calls.length).toBeGreaterThan(1);
  });

  it('GitHub unreachable: github_unavailable with next_check_at now + 60 s', async () => {
    const { svc } = make([inst()], { errors: { listWorkflowRuns: new ExternalServiceError('down') } });
    const res = await svc.sync(WS, {});
    // Expected: state and retry time.
    expect(res.host).toMatchObject({ state: 'github_unavailable', next_check_at: new Date(NOW.getTime() + 60_000).toISOString() });
  });

  it('no token: every installation no_token, zero GitHub calls (AC-78)', async () => {
    const { store, mock, svc } = make([inst()], {}, { github: async () => { throw new ConfigError('no token'); } });
    const res = await svc.sync(WS, {});
    // Expected: no_token and no calls.
    expect(res.host.state).toBe('no_token');
    expect(store.installations[0]?.check.state).toBe('no_token');
    expect(mock.calls).toHaveLength(0);
  });

  it('403 on one repo: no_access for that repo only, the other is still checked (AC-78)', async () => {
    const a = inst({ agent_slug: 'security-reviewer', repo_id: 'repo-1' });
    const b = inst({ agent_slug: 'other', repo_id: 'repo-2', repo_full_name: 'acme/other' });
    const { store, mock, svc } = make([a, b], {});
    const orig = mock.listWorkflowRuns.bind(mock);
    mock.listWorkflowRuns = async (repo, file, o) => {
      if (repo.name === 'payments-api') {
        mock.calls.push({ method: 'listWorkflowRuns', args: [repo, file, o] });
        throw new GitHubAccessError();
      }
      return orig(repo, file, o);
    };
    await svc.sync(WS, {});
    // Expected: only repo-1 is no_access.
    expect(store.installations.map((i) => i.check.state)).toEqual(['no_access', 'ok']);
  });

  it('single flight per workspace, cleared in finally so a failed run does not block the next', async () => {
    let n = 0;
    const store = new FakeStore([inst()]);
    const svc = new CiRunsService({
      store,
      github: async () => {
        n++;
        if (n === 1) throw new Error('boom');
        return new MockGitHubClient({});
      },
      clock: { now: () => NOW },
    });
    const first = svc.sync(WS, {});
    const same = svc.sync(WS, {});
    // Expected: concurrent callers share one promise, which fails.
    expect(same).toBe(first);
    await expect(first).rejects.toThrow('boom');
    // Expected: the next call runs normally.
    await expect(svc.sync(WS, {})).resolves.toMatchObject({ checked: 1 });
  });
});

describe('CiRunsService.listRuns', () => {
  async function seeded() {
    const a = inst({ agent_slug: 'security-reviewer' });
    const b = inst({ agent_slug: 'test-quality-reviewer' });
    const ra = run({ id: 600 });
    const rb = run({ id: 601, slug: 'test-quality-reviewer', conclusion: 'failure' });
    const m = make([a, b], {
      workflowRuns: {
        'devdigest-review-security-reviewer.yml': [ra],
        'devdigest-review-test-quality-reviewer.yml': [rb],
      },
      ...withArtifacts(ra, [{ attempt: 1, art: artifact(ra, 1) }]),
    });
    await m.svc.sync(WS, {});
    return m;
  }

  it('filters runs and notices by agent (AC-143)', async () => {
    const { svc } = await seeded();
    const sec = await svc.listRuns(WS, { agent_id: 'agent-security-reviewer' });
    const tq = await svc.listRuns(WS, { agent_id: 'agent-test-quality-reviewer' });
    // Expected: A has its run and no notice; B has only its notice.
    expect(sec.runs).toHaveLength(1);
    expect(sec.notices).toHaveLength(0);
    expect(tq.runs).toHaveLength(0);
    expect(tq.notices.map((n) => n.reason)).toEqual(['no_artifact']);
    // Expected: unfiltered returns both, plus installations.
    const all = await svc.listRuns(WS, {});
    expect(all.runs).toHaveLength(1);
    expect(all.notices).toHaveLength(1);
    expect(all.installations).toHaveLength(2);
  });

  it('keeps runs of a removed installation (AC-141) and sync never deletes (AC-138)', async () => {
    const { store, svc, clock } = await seeded();
    const before = store.accepted.length + store.rejected.length;
    store.installations.splice(0, store.installations.length); // both installations removed
    clock.d = new Date(NOW.getTime() + 5 * CI_SYNC_INTERVAL_MS);
    await svc.sync(WS, { force: true });
    const res = await svc.listRuns(WS, {});
    // Expected: runs and notices still listed, now without an installation; counts never shrink.
    expect(res.runs[0]).toMatchObject({ installation_id: null, agent: { id: 'agent-security-reviewer' } });
    expect(res.notices).toHaveLength(1);
    expect(store.accepted.length + store.rejected.length).toBe(before);
  });

  it('applies the limit and keeps the public installation DTO free of sync-only columns', async () => {
    const { svc } = await seeded();
    const res = await svc.listRuns(WS, { limit: 1 });
    // Expected: no leaked internals.
    expect(Object.keys(res.installations[0]!)).not.toContain('workspaceId');
    expect(Object.keys(toInstallationDto(inst()))).not.toContain('activatedAt');
  });

  it('has no LLM dependency (AC-79)', () => {
    const { svc } = make([], {});
    // Expected: deps are store, github and clock only.
    expect(Object.keys((svc as unknown as { deps: object }).deps).sort()).toEqual(['clock', 'github', 'store']);
  });
});
