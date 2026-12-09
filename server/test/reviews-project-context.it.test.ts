import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type { Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  limit: 100,
   redisUrl: x,`;

const REVIEW: Review = { verdict: 'approve', summary: 'Looks fine.', score: 90, findings: [] };

type Db = PgFixture['handle']['db'];
type App = Awaited<ReturnType<typeof buildApp>>;

let seq = 0;

d('review run injects attached project documents (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  const tmpDirs: string[] = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
    for (const dir of tmpDirs) await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function makeClone(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'pc-clone-'));
    tmpDirs.push(dir);
    for (const [rel, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, rel)), { recursive: true });
      await writeFile(join(dir, rel), content);
    }
    return dir;
  }

  async function setupPr(db: Db, clonePath: string | null) {
    const name = `pc-api-${seq++}`;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 1000 + seq,
        title: 'Add limit',
        author: 'dev',
        branch: 'feat/x',
        base: 'main',
        headSha: 'abc12345',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
        body: 'Add limit.',
      })
      .returning();
    await db.insert(t.prFiles).values({
      prId: pr!.id,
      path: 'src/config.ts',
      additions: 1,
      deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  limit: 100,\n   redisUrl: x,',
    });
    return pr!;
  }

  async function newApp(llm: MockLLMProvider): Promise<App> {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
  }

  async function newAgent(app: App) {
    return (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: `PC${seq++}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'sys' },
      })
    ).json() as { id: string };
  }

  async function attachAgent(agentId: string, paths: string[]) {
    await pg.handle.db
      .insert(t.agentContextDocs)
      .values(paths.map((path, position) => ({ agentId, path, position })));
  }

  async function runAgent(app: App, prId: string, agentId: string) {
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/review`, payload: { agentId } });
    expect(res.statusCode).toBe(200);
    const runId = res.json().runs[0].run_id as string;
    const runs = await waitForPrRuns(pg.handle.db, prId, { expected: 1 });
    const trace = (await app.inject({ method: 'GET', url: `/runs/${runId}/trace` })).json();
    return { runs, trace };
  }

  const userMsg = (llm: MockLLMProvider): string => {
    const call = llm.calls.find((c) => c.method === 'completeStructured')!;
    const msgs = (call.req as { messages: { role: string; content: string }[] }).messages;
    return msgs.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  };
  const llmCalls = (llm: MockLLMProvider) => llm.calls.filter((c) => c.method !== 'listModels').length;

  it('injects docs (agent + skill, deduped) in order and records the trace', async () => {
    const big = 'x'.repeat(40_000);
    const clone = await makeClone({
      'specs/a.md': '# Spec A\nalpha-content',
      'docs/b.md': '# Doc B\nbravo-content',
      'docs/big.md': big,
    });
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    const app = await newApp(llm);
    const pr = await setupPr(pg.handle.db, clone);
    const agent = await newAgent(app);
    await attachAgent(agent.id, ['specs/a.md', 'docs/big.md', 'docs/missing.md', '../x.md']);
    const [skill] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId, name: `sk-${seq++}`, description: 'd', type: 'custom', source: 'manual', body: 'b' })
      .returning();
    await pg.handle.db.insert(t.agentSkills).values({ agentId: agent.id, skillId: skill!.id, order: 0, enabled: true });
    // 'specs/a.md' duplicates the agent's own attachment; 'docs/b.md' is new.
    await pg.handle.db.insert(t.skillContextDocs).values([
      { skillId: skill!.id, path: 'specs/a.md', position: 0 },
      { skillId: skill!.id, path: 'docs/b.md', position: 1 },
    ]);

    const { runs, trace } = await runAgent(app, pr.id, agent.id);
    expect(runs[0]!.status).toBe('done');

    const user = userMsg(llm);
    expect(user).toContain('## Project context');
    expect(user.indexOf('alpha-content')).toBeGreaterThan(-1);
    expect(user.indexOf('alpha-content')).toBeLessThan(user.indexOf('xxxx'));
    expect(user.indexOf('xxxx')).toBeLessThan(user.indexOf('bravo-content'));
    expect(user.split('alpha-content').length - 1).toBe(1); // deduped
    expect((user.match(/<untrusted/g) ?? []).length).toBeGreaterThanOrEqual(3);

    // AC-58
    expect(trace.specs_read).toEqual(['specs/a.md', 'docs/big.md', 'docs/b.md']);
    // AC-59 / AC-60
    const inc = trace.project_context.included as { path: string; tokens: number; truncated: boolean }[];
    expect(inc.map((i) => i.path)).toEqual(['specs/a.md', 'docs/big.md', 'docs/b.md']);
    expect(inc.every((i) => i.tokens > 0)).toBe(true);
    expect(inc.find((i) => i.path === 'docs/big.md')!.truncated).toBe(true);
    expect(inc.find((i) => i.path === 'specs/a.md')!.truncated).toBe(false);
    expect(trace.project_context.skipped).toEqual(
      expect.arrayContaining([
        { path: 'docs/missing.md', reason: 'missing' },
        { path: '../x.md', reason: 'unsafe_path' },
      ]),
    );
    // AC-61: slot equals the section text inside the user message
    expect(trace.prompt_assembly.specs).toContain('## Project context');
    expect(user).toContain(trace.prompt_assembly.specs);
    // Observability: counts only, never content
    const logMsgs = trace.log.map((e: { msg: string }) => e.msg).join('\n');
    expect(logMsgs).toContain('Project context: 3 document(s) attached, 2 skipped');
    // NFR-2: the counts line carries counts only, none of the document text
    const countsLine = trace.log
      .map((e: { msg: string }) => e.msg)
      .find((m: string) => m.startsWith('Project context:'))!;
    expect(countsLine).toMatch(/3 document\(s\) attached, 2 skipped/);
    for (const text of ['alpha-content', 'bravo-content', '# Doc B', 'xxxx']) {
      expect(countsLine).not.toContain(text);
      expect(logMsgs).not.toContain(text);
    }
  });

  it('reports total_limit when attached documents exceed the run budget', async () => {
    const files: Record<string, string> = {};
    const paths: string[] = [];
    for (let i = 0; i < 5; i++) {
      files[`docs/big${i}.md`] = 'y'.repeat(40_000);
      paths.push(`docs/big${i}.md`);
    }
    const clone = await makeClone(files);
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    const app = await newApp(llm);
    const pr = await setupPr(pg.handle.db, clone);
    const agent = await newAgent(app);
    await attachAgent(agent.id, paths);
    const { runs, trace } = await runAgent(app, pr.id, agent.id);
    expect(runs[0]!.status).toBe('done');
    const skipped = trace.project_context.skipped as { path: string; reason: string }[];
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.every((s) => s.reason === 'total_limit')).toBe(true);
    expect(trace.specs_read.length + skipped.length).toBe(5);
  });

  it('skips everything with no_clone when the repo has no clone_path, run still succeeds', async () => {
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    const app = await newApp(llm);
    const pr = await setupPr(pg.handle.db, null);
    const agent = await newAgent(app);
    await attachAgent(agent.id, ['specs/a.md', 'docs/b.md']);
    const { runs, trace } = await runAgent(app, pr.id, agent.id);
    expect(runs[0]!.status).toBe('done');
    expect(userMsg(llm)).not.toContain('## Project context');
    expect(trace.specs_read).toEqual([]);
    expect(trace.project_context.included).toEqual([]);
    expect(trace.project_context.skipped).toEqual([
      { path: 'specs/a.md', reason: 'no_clone' },
      { path: 'docs/b.md', reason: 'no_clone' },
    ]);
    expect(trace.prompt_assembly.specs ?? null).toBeNull();
  });

  it('agent without attachments: no section, empty specs_read, same LLM call count (AC-62)', async () => {
    const clone = await makeClone({ 'specs/a.md': 'alpha' });
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    const app = await newApp(llm);
    const pr = await setupPr(pg.handle.db, clone);
    const agent = await newAgent(app);
    const { runs, trace } = await runAgent(app, pr.id, agent.id);
    expect(runs[0]!.status).toBe('done');
    expect(userMsg(llm)).not.toContain('## Project context');
    expect(trace.specs_read).toEqual([]);
    expect(trace.project_context ?? null).toBeNull();
    expect(trace.prompt_assembly.specs ?? null).toBeNull();
    const baseline = llmCalls(llm);

    // Same run WITH docs makes the same number of LLM calls.
    const llm2 = new MockLLMProvider('openai', { structured: REVIEW });
    const app2 = await newApp(llm2);
    const pr2 = await setupPr(pg.handle.db, clone);
    const agent2 = await newAgent(app2);
    await attachAgent(agent2.id, ['specs/a.md']);
    await runAgent(app2, pr2.id, agent2.id);
    expect(llmCalls(llm2)).toBe(baseline);
  });

  it('a failed run keeps specs_read in its trace', async () => {
    const clone = await makeClone({ 'specs/a.md': 'alpha' });
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    vi.spyOn(llm, 'completeStructured').mockRejectedValue(new Error('llm down'));
    const app = await newApp(llm);
    const pr = await setupPr(pg.handle.db, clone);
    const agent = await newAgent(app);
    await attachAgent(agent.id, ['specs/a.md']);
    const { runs, trace } = await runAgent(app, pr.id, agent.id);
    expect(runs[0]!.status).toBe('failed');
    expect(runs[0]!.costUsd).toBeNull();
    expect(trace.specs_read).toEqual(['specs/a.md']);
    expect(trace.project_context.included).toHaveLength(1);
    expect(trace.prompt_assembly.specs).toContain('## Project context');
  });

  it('a resolver failure does not fail the run (best-effort)', async () => {
    const llm = new MockLLMProvider('openai', { structured: REVIEW });
    const app = await newApp(llm);
    vi.spyOn(app.container.projectContext, 'resolveForRun').mockRejectedValue(new Error('boom'));
    const pr = await setupPr(pg.handle.db, await makeClone({ 'specs/a.md': 'alpha' }));
    const agent = await newAgent(app);
    await attachAgent(agent.id, ['specs/a.md']);
    const { runs, trace } = await runAgent(app, pr.id, agent.id);
    expect(runs[0]!.status).toBe('done');
    expect(trace.specs_read).toEqual([]);
  });

  it('reads each PR from its own repo clone (AC-47)', async () => {
    const cloneA = await makeClone({ 'specs/a.md': 'CONTENT-OF-REPO-A' });
    const cloneB = await makeClone({ 'specs/a.md': 'CONTENT-OF-REPO-B' });
    const llmA = new MockLLMProvider('openai', { structured: REVIEW });
    const appA = await newApp(llmA);
    const prA = await setupPr(pg.handle.db, cloneA);
    const prB = await setupPr(pg.handle.db, cloneB);
    const agent = await newAgent(appA);
    await attachAgent(agent.id, ['specs/a.md']);
    await runAgent(appA, prA.id, agent.id);
    expect(userMsg(llmA)).toContain('CONTENT-OF-REPO-A');
    expect(userMsg(llmA)).not.toContain('CONTENT-OF-REPO-B');

    const llmB = new MockLLMProvider('openai', { structured: REVIEW });
    const appB = await newApp(llmB);
    await runAgent(appB, prB.id, agent.id);
    expect(userMsg(llmB)).toContain('CONTENT-OF-REPO-B');
    expect(userMsg(llmB)).not.toContain('CONTENT-OF-REPO-A');
  });
});
