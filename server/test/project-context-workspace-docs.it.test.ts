import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { ProjectContextRepository } from '../src/modules/project-context/repository.js';
import { ProjectContextService } from '../src/modules/project-context/service.js';
import { readContainedFileResult } from '../src/platform/contained-read.js';
import { directoryExists, walkMarkdownFiles } from '../src/platform/md-walk.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('ProjectContextService.resolveForWorkspace (Testcontainers pg)', () => {
  let pg: PgFixture;
  let clone: string;

  beforeAll(async () => {
    pg = await startPg();
    clone = await mkdtemp(join(tmpdir(), 'pcw-clone-'));
    const files: Record<string, string> = {
      'specs/shared.md': '# shared',
      'specs/a-only.md': '# a only',
      'docs/skill-on.md': '# skill on',
      'docs/link-off.md': '# link off',
      'docs/disabled-agent.md': '# disabled agent',
    };
    for (const [rel, content] of Object.entries(files)) {
      await mkdir(dirname(join(clone, rel)), { recursive: true });
      await writeFile(join(clone, rel), content);
    }
  });
  afterAll(async () => {
    await pg?.stop();
    if (clone) await rm(clone, { recursive: true, force: true });
  });

  const service = () =>
    new ProjectContextService({
      store: new ProjectContextRepository(pg.handle.db),
      fs: { walk: walkMarkdownFiles, read: readContainedFileResult, exists: directoryExists },
      roots: [],
      now: () => new Date(),
    });

  it('unions enabled agents and their enabled skills, deduplicated, in deterministic order', async () => {
    const db = pg.handle.db;
    const [ws] = await db.insert(t.workspaces).values({ name: 'pcw' }).returning();
    const workspaceId = ws!.id;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'pcw', fullName: 'acme/pcw', clonePath: clone })
      .returning();
    const mkAgent = async (name: string, enabled: boolean) =>
      (
        await db
          .insert(t.agents)
          .values({ workspaceId, name, provider: 'openai', model: 'gpt-4.1', systemPrompt: 's', enabled })
          .returning()
      )[0]!;
    const mkSkill = async (name: string, enabled: boolean) =>
      (
        await db
          .insert(t.skills)
          .values({ workspaceId, name, description: 'd', type: 'custom', source: 'manual', body: 'b', enabled })
          .returning()
      )[0]!;
    const a1 = await mkAgent('Alpha', true);
    const a2 = await mkAgent('Beta', true);
    const a3 = await mkAgent('Gamma', false);
    const sOn = await mkSkill('on', true);
    const sLinkOff = await mkSkill('link-off', true);
    await db.insert(t.agentContextDocs).values([
      { agentId: a1.id, path: 'specs/shared.md', position: 0 },
      { agentId: a1.id, path: 'specs/a-only.md', position: 1 },
      { agentId: a2.id, path: 'specs/shared.md', position: 0 },
      { agentId: a3.id, path: 'docs/disabled-agent.md', position: 0 },
    ]);
    await db.insert(t.skillContextDocs).values([
      { skillId: sOn.id, path: 'docs/skill-on.md', position: 0 },
      { skillId: sLinkOff.id, path: 'docs/link-off.md', position: 0 },
    ]);
    await db.insert(t.agentSkills).values([
      { agentId: a2.id, skillId: sOn.id, order: 0, enabled: true },
      { agentId: a2.id, skillId: sLinkOff.id, order: 1, enabled: false },
    ]);

    const res = await service().resolveForWorkspace({
      workspaceId,
      repoId: repo!.id,
      maxTotalTokens: 6000,
    });
    expect(res.docs.map((x) => x.path)).toEqual(['specs/shared.md', 'specs/a-only.md', 'docs/skill-on.md']);
    expect(res.skipped).toEqual([]);
    expect(res.attachedCount).toBe(3);
    expect(res.docs[0]!.content).toBe('# shared');
  });

  it('reports no_clone for a null clone_path and a missing directory', async () => {
    const db = pg.handle.db;
    const [ws] = await db.insert(t.workspaces).values({ name: 'pcw2' }).returning();
    const workspaceId = ws!.id;
    const [agent] = await db
      .insert(t.agents)
      .values({ workspaceId, name: 'A', provider: 'openai', model: 'gpt-4.1', systemPrompt: 's' })
      .returning();
    await db.insert(t.agentContextDocs).values({ agentId: agent!.id, path: 'specs/x.md', position: 0 });
    for (const [name, clonePath] of [
      ['nullclone', null],
      ['gone', join(tmpdir(), 'pcw-does-not-exist-xyz')],
    ] as const) {
      const [repo] = await db
        .insert(t.repos)
        .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
        .returning();
      const res = await service().resolveForWorkspace({ workspaceId, repoId: repo!.id, maxTotalTokens: 6000 });
      expect(res.docs).toEqual([]);
      expect(res.skipped).toEqual([{ path: 'specs/x.md', reason: 'no_clone' }]);
      expect(res.attachedCount).toBe(1);
    }
  });
});
