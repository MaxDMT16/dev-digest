// Covers (SPEC-04 Export to CI, ci-export module, real Postgres + app.inject, no model call):
// - AC-8   a target other than `gha` is rejected with a validation error and creates nothing
// - AC-26  a credential in memory -> 422 with file + line, no value in the body, nothing committed
// - AC-43 / AC-49  PR install records a pending installation (github id, versions, PR url, branch)
// - AC-46  an existing open install PR -> 409 unless `confirm_new_pr`
// - AC-48 / AC-140  zip is `application/zip`, its paths equal the preview paths, row is active at once
// - AC-51  PR open failure -> 502 with the branch, no installation row
// - AC-52  no token -> preview `open_pr_blocked: no_token`, zip still works
// - AC-79  no LLM provider is ever called (spy on every provider id, checked after each test)
// - AC-99 / AC-129  two agents in one repo -> two rows, per-agent workflow + manifest, shared runner + memory
// - AC-102 / AC-104  generated workflow carries the fork guard and the install guard
// - AC-119 / AC-141  removing an installation keeps its runs on GET /ci/runs with agent and repo
// - AC-125  workflow policy violation sent by a client -> 422 `ci_workflow_policy`, nothing written
// - AC-127  non-OpenRouter agent -> 422 `ci_provider_unsupported`, no row, no GitHub call
// - AC-131  same agent installed twice -> one row, updated
// - AC-132  different agent with a colliding slug -> 409 `ci_slug_taken`
// - AC-135  missing runner bundle -> 503 `ci_runner_bundle_missing`, no row, no GitHub call
// - AC-142  skill version conflict between two agents in one repo -> 409 naming agent + skill, no GitHub write
// - tenancy: foreign-workspace agent / repo / installation -> 404
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { unzipSync } from 'fflate';
import YAML from 'yaml';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockLLMProvider, MockSecretsProvider } from '../src/adapters/mocks.js';
import { RunnerBundleMissingError } from '../src/adapters/runner-bundle/errors.js';
import { ExternalServiceError } from '../src/platform/errors.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const RUNNER_VERSION = '1.0.0+0123456789ab';
const BUNDLE_OK = {
  read: async () => ({ indexJs: '// runner bundle\n', packageJson: '{"type":"commonjs","version":"1.0.0"}\n', runnerVersion: RUNNER_VERSION }),
};
const BUNDLE_MISSING = {
  read: async () => {
    throw new RunnerBundleMissingError();
  },
};
const FAKE_KEY = 'sk-or-v1-' + 'a1b2c3d4e5'.repeat(5);
const FORK_GUARD = 'github.event.pull_request.head.repo.full_name == github.repository';

d('Export to CI routes (integration)', () => {
  let pg: PgFixture;
  let ws: string;
  let otherWs: string;
  let seq = 0;
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  const llmSpies: MockLLMProvider[] = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
    const [o] = await pg.handle.db.insert(t.workspaces).values({ name: 'foreign-ci-ws' }).returning();
    otherWs = o!.id;
  });
  afterEach(async () => {
    // AC-79: no test in this file may trigger a model call, whatever the provider.
    const calls = llmSpies.flatMap((s) => s.calls);
    llmSpies.length = 0;
    while (apps.length) await apps.pop()!.close();
    // The LLM spies recorded no call at all.
    expect(calls).toEqual([]);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  async function startApp(o: { github?: MockGitHubClient | null; bundle?: typeof BUNDLE_OK; secrets?: MockSecretsProvider } = {}) {
    const gh =
      o.github === null
        ? undefined
        : (o.github ?? new MockGitHubClient({ repoInfo: { id: 4242, fullName: 'acme/x', defaultBranch: 'main' } }));
    const llm = {
      openai: new MockLLMProvider('openai'),
      anthropic: new MockLLMProvider('anthropic'),
      openrouter: new MockLLMProvider('openai'),
    };
    llmSpies.push(llm.openai, llm.anthropic, llm.openrouter);
    const app = await buildApp({
      config: config(),
      db: db(),
      overrides: { github: gh, runnerBundle: o.bundle ?? BUNDLE_OK, llm, ...(o.secrets ? { secrets: o.secrets } : {}) },
    });
    apps.push(app);
    return { app, gh };
  }

  async function makeRepo(workspaceId = ws) {
    const n = ++seq;
    const [r] = await db()
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: `exp${n}`, fullName: `acme/exp${n}` })
      .returning();
    return r!;
  }
  async function makeAgent(name: string, over: { provider?: 'openai' | 'openrouter'; workspaceId?: string } = {}) {
    const [a] = await db()
      .insert(t.agents)
      .values({
        workspaceId: over.workspaceId ?? ws,
        name,
        provider: over.provider ?? 'openrouter',
        model: 'deepseek/deepseek-v4-flash',
        systemPrompt: `Prompt of ${name}`,
        strategy: 'auto',
        ciFailOn: 'critical',
      })
      .returning();
    return a!;
  }
  const rowsOf = (repoId: string) =>
    db().select().from(t.ciInstallations).where(eq(t.ciInstallations.repoId, repoId));

  type App = Awaited<ReturnType<typeof startApp>>['app'];
  const previewBody = (repoId: string, over: Record<string, unknown> = {}) => ({
    repo_id: repoId,
    triggers: ['opened', 'synchronize'],
    post_as: 'github_review',
    ...over,
  });
  const preview = async (app: App, agentId: string, repoId: string, over: Record<string, unknown> = {}) =>
    (await app.inject({ method: 'POST', url: `/agents/${agentId}/ci/preview`, payload: previewBody(repoId, over) })).json();
  /** Install body built like the wizard does: workflow and memory come from a fresh preview. */
  async function installBody(app: App, agentId: string, repoId: string, over: Record<string, unknown> = {}) {
    const p = await preview(app, agentId, repoId);
    const workflow = p.files.find((f: { kind: string }) => f.kind === 'workflow').contents as string;
    return { ...previewBody(repoId), target: 'gha', workflow, memory: p.memory.entries, ...over };
  }
  const install = (app: App, agentId: string, body: unknown) =>
    app.inject({ method: 'POST', url: `/agents/${agentId}/ci/install`, payload: body as object });
  const zip = (app: App, agentId: string, body: unknown) =>
    app.inject({ method: 'POST', url: `/agents/${agentId}/ci/zip`, payload: body as object });

  it('rejects a target other than gha with a validation error and creates nothing (AC-8)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Target Circle');
    const body = await installBody(app, agent.id, repo.id, { target: 'circle' });
    const before = gh!.calls.length;

    const res = await install(app, agent.id, body);
    const zipRes = await zip(app, agent.id, body);

    // The request schema only accepts `gha`: a validation error (this API maps schema errors to 422).
    expect(res.statusCode).toBe(422);

    // The error code is the generic validation error.
    expect(res.json().error.code).toBe('validation_error');

    // The zip route rejects it the same way.
    expect(zipRes.statusCode).toBe(422);

    // No installation row was created.
    expect(await rowsOf(repo.id)).toHaveLength(0);

    // Nothing was committed and GitHub was not called.
    expect({ calls: gh!.calls.length, branches: gh!.createdBranches.length }).toEqual({ calls: before, branches: 0 });
  });

  it('rejects a non-OpenRouter agent with 422 ci_provider_unsupported, no row and no GitHub call (AC-127)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Openai Agent', { provider: 'openai' });
    const body = await installBody(app, agent.id, repo.id);
    const before = gh!.calls.length;

    const res = await install(app, agent.id, body);
    const zipRes = await zip(app, agent.id, body);

    // Install is refused with the domain code.
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('ci_provider_unsupported');

    // Zip is refused the same way.
    expect(zipRes.json().error.code).toBe('ci_provider_unsupported');

    // No row was written.
    expect(await rowsOf(repo.id)).toHaveLength(0);

    // GitHub was not touched.
    expect(gh!.calls.length).toBe(before);
  });

  it('installs two agents in one repo as two rows with per-agent files and shared runner + memory (AC-99, AC-129)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const a = await makeAgent('Alpha Reviewer');
    const b = await makeAgent('Beta Reviewer');

    const ra = await install(app, a.id, await installBody(app, a.id, repo.id));
    const rb = await install(app, b.id, await installBody(app, b.id, repo.id));
    const rows = await rowsOf(repo.id);
    const [ca, cb] = gh!.createdBranches.map((c) => c.input);
    const pathsA = ca!.files.map((f) => f.path);
    const pathsB = cb!.files.map((f) => f.path);

    // Both installs succeed.
    expect([ra.statusCode, rb.statusCode]).toEqual([201, 201]);

    // Two rows exist, one per agent, with their own slugs.
    expect(rows.map((r) => r.agentSlug).sort()).toEqual(['alpha-reviewer', 'beta-reviewer']);

    // Each commit carries its own workflow file.
    expect(pathsA).toContain('.github/workflows/devdigest-review-alpha-reviewer.yml');
    expect(pathsB).toContain('.github/workflows/devdigest-review-beta-reviewer.yml');

    // Agent B's commit does not touch agent A's workflow or manifest.
    expect(pathsB).not.toContain('.github/workflows/devdigest-review-alpha-reviewer.yml');
    expect(pathsB).not.toContain('.devdigest/agents/alpha-reviewer.yaml');

    // Each commit carries its own manifest.
    expect([pathsA.includes('.devdigest/agents/alpha-reviewer.yaml'), pathsB.includes('.devdigest/agents/beta-reviewer.yaml')]).toEqual([true, true]);

    // Runner and memory files sit at the same shared paths in both commits.
    expect([pathsA, pathsB].map((p) => [p.includes('.devdigest/runner/index.js'), p.includes('.devdigest/runner/package.json'), p.includes('.devdigest/memory.jsonl')])).toEqual([
      [true, true, true],
      [true, true, true],
    ]);

    // The second PR goes to the next free branch name.
    expect(gh!.createdBranches.map((c) => c.input.newBranch)).toEqual(['devdigest/ci', 'devdigest/ci-2']);
  });

  it('records a pending installation with github id, versions, PR url and branch for a PR install (AC-43, AC-49)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Record Agent');

    const res = await install(app, agent.id, await installBody(app, agent.id, repo.id));
    const [row] = await rowsOf(repo.id);
    const listed = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci/installations` })).json();

    // The install answers 201 with the PR url and the branch.
    expect(res.statusCode).toBe(201);
    expect({ pr_url: res.json().pr_url, branch: res.json().branch }).toEqual({ pr_url: 'https://github.com/mock/mock/pull/1', branch: 'devdigest/ci' });

    // One commit on a new branch, one PR to the default branch with the fixed title.
    expect({ branches: gh!.createdBranches.length, pr: [gh!.openedPrs[0]!.title, gh!.openedPrs[0]!.base, gh!.openedPrs[0]!.head] }).toEqual({
      branches: 1,
      pr: ['Add DevDigest CI review', 'main', 'devdigest/ci'],
    });

    // The row is pending in PR mode with the GitHub repo id and the versions.
    expect(row).toMatchObject({
      state: 'pending',
      installMode: 'pr',
      githubRepoId: 4242,
      agentSlug: 'record-agent',
      targetType: 'gha',
      manifestVersion: 1,
      workflowTemplateVersion: 1,
      runnerVersion: RUNNER_VERSION,
      prUrl: 'https://github.com/mock/mock/pull/1',
      prNumber: 1,
      branch: 'devdigest/ci',
    });

    // A PR install is not active yet, so it has no activation time.
    expect(row!.activatedAt).toBeNull();

    // The installations list shows the same state and the derived workflow path.
    expect(listed.items.map((i: { state: string; workflow_path: string }) => [i.state, i.workflow_path])).toEqual([
      ['pending', '.github/workflows/devdigest-review-record-agent.yml'],
    ]);
  });

  it('answers 409 ci_open_pr_exists for an open install PR unless confirm_new_pr is set (AC-46, AC-131)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Twice Agent');
    await install(app, agent.id, await installBody(app, agent.id, repo.id));
    const [first] = await rowsOf(repo.id);

    const blocked = await install(app, agent.id, await installBody(app, agent.id, repo.id));
    const blockedState = { branches: gh!.createdBranches.length };
    const confirmed = await install(app, agent.id, await installBody(app, agent.id, repo.id, { confirm_new_pr: true }));
    const rows = await rowsOf(repo.id);

    // The second install is refused while the first PR is open, naming the PR.
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toMatchObject({ code: 'ci_open_pr_exists', details: { pr_url: 'https://github.com/mock/mock/pull/1' } });

    // The refused install created no branch.
    expect(blockedState.branches).toBe(1);

    // With confirm_new_pr a new PR on the next branch is opened.
    expect([confirmed.statusCode, confirmed.json().branch]).toEqual([201, 'devdigest/ci-2']);

    // The same agent in the same repo still has exactly one row (AC-131).
    expect(rows).toHaveLength(1);

    // That row is the same one, updated with the new branch.
    expect([rows[0]!.id, rows[0]!.branch]).toEqual([first!.id, 'devdigest/ci-2']);
  });

  it('refuses a different agent whose slug collides with 409 ci_slug_taken (AC-132)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const holder = await makeAgent('Slug Twin');
    const other = await makeAgent('slug-twin');
    await install(app, holder.id, await installBody(app, holder.id, repo.id));
    const branchesBefore = gh!.createdBranches.length;

    const prev = await app.inject({ method: 'POST', url: `/agents/${other.id}/ci/preview`, payload: previewBody(repo.id) });
    const res = await install(app, other.id, { ...previewBody(repo.id), target: 'gha', workflow: 'x', memory: [] });

    // Preview reports the collision the same way.
    expect(prev.statusCode).toBe(409);

    // Install is refused with the domain code and names the agent that holds the slug.
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: 'ci_slug_taken', details: { agent_id: holder.id, agent_name: 'Slug Twin' } });

    // Still one row, and no new commit was made.
    expect([(await rowsOf(repo.id)).length, gh!.createdBranches.length]).toEqual([1, branchesBefore]);
  });

  it('returns 404 for a foreign-workspace agent, repo or installation (tenancy)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Home Agent');
    const foreignRepo = await makeRepo(otherWs);
    const foreignAgent = await makeAgent('Foreign Agent', { workspaceId: otherWs });
    const body = { ...previewBody(repo.id), target: 'gha', workflow: 'x', memory: [] };

    const calls = [
      await app.inject({ method: 'POST', url: `/agents/${foreignAgent.id}/ci/preview`, payload: previewBody(repo.id) }),
      await app.inject({ method: 'POST', url: `/agents/${agent.id}/ci/preview`, payload: previewBody(foreignRepo.id) }),
      await install(app, foreignAgent.id, body),
      await zip(app, agent.id, { ...body, repo_id: foreignRepo.id }),
      await app.inject({ method: 'GET', url: `/agents/${foreignAgent.id}/ci/installations` }),
      await app.inject({ method: 'DELETE', url: '/ci/installations/00000000-0000-4000-8000-000000000000' }),
    ];

    // Every cross-workspace or unknown id is a 404.
    expect(calls.map((c) => c.statusCode)).toEqual([404, 404, 404, 404, 404, 404]);

    // Nothing was written or committed.
    expect([(await rowsOf(repo.id)).length, (await rowsOf(foreignRepo.id)).length, gh!.createdBranches.length]).toEqual([0, 0, 0]);
  });

  it('rejects a credential in memory with 422 file+line, no value in the body, nothing committed (AC-26)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Secret Agent');
    const body = await installBody(app, agent.id, repo.id, {
      memory: [
        { kind: 'fact', content: 'harmless', confidence: 1 },
        { kind: 'fact', content: `deploy with ${FAKE_KEY}`, confidence: 1 },
      ],
    });
    const before = gh!.calls.length;

    const res = await install(app, agent.id, body);
    const zipRes = await zip(app, agent.id, body);

    // The server refuses regardless of what the client checked.
    expect(res.statusCode).toBe(422);

    // The error names the memory file and the line of the second entry.
    expect(res.json().error).toMatchObject({
      code: 'ci_secret_findings',
      details: { findings: [{ file: '.devdigest/memory.jsonl', line: 2, kind: 'api_key_prefix' }] },
    });

    // The credential value is not echoed in either response.
    expect(res.body + zipRes.body).not.toContain(FAKE_KEY);

    // Zip is refused as well.
    expect(zipRes.statusCode).toBe(422);

    // GitHub was not called and no row exists.
    expect([gh!.calls.length - before, gh!.createdBranches.length, (await rowsOf(repo.id)).length]).toEqual([0, 0, 0]);
  });

  it('rejects a workflow policy violation sent by a client with 422 ci_workflow_policy (AC-125)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Policy Agent');
    const good = await installBody(app, agent.id, repo.id);
    const bad = { ...good, workflow: (good.workflow as string).replace('pull_request:', 'pull_request_target:') };
    const before = gh!.calls.length;

    const res = await install(app, agent.id, bad);
    const zipRes = await zip(app, agent.id, bad);

    // Install is refused with the policy code and the violated rule.
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('ci_workflow_policy');
    expect(res.json().error.details.violations.map((v: { rule: string }) => v.rule)).toContain('pull_request_target');

    // Zip is refused the same way.
    expect(zipRes.json().error.code).toBe('ci_workflow_policy');

    // Nothing was written, nothing committed.
    expect([gh!.calls.length - before, (await rowsOf(repo.id)).length]).toEqual([0, 0]);
  });

  it('answers 502 with the branch and writes no row when opening the PR fails (AC-51)', async () => {
    const gh = new MockGitHubClient({ errors: { openPullRequest: new ExternalServiceError('boom') } });
    const { app } = await startApp({ github: gh });
    const repo = await makeRepo();
    const agent = await makeAgent('Pr Fail Agent');

    const res = await install(app, agent.id, await installBody(app, agent.id, repo.id));

    // The failure is a 502 with the domain code.
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('ci_pr_open_failed');

    // The error names the branch that was created.
    expect(res.json().error.details.branch).toBe('devdigest/ci');

    // The branch was committed, but no installation row exists.
    expect([gh.createdBranches.length, (await rowsOf(repo.id)).length]).toEqual([1, 0]);
  });

  it('returns a zip whose paths equal the preview paths and activates the row at once (AC-48, AC-140)', async () => {
    const { app } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Zip Agent');
    const p = await preview(app, agent.id, repo.id);

    const res = await zip(app, agent.id, await installBody(app, agent.id, repo.id));
    const entries = unzipSync(new Uint8Array(res.rawPayload));
    const [row] = await rowsOf(repo.id);

    // The body is a zip download named after the agent slug.
    expect(res.headers['content-type']).toContain('application/zip');
    expect(res.headers['content-disposition']).toContain('devdigest-ci-zip-agent.zip');

    // The archive holds exactly the previewed files.
    expect(Object.keys(entries).sort()).toEqual(p.files.map((f: { path: string }) => f.path).sort());

    // A zip install is active immediately, in zip mode, with an activation time.
    expect([row!.state, row!.installMode, row!.activatedAt instanceof Date]).toEqual(['active', 'zip', true]);

    // The runner version of the bundle is stored on the row.
    expect(row!.runnerVersion).toBe(RUNNER_VERSION);
  });

  it('without a GitHub token the preview blocks PR install but the zip still works (AC-52)', async () => {
    const { app } = await startApp({ github: null, secrets: new MockSecretsProvider({}) });
    const repo = await makeRepo();
    const agent = await makeAgent('No Token Agent');
    const p = await preview(app, agent.id, repo.id);
    const body = await installBody(app, agent.id, repo.id);

    const zipRes = await zip(app, agent.id, body);
    const prRes = await install(app, agent.id, body);

    // The preview says why Open PR is blocked.
    expect(p.open_pr_blocked).toBe('no_token');

    // The zip download works without a token.
    expect([zipRes.statusCode, zipRes.headers['content-type']]).toEqual([200, expect.stringContaining('application/zip')]);

    // Installing by PR answers with the no-token domain error.
    expect([prRes.statusCode, prRes.json().error.code]).toEqual([422, 'ci_no_token']);

    // The zip row exists but has no GitHub repo id yet (sync backfills it).
    expect((await rowsOf(repo.id)).map((r) => [r.installMode, r.githubRepoId])).toEqual([['zip', null]]);
  });

  it('answers 503 ci_runner_bundle_missing with no row and no GitHub call when the bundle is absent (AC-135)', async () => {
    const { app, gh } = await startApp({ bundle: BUNDLE_MISSING });
    const repo = await makeRepo();
    const agent = await makeAgent('No Bundle Agent');
    const body = { ...previewBody(repo.id), target: 'gha', workflow: 'x', memory: [] };

    const calls = [
      await app.inject({ method: 'POST', url: `/agents/${agent.id}/ci/preview`, payload: previewBody(repo.id) }),
      await install(app, agent.id, body),
      await zip(app, agent.id, body),
    ];

    // Preview, install and zip all answer 503.
    expect(calls.map((c) => c.statusCode)).toEqual([503, 503, 503]);

    // The domain code tells the client to build the runner.
    expect(calls[1]!.json().error.code).toBe('ci_runner_bundle_missing');

    // No row and no GitHub call.
    expect([(await rowsOf(repo.id)).length, gh!.calls.length]).toEqual([0, 0]);
  });

  it('generates a workflow with the fork guard and the install guard (AC-102, AC-104)', async () => {
    const { app } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Guard Agent');
    const p = await preview(app, agent.id, repo.id);
    const text = p.files.find((f: { kind: string }) => f.kind === 'workflow').contents as string;
    const wf = YAML.parse(text) as { jobs: { review: { if: string; steps: Array<{ run?: string }> } } };
    const run = wf.jobs.review.steps.map((s) => s.run).find((r) => r)!;

    // Fork PRs are skipped by a job-level guard.
    expect(wf.jobs.review.if).toBe(FORK_GUARD);

    // The review step exits 0 when the runner or manifest is not on the base branch yet.
    expect(run).toContain('if [ ! -f .devdigest/runner/index.js ] || [ ! -f ".devdigest/agents/${DEVDIGEST_AGENT}.yaml" ]');
    expect(run).toContain('DevDigest is not installed on the base branch yet');

    // The shell script contains no expression.
    expect(run).not.toContain('${{');
  });

  it('refuses a skill version conflict between two agents in one repo with 409 naming agent and skill (AC-142)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const a = await makeAgent('Owner Agent');
    const b = await makeAgent('Latecomer Agent');
    const [skill] = await db()
      .insert(t.skills)
      .values({ workspaceId: ws, name: `shared-rule-${++seq}`, description: 'd', type: 'custom', source: 'manual', body: 'body' })
      .returning();
    await db().insert(t.agentSkills).values([
      { agentId: a.id, skillId: skill!.id, order: 0, enabled: true },
      { agentId: b.id, skillId: skill!.id, order: 0, enabled: true },
    ]);
    await install(app, a.id, await installBody(app, a.id, repo.id));
    await db().update(t.skills).set({ version: 2 }).where(eq(t.skills.id, skill!.id));
    const branchesBefore = gh!.createdBranches.length;

    const prev = (await preview(app, b.id, repo.id)) as { skill_conflicts: unknown[] };
    const res = await install(app, b.id, await installBody(app, b.id, repo.id));

    // The preview lists the conflict.
    expect(prev.skill_conflicts).toEqual([
      { agent_id: a.id, agent_name: 'Owner Agent', skill_slug: skill!.name, installed_version: 1, exported_version: 2 },
    ]);

    // Install is refused with the domain code, naming the other agent and the skill.
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'ci_skill_version_conflict',
      details: { agent_name: 'Owner Agent', skill_slug: skill!.name, installed_version: 1, exported_version: 2 },
    });
    expect(res.json().error.message).toContain('Owner Agent');

    // No GitHub write happened for agent B and it has no row.
    expect([gh!.createdBranches.length, (await rowsOf(repo.id)).map((r) => r.agentId)]).toEqual([branchesBefore, [a.id]]);
  });

  it('removing an installation keeps its runs on GET /ci/runs with agent and repo (AC-119, AC-141)', async () => {
    const { app, gh } = await startApp();
    const repo = await makeRepo();
    const agent = await makeAgent('Remove Agent');
    await zip(app, agent.id, await installBody(app, agent.id, repo.id));
    const [inst] = await rowsOf(repo.id);
    await db().insert(t.ciRuns).values({
      workspaceId: ws,
      ciInstallationId: inst!.id,
      repoId: repo.id,
      repoFullName: repo.fullName,
      agentId: agent.id,
      githubRunId: 777001,
      runAttempt: 1,
      prNumber: 7,
      headSha: 'a'.repeat(40),
      ranAt: new Date('2026-12-15T10:00:00Z'),
      status: 'succeeded',
      verdict: 'approve',
      runnerVersion: RUNNER_VERSION,
      findingsCount: 0,
      counts: { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 },
      findings: [],
      githubUrl: 'https://github.com/acme/x/actions/runs/777001',
      source: 'ci',
    });
    const before = gh!.calls.length;

    const del = await app.inject({ method: 'DELETE', url: `/ci/installations/${inst!.id}` });
    const listed = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci/installations` })).json();
    const runs = (await app.inject({ method: 'GET', url: `/ci/runs?agent_id=${agent.id}` })).json();

    // Removal answers 204.
    expect(del.statusCode).toBe(204);

    // The agent no longer has the installation.
    expect(listed.items).toEqual([]);

    // The run is still listed, with the agent name and repository, detached from the installation.
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]).toMatchObject({ installation_id: null, agent: { id: agent.id, name: 'Remove Agent' }, repo_full_name: repo.fullName, pr_number: 7, outcome: 'succeeded' });

    // Removing the studio row makes no GitHub call (AC-119).
    expect(gh!.calls.length).toBe(before);
  });
});
