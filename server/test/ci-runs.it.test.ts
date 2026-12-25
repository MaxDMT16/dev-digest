// Covers (SPEC-04 Export to CI, ci-runs module: POST /ci/sync + GET /ci/runs, real Postgres, mock GitHub):
// - D-storage  an accepted artifact -> exactly one agent_runs (source 'ci', pr_id null, no run_skills) + one run_traces
//              (trace.ci with versions, model, skills, runner_version, head sha) + one ci_runs linked by agent_run_id
// - AC-73  trace.ci fields incl. runner_version
// - AC-74  a second sync inserts nothing
// - AC-78  no token -> `no_token` check state, no ingest (no client can even be built)
// - AC-79  no LLM provider is called (spy on every provider id, checked after each test)
// - AC-81  `studio_pr_id` set for the seeded PR #482, null for a PR the studio does not know
// - AC-110 two per-agent workflows in one repo: each run linked to its own installation; a cross-workflow artifact
//          is rejected with `workflow_mismatch`
// - AC-111 a completed run without an artifact -> notice with the conclusion and no agent run
// - AC-116 a pending installation only reads its install PR
// - AC-117 a merged install PR activates the installation; a run created before the merge is never listed
// - AC-137 attempts 1..n are stored as separate entries
// - AC-138 repeated syncs never reduce any row count
// - AC-141 an accepted ci_runs row whose agent_run_id became NULL is still returned by GET /ci/runs
// - AC-143 `?agent_id=` filters both runs and notices
// - AC-144 an artifact with a credential is rejected, no agent run, no value stored or returned
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { CI_RESULT_FILE, ciWorkflowPath, type CiResultArtifact, type WorkflowRunInfo } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockLLMProvider, MockSecretsProvider, type MockGitHubOptions } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const RUNNER = '1.0.0+3f9c2a71b0de';
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
// Far-future fixed instants: the server clock is real, activation of a zip install is "now".
const T1 = '2031-01-10T10:00:00Z';
const FAKE_KEY = 'sk-or-v1-' + 'a1b2c3d4e5'.repeat(5);
const zero = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };

d('CI runs sync and listing (integration)', () => {
  let pg: PgFixture;
  let ws: string;
  let seq = 0;
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  const llmSpies: MockLLMProvider[] = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
  });
  beforeEach(async () => {
    // Other tests' installations must not take part in this test's sync.
    await pg.handle.db.delete(t.ciInstallations);
  });
  afterEach(async () => {
    const calls = llmSpies.flatMap((s) => s.calls);
    llmSpies.length = 0;
    while (apps.length) await apps.pop()!.close();
    // AC-79: sync and listing never called a model, whatever the provider id.
    expect(calls).toEqual([]);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  async function startApp(o: { github?: MockGitHubClient | null; secrets?: MockSecretsProvider } = {}) {
    const llm = {
      openai: new MockLLMProvider('openai'),
      anthropic: new MockLLMProvider('anthropic'),
      openrouter: new MockLLMProvider('openai'),
    };
    llmSpies.push(llm.openai, llm.anthropic, llm.openrouter);
    const app = await buildApp({
      config: config(),
      db: db(),
      overrides: { llm, ...(o.github ? { github: o.github } : {}), ...(o.secrets ? { secrets: o.secrets } : {}) },
    });
    apps.push(app);
    return app;
  }
  type App = Awaited<ReturnType<typeof startApp>>;
  const sync = async (app: App) => (await app.inject({ method: 'POST', url: '/ci/sync', payload: { force: true } })).json();
  const runsOf = async (app: App, q = '') => (await app.inject({ method: 'GET', url: `/ci/runs?limit=200${q}` })).json();

  // ------------------------------------------------------------------ fixtures

  interface World {
    repo: typeof t.repos.$inferSelect;
    githubRepoId: number;
    agents: Array<typeof t.agents.$inferSelect>;
    installs: Array<typeof t.ciInstallations.$inferSelect>;
  }
  /** One repo, one agent + installation per slug (all `active` zip installs unless `state` says otherwise). */
  async function world(slugs: string[], over: { state?: 'active' | 'pending'; prNumber?: number } = {}): Promise<World> {
    const n = ++seq;
    const githubRepoId = 5000 + n;
    const [repo] = await db()
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: `sync${n}`, fullName: `acme/sync${n}` })
      .returning();
    const agents: World['agents'] = [];
    const installs: World['installs'] = [];
    for (const slug of slugs) {
      const [a] = await db()
        .insert(t.agents)
        .values({ workspaceId: ws, name: slug, provider: 'openrouter', model: 'deepseek/deepseek-v4-flash', systemPrompt: 'p', strategy: 'auto', ciFailOn: 'critical' })
        .returning();
      const pending = over.state === 'pending';
      const [i] = await db()
        .insert(t.ciInstallations)
        .values({
          workspaceId: ws,
          agentId: a!.id,
          repoId: repo!.id,
          repo: repo!.fullName,
          githubRepoId,
          agentSlug: slug,
          targetType: 'gha',
          triggers: ['opened', 'synchronize'],
          postAs: 'github_review',
          manifestVersion: 1,
          workflowTemplateVersion: 1,
          runnerVersion: RUNNER,
          installedConfig: {},
          installMode: pending ? 'pr' : 'zip',
          state: pending ? 'pending' : 'active',
          prNumber: pending ? (over.prNumber ?? 5) : null,
          prUrl: pending ? `https://github.com/${repo!.fullName}/pull/${over.prNumber ?? 5}` : null,
          branch: pending ? 'devdigest/ci' : null,
          activatedAt: pending ? null : new Date('2026-01-01T00:00:00Z'),
          installedAt: new Date('2026-01-01T00:00:00Z'),
        })
        .returning();
      agents.push(a!);
      installs.push(i!);
    }
    return { repo: repo!, githubRepoId, agents, installs };
  }

  const run = (w: World, over: Partial<WorkflowRunInfo> & { slug: string }): WorkflowRunInfo => ({
    id: 100,
    runAttempt: 1,
    headSha: SHA,
    headRepoFullName: w.repo.fullName,
    path: ciWorkflowPath(over.slug),
    htmlUrl: `https://github.com/${w.repo.fullName}/actions/runs/${over.id ?? 100}`,
    conclusion: 'success',
    prNumbers: [482],
    createdAt: T1,
    ...over,
  });
  const artifact = (w: World, r: WorkflowRunInfo, attempt: number, over: Partial<CiResultArtifact> & { slug?: string } = {}): CiResultArtifact => {
    const slug = over.slug ?? over.agent_slug ?? 'security-reviewer';
    const { slug: _s, ...rest } = over;
    return {
      schema_version: 1,
      agent_slug: slug,
      manifest_version: 1,
      workflow_template_version: 1,
      runner_version: RUNNER,
      model: 'deepseek/deepseek-v4-flash',
      skills: [{ slug: 'lethal-trifecta', version: 2 }],
      ci_fail_on: 'critical',
      gate_triggered: false,
      repository_id: w.githubRepoId,
      repository: w.repo.fullName,
      pr_number: r.prNumbers[0] ?? 482,
      head_sha: SHA,
      workflow_ref: `${w.repo.fullName}/${ciWorkflowPath(slug)}@refs/pull/482/merge`,
      workflow_run_id: r.id,
      run_attempt: attempt,
      verdict: 'approve',
      counts: zero,
      findings_count: 0,
      findings: [],
      cost_usd: null,
      tokens_in: null,
      tokens_out: null,
      duration_ms: 900,
      ...rest,
    };
  };
  type Gh = Required<Pick<MockGitHubOptions, 'runArtifacts' | 'artifactBytes'>>;
  /** Artifact id scheme: runId * 10 + attempt. */
  const withArtifacts = (acc: Gh, r: WorkflowRunInfo, items: Array<{ attempt: number; art: unknown }>): Gh => {
    for (const it of items) {
      const id = r.id * 10 + it.attempt;
      const zip = zipSync({ [CI_RESULT_FILE]: strToU8(JSON.stringify(it.art)) });
      (acc.runArtifacts[r.id] ??= []).push({ id, name: `devdigest-result-${it.attempt}`, sizeInBytes: zip.byteLength, expired: false });
      acc.artifactBytes[id] = zip;
    }
    return acc;
  };
  const noArt = (): Gh => ({ runArtifacts: {}, artifactBytes: {} });
  const fileOf = (slug: string) => `devdigest-review-${slug}.yml`;
  const countRows = async (w: World) => {
    const cr = await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, w.repo.id));
    const ids = cr.map((r) => r.agentRunId).filter((x): x is string => !!x);
    const agentRuns = await db().select().from(t.agentRuns).where(inArray(t.agentRuns.agentId, w.agents.map((a) => a.id)));
    const traces = ids.length ? await db().select().from(t.runTraces).where(inArray(t.runTraces.runId, ids)) : [];
    return { ciRuns: cr.length, agentRuns: agentRuns.length, traces: traces.length };
  };

  // ------------------------------------------------------------------ tests

  it('ingests an accepted artifact as one agent run + one trace + one linked ci_runs row (D-storage, AC-73)', async () => {
    const w = await world(['security-reviewer']);
    const r = run(w, { slug: 'security-reviewer' });
    const art = artifact(w, r, 1, {
      slug: 'security-reviewer',
      gate_triggered: true,
      verdict: 'request_changes',
      counts: { CRITICAL: 1, WARNING: 0, SUGGESTION: 0 },
      findings_count: 1,
      findings: [{ file: 'src/a.ts', start_line: 3, end_line: 4, severity: 'CRITICAL', title: 'Bad thing', category: 'security' }],
      cost_usd: 0.03,
    });
    const gh = new MockGitHubClient({
      workflowRuns: { [fileOf('security-reviewer')]: [r] },
      ...withArtifacts(noArt(), r, [{ attempt: 1, art }]),
      runJobs: { '100:1': [{ id: 7, name: 'devdigest-security-reviewer', htmlUrl: 'https://github.com/x/job/7' }] },
    });
    const app = await startApp({ github: gh });

    const res = await sync(app);
    const [ci] = await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, w.repo.id));
    const [agentRun] = await db().select().from(t.agentRuns).where(eq(t.agentRuns.id, ci!.agentRunId!));
    const [trace] = await db().select().from(t.runTraces).where(eq(t.runTraces.runId, agentRun!.id));
    const skillRows = await db().select().from(t.runSkills).where(eq(t.runSkills.runId, agentRun!.id));
    const counts = await countRows(w);
    const ciTrace = (trace!.trace as { ci: Record<string, unknown>; config: { source: string } });

    // The sync reports one accepted and no rejected run.
    expect([res.ingested, res.rejected]).toEqual([1, 0]);

    // Exactly one agent run, one trace and one ci_runs row exist for the artifact.
    expect(counts).toEqual({ ciRuns: 1, agentRuns: 1, traces: 1 });

    // The agent run is a CI run with no PR link, finished, with the artifact cost.
    expect(agentRun).toMatchObject({ source: 'ci', prId: null, status: 'done', agentId: w.agents[0]!.id, costUsd: 0.03, workspaceId: ws });

    // A CI run injects no studio skills: run_skills is empty.
    expect(skillRows).toEqual([]);

    // The trace carries the CI info: versions, model, skills, runner version, head sha, run id and job url.
    expect(ciTrace.ci).toMatchObject({
      installation_id: w.installs[0]!.id,
      repo: w.repo.fullName,
      pr_number: 482,
      head_sha: SHA,
      manifest_version: 1,
      workflow_template_version: 1,
      model: 'deepseek/deepseek-v4-flash',
      skills: [{ slug: 'lethal-trifecta', version: 2 }],
      runner_version: RUNNER,
      gate_triggered: true,
      workflow_run_id: 100,
      run_attempt: 1,
      job_url: 'https://github.com/x/job/7',
    });

    // The trace marks its source as CI.
    expect(ciTrace.config.source).toBe('ci');

    // The ci_runs row is linked to the installation and the agent run, with the gate outcome.
    expect(ci).toMatchObject({ ciInstallationId: w.installs[0]!.id, agentId: w.agents[0]!.id, agentRunId: agentRun!.id, status: 'gate_failed', runnerVersion: RUNNER, prNumber: 482, githubRunId: 100, runAttempt: 1 });
  });

  it('links each run to its own installation and rejects a cross-workflow artifact as workflow_mismatch (AC-110)', async () => {
    const w = await world(['alpha', 'beta']);
    const ra = run(w, { slug: 'alpha', id: 201 });
    const rb = run(w, { slug: 'beta', id: 202 });
    // Listed under alpha's workflow file, but the run is beta's workflow with beta's artifact.
    const cross = run(w, { slug: 'beta', id: 203, prNumbers: [490] });
    let arts = withArtifacts(noArt(), ra, [{ attempt: 1, art: artifact(w, ra, 1, { slug: 'alpha' }) }]);
    arts = withArtifacts(arts, rb, [{ attempt: 1, art: artifact(w, rb, 1, { slug: 'beta' }) }]);
    arts = withArtifacts(arts, cross, [{ attempt: 1, art: artifact(w, cross, 1, { slug: 'beta' }) }]);
    const gh = new MockGitHubClient({ workflowRuns: { [fileOf('alpha')]: [ra, cross], [fileOf('beta')]: [rb] }, ...arts });
    const app = await startApp({ github: gh });

    const res = await sync(app);
    const rows = await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, w.repo.id));
    const by = (runId: number) => rows.find((r) => r.githubRunId === runId)!;

    // Two accepted, one rejected.
    expect([res.ingested, res.rejected]).toEqual([2, 1]);

    // Alpha's run belongs to alpha's installation and agent.
    expect([by(201).ciInstallationId, by(201).agentId, by(201).status]).toEqual([w.installs[0]!.id, w.agents[0]!.id, 'succeeded']);

    // Beta's run belongs to beta's installation and agent.
    expect([by(202).ciInstallationId, by(202).agentId, by(202).status]).toEqual([w.installs[1]!.id, w.agents[1]!.id, 'succeeded']);

    // The cross-workflow artifact is a rejected notice with the workflow mismatch reason and no agent run.
    expect([by(203).status, by(203).rejectReason, by(203).agentRunId]).toEqual(['rejected', 'workflow_mismatch', null]);

    // Only the two accepted artifacts produced agent runs.
    expect((await countRows(w)).agentRuns).toBe(2);
  });

  it('records a completed run without an artifact as a notice with the conclusion and no agent run (AC-111)', async () => {
    const w = await world(['no-art']);
    const r = run(w, { slug: 'no-art', conclusion: 'failure', prNumbers: [55] });
    const app = await startApp({ github: new MockGitHubClient({ workflowRuns: { [fileOf('no-art')]: [r] } }) });

    const res = await sync(app);
    const body = await runsOf(app, `&agent_id=${w.agents[0]!.id}`);

    // One rejected notice, nothing ingested.
    expect([res.ingested, res.rejected]).toEqual([0, 1]);

    // No accepted run is listed.
    expect(body.runs).toEqual([]);

    // The notice has the reason, the GitHub conclusion, the PR, repository and the run link.
    expect(body.notices).toHaveLength(1);
    expect(body.notices[0]).toMatchObject({
      reason: 'no_artifact',
      conclusion: 'failure',
      pr_number: 55,
      repo_full_name: w.repo.fullName,
      agent_id: w.agents[0]!.id,
      run_url: r.htmlUrl,
    });

    // No agent run was created.
    expect((await countRows(w)).agentRuns).toBe(0);
  });

  it('rejects an artifact with a credential, stores no agent run and never echoes the value (AC-144)', async () => {
    const w = await world(['leaky']);
    const r = run(w, { slug: 'leaky' });
    const art = artifact(w, r, 1, {
      slug: 'leaky',
      findings_count: 1,
      findings: [{ file: 'a.ts', start_line: 1, end_line: 1, severity: 'WARNING', title: `found ${FAKE_KEY} inline`, category: 'security' }],
    });
    const gh = new MockGitHubClient({ workflowRuns: { [fileOf('leaky')]: [r] }, ...withArtifacts(noArt(), r, [{ attempt: 1, art }]) });
    const app = await startApp({ github: gh });

    const res = await sync(app);
    const rows = await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, w.repo.id));
    const listing = await app.inject({ method: 'GET', url: '/ci/runs?limit=200' });

    // The artifact is rejected, not ingested.
    expect([res.ingested, res.rejected]).toEqual([0, 1]);

    // The stored row is a credential notice without agent run.
    expect([rows[0]!.status, rows[0]!.rejectReason, rows[0]!.agentRunId]).toEqual(['rejected', 'credential', null]);

    // The credential value is neither stored in the database row nor returned by the listing.
    expect(JSON.stringify(rows) + listing.body).not.toContain(FAKE_KEY);

    // No agent run exists.
    expect((await countRows(w)).agentRuns).toBe(0);
  });

  it('stores attempts 1..n separately and a second sync inserts nothing; counts never shrink (AC-74, AC-137, AC-138)', async () => {
    const w = await world(['retry']);
    const r = run(w, { slug: 'retry', runAttempt: 3 });
    const gh = new MockGitHubClient({
      workflowRuns: { [fileOf('retry')]: [r] },
      ...withArtifacts(noArt(), r, [1, 2, 3].map((attempt) => ({ attempt, art: artifact(w, r, attempt, { slug: 'retry' }) }))),
    });
    const app = await startApp({ github: gh });

    const first = await sync(app);
    const after1 = await countRows(w);
    const second = await sync(app);
    const third = await sync(app);
    const after3 = await countRows(w);
    const attempts = (await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, w.repo.id))).map((x) => x.runAttempt).sort();
    const listed = (await runsOf(app, `&agent_id=${w.agents[0]!.id}`)).runs.map((x: { run_attempt: number }) => x.run_attempt).sort();

    // Three attempts are ingested by the first sync.
    expect(first.ingested).toBe(3);

    // Each attempt is its own stored entry and its own listed run.
    expect([attempts, listed]).toEqual([[1, 2, 3], [1, 2, 3]]);

    // The second and third syncs find nothing new.
    expect([second.ingested + second.rejected, third.ingested + third.rejected]).toEqual([0, 0]);

    // No row count dropped or grew between the syncs.
    expect(after3).toEqual(after1);
  });

  it('keeps an accepted run listed when its agent_run_id became NULL (AC-138, AC-141)', async () => {
    const w = await world(['orphan']);
    const r = run(w, { slug: 'orphan' });
    const gh = new MockGitHubClient({
      workflowRuns: { [fileOf('orphan')]: [r] },
      ...withArtifacts(noArt(), r, [{ attempt: 1, art: artifact(w, r, 1, { slug: 'orphan' }) }]),
    });
    const app = await startApp({ github: gh });
    await sync(app);
    const [ci] = await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, w.repo.id));
    await db().delete(t.agentRuns).where(eq(t.agentRuns.id, ci!.agentRunId!));

    const [after] = await db().select().from(t.ciRuns).where(eq(t.ciRuns.id, ci!.id));
    const body = await runsOf(app, `&agent_id=${w.agents[0]!.id}`);

    // Deleting the agent run detaches the link but keeps the ci_runs row.
    expect(after!.agentRunId).toBeNull();

    // The run is still returned with its agent and repository.
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0]).toMatchObject({ id: ci!.id, agent: { id: w.agents[0]!.id }, repo_full_name: w.repo.fullName, outcome: 'succeeded' });
  });

  it('sets studio_pr_id for the seeded PR #482 and null for a PR the studio does not know (AC-81)', async () => {
    const w = await world(['pr-link']);
    const r = run(w, { slug: 'pr-link', prNumbers: [999] });
    const gh = new MockGitHubClient({
      workflowRuns: { [fileOf('pr-link')]: [r] },
      ...withArtifacts(noArt(), r, [{ attempt: 1, art: artifact(w, r, 1, { slug: 'pr-link', pr_number: 999 }) }]),
    });
    const app = await startApp({ github: gh });
    await sync(app);
    const [seeded] = await db()
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.repos.fullName, 'acme/payments-api'), eq(t.pullRequests.number, 482)));

    const body = await runsOf(app);
    const seededRuns = body.runs.filter((x: { repo_full_name: string; pr_number: number }) => x.repo_full_name === 'acme/payments-api' && x.pr_number === 482);
    const unknown = body.runs.filter((x: { repo_full_name: string }) => x.repo_full_name === w.repo.fullName);

    // The seeded demo runs exist on PR #482.
    expect(seededRuns.length).toBeGreaterThan(0);

    // Each links to the studio PR id.
    expect(seededRuns.map((x: { studio_pr_id: string }) => x.studio_pr_id)).toEqual(seededRuns.map(() => seeded!.id));

    // A run on a PR number the studio never imported has no studio PR.
    expect(unknown.map((x: { pr_number: number; studio_pr_id: string | null }) => [x.pr_number, x.studio_pr_id])).toEqual([[999, null]]);
  });

  it('filters runs and notices by agent_id (AC-143)', async () => {
    const w = await world(['filter-a', 'filter-b']);
    const ra = run(w, { slug: 'filter-a', id: 301 });
    const rb = run(w, { slug: 'filter-b', id: 302, conclusion: 'cancelled' });
    const gh = new MockGitHubClient({
      workflowRuns: { [fileOf('filter-a')]: [ra], [fileOf('filter-b')]: [rb] },
      ...withArtifacts(noArt(), ra, [{ attempt: 1, art: artifact(w, ra, 1, { slug: 'filter-a' }) }]),
    });
    const app = await startApp({ github: gh });
    await sync(app);

    const a = await runsOf(app, `&agent_id=${w.agents[0]!.id}`);
    const b = await runsOf(app, `&agent_id=${w.agents[1]!.id}`);

    // Agent A sees its accepted run and none of B's notice.
    expect([a.runs.map((x: { agent: { id: string } }) => x.agent.id), a.notices]).toEqual([[w.agents[0]!.id], []]);

    // Agent B sees its notice and no run.
    expect([b.runs, b.notices.map((x: { agent_id: string; conclusion: string }) => [x.agent_id, x.conclusion])]).toEqual([[], [[w.agents[1]!.id, 'cancelled']]]);

    // Both installations are returned with the listing, unfiltered.
    expect(a.installations.map((i: { agent_slug: string }) => i.agent_slug).sort()).toEqual(['filter-a', 'filter-b']);
  });

  it('activates a pending install when its PR is merged and never lists a run from before the merge (AC-117)', async () => {
    const w = await world(['merged'], { state: 'pending', prNumber: 5 });
    const pre = run(w, { slug: 'merged', id: 401, createdAt: '2031-02-01T00:00:00Z' });
    const post = run(w, { slug: 'merged', id: 402, createdAt: '2031-04-01T00:00:00Z' });
    let arts = withArtifacts(noArt(), pre, [{ attempt: 1, art: artifact(w, pre, 1, { slug: 'merged' }) }]);
    arts = withArtifacts(arts, post, [{ attempt: 1, art: artifact(w, post, 1, { slug: 'merged' }) }]);
    const gh = new MockGitHubClient({
      pullStates: { 5: { state: 'merged', mergedAt: '2031-03-01T00:00:00Z' } },
      workflowRuns: { [fileOf('merged')]: [pre, post] },
      ...arts,
    });
    const app = await startApp({ github: gh });

    const res = await sync(app);
    const [inst] = await db().select().from(t.ciInstallations).where(eq(t.ciInstallations.id, w.installs[0]!.id));
    const listed = (await runsOf(app, `&agent_id=${w.agents[0]!.id}`)).runs.map((x: { run_url: string }) => x.run_url);

    // One run was ingested: the one created after the merge.
    expect(res.ingested).toBe(1);

    // The installation is active with the merge time as activation time.
    expect([inst!.state, inst!.activatedAt!.toISOString()]).toEqual(['active', '2031-03-01T00:00:00.000Z']);

    // Only the post-merge run is listed; the install PR's own run is not.
    expect(listed).toEqual([post.htmlUrl]);
  });

  it('only reads the install PR while it is pending and open (AC-116)', async () => {
    const w = await world(['waiting'], { state: 'pending', prNumber: 6 });
    const gh = new MockGitHubClient({ workflowRuns: { [fileOf('waiting')]: [run(w, { slug: 'waiting' })] } });
    const app = await startApp({ github: gh });

    await sync(app);
    const [inst] = await db().select().from(t.ciInstallations).where(eq(t.ciInstallations.id, w.installs[0]!.id));

    // The only GitHub call was the PR state lookup, no run listing.
    expect(gh.calls.map((c) => c.method)).toEqual(['getPullRequestState']);

    // The installation stays pending.
    expect(inst!.state).toBe('pending');
  });

  it('without a token marks installations no_token and ingests nothing (AC-78)', async () => {
    // No github override and an empty secrets store: the container cannot build any GitHub client,
    // so zero GitHub calls is structural.
    const w = await world(['tokenless']);
    const app = await startApp({ secrets: new MockSecretsProvider({}) });

    const res = await sync(app);
    const body = await runsOf(app, `&agent_id=${w.agents[0]!.id}`);

    // The host status is no_token and nothing was ingested.
    expect([res.host.state, res.ingested, res.rejected]).toEqual(['no_token', 0, 0]);

    // The installation reports no_token in the listing.
    expect(body.installations.find((i: { agent_slug: string }) => i.agent_slug === 'tokenless').check.state).toBe('no_token');

    // No run rows exist for the repository.
    expect((await countRows(w)).ciRuns).toBe(0);
  });
});
