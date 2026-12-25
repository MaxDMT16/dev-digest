// Covers (SPEC-04 Export to CI, schema + seed, real Postgres):
// - migration applied: `ci_installations` and `ci_runs` exist with the SPEC-04 columns
// - AC-132 / DB side of A2  unique `(workspace, repo, agent)` and unique `(workspace, repo, agent_slug)`
// - AC-74  unique `(repo_id, github_run_id, run_attempt)` rejects a duplicate run attempt
// - AC-141 deleting an installation leaves its `ci_runs` rows (ON DELETE SET NULL)
// - AC-71 / AC-88  the seeded installation is not "outdated" (snapshot built with the export's own helper)
// - seed idempotency: seeding twice leaves one installation and a fixed number of runs, notices and CI agent runs
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import { SEED_CI_ACCEPTED, SEED_CI_NOTICES } from '../src/db/seed-ci.js';
import * as t from '../src/db/schema.js';
import { CiExportService } from '../src/modules/ci-export/service.js';
import { CiExportRepository } from '../src/modules/ci-export/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('CI schema and seed (integration)', () => {
  let pg: PgFixture;
  let ws: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [w] = await pg.handle.db.select().from(t.workspaces);
    ws = w!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  async function fixture() {
    const n = ++seq;
    const [repo] = await db().insert(t.repos).values({ workspaceId: ws, owner: 'acme', name: `schema${n}`, fullName: `acme/schema${n}` }).returning();
    const mkAgent = async (name: string) =>
      (await db().insert(t.agents).values({ workspaceId: ws, name, provider: 'openrouter', model: 'm', systemPrompt: 'p' }).returning())[0]!;
    return { repo: repo!, a: await mkAgent(`Schema A${n}`), b: await mkAgent(`Schema B${n}`) };
  }
  const instValues = (repoId: string, agentId: string, slug: string) => ({
    workspaceId: ws,
    agentId,
    repoId,
    repo: 'acme/x',
    agentSlug: slug,
    targetType: 'gha' as const,
    triggers: ['opened'],
    postAs: 'github_review' as const,
    manifestVersion: 1,
    workflowTemplateVersion: 1,
    runnerVersion: '1.0.0+000000000000',
    installedConfig: {},
    installMode: 'zip' as const,
    state: 'active' as const,
  });
  const runValues = (repoId: string, installationId: string | null, runId: number, attempt: number) => ({
    workspaceId: ws,
    ciInstallationId: installationId,
    repoId,
    repoFullName: 'acme/x',
    githubRunId: runId,
    runAttempt: attempt,
    prNumber: 1,
    ranAt: new Date('2026-12-15T10:00:00Z'),
    status: 'succeeded' as const,
    source: 'ci',
  });
  /** Resolves the Postgres error code and constraint name, which Drizzle wraps in `cause`. */
  async function violation(p: Promise<unknown>) {
    const err = (await p.then(() => null, (e: unknown) => e)) as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } } | null;
    const src = err?.cause ?? err;
    return { code: src?.code, constraint: src?.constraint_name };
  }

  it('has the ci_installations and ci_runs tables with the SPEC-04 columns (migration applied)', async () => {
    const cols = async (table: string) =>
      (await db().execute(sql`select column_name from information_schema.columns where table_name = ${table}`)) as unknown as Array<{ column_name: string }>;

    const inst = (await cols('ci_installations')).map((c) => c.column_name);
    const runs = (await cols('ci_runs')).map((c) => c.column_name);

    // The installation table carries the identity, versions and state columns.
    expect(inst).toEqual(expect.arrayContaining(['workspace_id', 'repo_id', 'agent_id', 'agent_slug', 'runner_version', 'installed_config', 'state', 'activated_at', 'check_state']));

    // The runs table carries the run key, link, notice and runner version columns.
    expect(runs).toEqual(expect.arrayContaining(['github_run_id', 'run_attempt', 'agent_run_id', 'reject_reason', 'conclusion', 'runner_version', 'repo_full_name']));
  });

  it('rejects a second installation of the same agent in the same repo (workspace, repo, agent)', async () => {
    const { repo, a } = await fixture();
    await db().insert(t.ciInstallations).values(instValues(repo.id, a.id, 'one'));

    const v = await violation(db().insert(t.ciInstallations).values(instValues(repo.id, a.id, 'other')));

    // A unique violation on the agent key.
    expect(v).toEqual({ code: '23505', constraint: 'ci_installations_ws_repo_agent_uq' });
  });

  it('rejects a second agent with the same slug in the same repo (workspace, repo, agent_slug)', async () => {
    const { repo, a, b } = await fixture();
    await db().insert(t.ciInstallations).values(instValues(repo.id, a.id, 'same-slug'));

    const v = await violation(db().insert(t.ciInstallations).values(instValues(repo.id, b.id, 'same-slug')));

    // A unique violation on the slug key.
    expect(v).toEqual({ code: '23505', constraint: 'ci_installations_ws_repo_slug_uq' });
  });

  it('rejects a duplicate (repo_id, github_run_id, run_attempt) but allows another attempt (AC-74)', async () => {
    const { repo } = await fixture();
    await db().insert(t.ciRuns).values(runValues(repo.id, null, 900, 1));

    const dup = await violation(db().insert(t.ciRuns).values(runValues(repo.id, null, 900, 1)));
    const next = await violation(db().insert(t.ciRuns).values(runValues(repo.id, null, 900, 2)));

    // The same run attempt in the same repo is a unique violation.
    expect(dup).toEqual({ code: '23505', constraint: 'ci_runs_repo_run_attempt_uq' });

    // Attempt 2 of the same run is a different entry.
    expect(next).toEqual({ code: undefined, constraint: undefined });
  });

  it('keeps ci_runs rows when their installation is deleted (SET NULL, AC-141)', async () => {
    const { repo, a } = await fixture();
    const [inst] = await db().insert(t.ciInstallations).values(instValues(repo.id, a.id, 'gone')).returning();
    await db().insert(t.ciRuns).values(runValues(repo.id, inst!.id, 910, 1));

    await db().delete(t.ciInstallations).where(eq(t.ciInstallations.id, inst!.id));
    const rows = await db().select().from(t.ciRuns).where(eq(t.ciRuns.repoId, repo.id));

    // The run survives, only detached from the installation.
    expect(rows.map((r) => [r.githubRunId, r.ciInstallationId, r.repoFullName])).toEqual([[910, null, 'acme/x']]);
  });

  const securityAgent = async () =>
    (await db().select().from(t.agents).where(and(eq(t.agents.workspaceId, ws), eq(t.agents.name, 'Security Reviewer'))))[0]!;
  const listSeeded = async () => {
    const svc = new CiExportService({
      store: new CiExportRepository(db()),
      bundle: { read: async () => ({ indexJs: '', packageJson: '', runnerVersion: '1.0.0+000000000000' }) },
      github: async () => {
        throw new Error('not used');
      },
      clock: () => new Date('2026-12-19T10:00:00Z'),
    });
    return svc.listInstallations(ws, (await securityAgent()).id);
  };

  it('seeds one installation, its runs and notices, and stays idempotent when seeded again (AC-71 seed data)', async () => {
    const agent = await securityAgent();
    const [repo] = await db().select().from(t.repos).where(and(eq(t.repos.workspaceId, ws), eq(t.repos.fullName, 'acme/payments-api')));
    const snapshot = async () => ({
      installations: (await db().select().from(t.ciInstallations).where(and(eq(t.ciInstallations.repoId, repo!.id), eq(t.ciInstallations.agentId, agent.id)))).length,
      accepted: (await db().select().from(t.ciRuns).where(and(eq(t.ciRuns.repoId, repo!.id), sql`${t.ciRuns.status} <> 'rejected'`))).length,
      notices: (await db().select().from(t.ciRuns).where(and(eq(t.ciRuns.repoId, repo!.id), eq(t.ciRuns.status, 'rejected')))).length,
      ciAgentRuns: (await db().select().from(t.agentRuns).where(and(eq(t.agentRuns.agentId, agent.id), eq(t.agentRuns.source, 'ci')))).length,
    });
    const first = await snapshot();

    await seed(db());
    const second = await snapshot();
    const listed = await listSeeded();

    // The first seed left exactly the documented demo data.
    expect(first).toEqual({ installations: 1, accepted: SEED_CI_ACCEPTED.length, notices: SEED_CI_NOTICES.length, ciAgentRuns: SEED_CI_ACCEPTED.length });

    // Seeding again changes nothing.
    expect(second).toEqual(first);

    // The seeded installation is listed once and active.
    expect(listed.items.map((i) => [i.repo_full_name, i.state])).toEqual([['acme/payments-api', 'active']]);
  });

  it('the seeded installation is not outdated on a fresh database (AC-71, AC-88)', async () => {
    const listed = await listSeeded();

    // A freshly seeded demo installation matches the studio configuration.
    expect(listed.items.map((i) => i.outdated)).toEqual([false]);
  });
});
