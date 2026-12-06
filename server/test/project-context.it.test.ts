import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { ContextAttachments, ProjectDocContent, ProjectDocList } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[project-context] Docker not available — skipping integration tests.');
}

d('project-context routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let clone: string;
  let n = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces).where(eq(t.workspaces.name, 'default'));
    workspaceId = ws!.id;
    clone = mkdtempSync(join(tmpdir(), 'pctx-'));
    mkdirSync(join(clone, 'docs', 'plans'), { recursive: true });
    mkdirSync(join(clone, 'specs'), { recursive: true });
    writeFileSync(join(clone, 'docs', 'b.md'), '# B doc');
    writeFileSync(join(clone, 'specs', 'a.md'), '# A spec');
    writeFileSync(join(clone, 'docs', 'plans', 'p.md'), '# plan');
    writeFileSync(join(clone, 'README.md'), '# root');
  }, 120_000);

  afterAll(async () => {
    await pg?.stop();
    if (clone) rmSync(clone, { recursive: true, force: true });
  });

  function makeApp() {
    const llm = new MockLLMProvider('openai');
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        llm: { openai: llm, openrouter: llm },
        github: new MockGitHubClient(),
        git: new MockGitClient(),
      },
    });
  }

  async function insertRepo(clonePath: string | null, ws = workspaceId) {
    const i = n++;
    const [r] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: `pctx-${i}`, fullName: `acme/pctx-${i}`, clonePath })
      .returning();
    return r!.id;
  }

  async function insertAgent(ws = workspaceId) {
    const [a] = await pg.handle.db
      .insert(t.agents)
      .values({ workspaceId: ws, name: `pctx-agent-${n++}`, provider: 'openai', model: 'gpt-4o-mini', systemPrompt: 'x' })
      .returning();
    return a!.id;
  }

  async function insertSkill(ws = workspaceId) {
    const [s] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId: ws, name: `pctx-skill-${n++}`, description: 'd', type: 'custom', source: 'manual', body: 'b' })
      .returning();
    return s!.id;
  }

  async function otherWorkspace() {
    const [ws] = await pg.handle.db.insert(t.workspaces).values({ name: `other-pctx-${n++}` }).returning();
    return ws!.id;
  }

  it('lists docs of a clone with plans and non-doc files excluded and used_by counted', async () => {
    const repoId = await insertRepo(clone);
    const agentId = await insertAgent();
    const app = await makeApp();
    const put = await app.inject({
      method: 'PUT',
      url: `/agents/${agentId}/context-docs`,
      payload: { paths: ['specs/a.md'] },
    });
    expect(put.statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/context-docs` });
    await app.close();
    expect(res.statusCode).toBe(200);
    const body = ProjectDocList.parse(res.json());
    expect(body.status).toBe('ok');
    expect(body.docs.map((x) => x.path)).toEqual(['docs/b.md', 'specs/a.md']);
    expect(body.docs.find((x) => x.path === 'specs/a.md')!.used_by).toBeGreaterThanOrEqual(1);
    expect(body.docs.find((x) => x.path === 'docs/b.md')!.used_by).toBe(0);
  });

  it('reads a document: ok, missing, and 422 for an unsafe path', async () => {
    const repoId = await insertRepo(clone);
    const app = await makeApp();
    const get = (path: string) =>
      app.inject({ method: 'GET', url: `/repos/${repoId}/context-docs/content`, query: { path } });
    const ok = await get('docs/b.md');
    expect(ProjectDocContent.parse(ok.json())).toMatchObject({ status: 'ok', content: '# B doc' });
    const missing = await get('docs/none.md');
    expect(ProjectDocContent.parse(missing.json()).status).toBe('missing');
    expect((await get('../etc/passwd.md')).statusCode).toBe(422);
    expect((await get('docs/b.txt')).statusCode).toBe(422);
    await app.close();
  });

  it('returns no_clone for a repo with a null clone_path', async () => {
    const repoId = await insertRepo(null);
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/context-docs` });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(ProjectDocList.parse(res.json())).toMatchObject({ status: 'no_clone', docs: [], total: 0 });
  });

  it('persists agent attachments in order, replacing the set; PUT with a duplicate or unsafe path is 422', async () => {
    const agentId = await insertAgent();
    const app = await makeApp();
    const put = (paths: string[]) =>
      app.inject({ method: 'PUT', url: `/agents/${agentId}/context-docs`, payload: { paths } });
    expect((await put(['specs/a.md', 'docs/b.md'])).statusCode).toBe(200);
    let get = await app.inject({ method: 'GET', url: `/agents/${agentId}/context-docs` });
    expect(ContextAttachments.parse(get.json()).paths).toEqual(['specs/a.md', 'docs/b.md']);
    expect((await put(['docs/b.md', 'specs/a.md'])).statusCode).toBe(200);
    get = await app.inject({ method: 'GET', url: `/agents/${agentId}/context-docs` });
    expect(ContextAttachments.parse(get.json()).paths).toEqual(['docs/b.md', 'specs/a.md']);
    expect((await put(['docs/b.md', 'docs/b.md'])).statusCode).toBe(422);
    expect((await put(['../x.md'])).statusCode).toBe(422);
    // failed PUTs left the stored order alone
    get = await app.inject({ method: 'GET', url: `/agents/${agentId}/context-docs` });
    expect(ContextAttachments.parse(get.json()).paths).toEqual(['docs/b.md', 'specs/a.md']);
    expect((await put([])).statusCode).toBe(200);
    get = await app.inject({ method: 'GET', url: `/agents/${agentId}/context-docs` });
    expect(ContextAttachments.parse(get.json()).paths).toEqual([]);
    await app.close();
  });

  it('skill PUT persists order and leaves skills.version and skill_versions unchanged', async () => {
    const skillId = await insertSkill();
    const db = pg.handle.db;
    const before = await db.select().from(t.skills).where(eq(t.skills.id, skillId));
    const versionsBefore = await db.select().from(t.skillVersions).where(eq(t.skillVersions.skillId, skillId));
    const app = await makeApp();
    const put = await app.inject({
      method: 'PUT',
      url: `/skills/${skillId}/context-docs`,
      payload: { paths: ['specs/a.md', 'docs/b.md'] },
    });
    expect(put.statusCode).toBe(200);
    const get = await app.inject({ method: 'GET', url: `/skills/${skillId}/context-docs` });
    await app.close();
    expect(ContextAttachments.parse(get.json()).paths).toEqual(['specs/a.md', 'docs/b.md']);
    const after = await db.select().from(t.skills).where(eq(t.skills.id, skillId));
    const versionsAfter = await db.select().from(t.skillVersions).where(eq(t.skillVersions.skillId, skillId));
    expect(after[0]!.version).toBe(before[0]!.version);
    expect(after[0]!.updatedAt.getTime()).toBe(before[0]!.updatedAt.getTime());
    expect(versionsAfter).toHaveLength(versionsBefore.length);
  });

  it('is workspace-isolated: foreign repo, agent and skill give 404', async () => {
    const other = await otherWorkspace();
    const repoId = await insertRepo(clone, other);
    const agentId = await insertAgent(other);
    const skillId = await insertSkill(other);
    const app = await makeApp();
    const statuses = await Promise.all([
      app.inject({ method: 'GET', url: `/repos/${repoId}/context-docs` }),
      app.inject({ method: 'GET', url: `/repos/${repoId}/context-docs/content`, query: { path: 'docs/b.md' } }),
      app.inject({ method: 'GET', url: `/agents/${agentId}/context-docs` }),
      app.inject({ method: 'PUT', url: `/agents/${agentId}/context-docs`, payload: { paths: [] } }),
      app.inject({ method: 'GET', url: `/skills/${skillId}/context-docs` }),
      app.inject({ method: 'PUT', url: `/skills/${skillId}/context-docs`, payload: { paths: [] } }),
    ]);
    await app.close();
    expect(statuses.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404, 404]);
  });
});
