import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, asc } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import * as t from '../src/db/schema.js';
import { AgentsRepository } from '../src/modules/agents/repository.js';
import { EvalRepository } from '../src/modules/eval/repository.js';
import type { Db } from '../src/db/client.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[agents-promote] Docker not available — skipping integration tests.');
}

d('AgentsRepository.promoteConfig (integration)', () => {
  let pg: PgFixture;
  let db: Db;
  let repo: AgentsRepository;
  let ws: string;
  let otherWs: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    repo = new AgentsRepository(db);
    [{ id: ws }] = (await db.insert(t.workspaces).values({ name: 'ws' }).returning()) as [{ id: string }];
    [{ id: otherWs }] = (await db.insert(t.workspaces).values({ name: 'other' }).returning()) as [{ id: string }];
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function skill(workspaceId = ws) {
    const [s] = await db
      .insert(t.skills)
      .values({
        workspaceId,
        name: `s-${++seq}`,
        description: 'd',
        type: 'custom',
        source: 'manual',
        body: 'b',
      })
      .returning();
    return s!.id;
  }

  const links = async (agentId: string) =>
    (
      await db
        .select({ skillId: t.agentSkills.skillId, order: t.agentSkills.order, enabled: t.agentSkills.enabled })
        .from(t.agentSkills)
        .where(eq(t.agentSkills.agentId, agentId))
        .orderBy(asc(t.agentSkills.order))
    ).map((l) => ({ ...l }));

  it('writes version N+1 with the snapshot prompt, model and skills, and keeps older versions and eval runs', async () => {
    const agent = await repo.insert({
      workspaceId: ws,
      name: 'promote-me',
      provider: 'openai',
      model: 'gpt-4o-mini',
      systemPrompt: 'old prompt',
    });
    const [s1, s2, s3] = [await skill(), await skill(), await skill()] as [string, string, string];
    await repo.setSkillItems(agent.id, [
      { skillId: s3, enabled: true },
      { skillId: s1, enabled: true },
    ]);
    await repo.update(ws, agent.id, { systemPrompt: 'edited prompt' }); // v2
    const before = await repo.listVersions(agent.id);
    expect(before.map((v) => v.version)).toEqual([2, 1]);

    // an eval run that must stay untouched
    const evalRepo = new EvalRepository(db);
    const run = await evalRepo.createRun(ws, {
      agentId: agent.id,
      config: { config_version: 2, provider: 'openai', model: 'gpt-4o-mini', system_prompt: 'edited prompt', skills: null },
      datasetVersion: 0,
      startedAt: new Date(),
      cases: [],
    });

    const out = await repo.promoteConfig(ws, agent.id, {
      provider: 'anthropic',
      model: 'claude-x',
      systemPrompt: 'promoted prompt',
      skillIds: [s2, s1],
    });
    expect(out).toEqual({ version: 3, skippedSkillIds: [] });

    const row = await repo.getById(ws, agent.id);
    expect(row).toMatchObject({ version: 3, provider: 'anthropic', model: 'claude-x', systemPrompt: 'promoted prompt' });

    // snapshot ids first (enabled, in order), other linked skills appended disabled
    expect(await links(agent.id)).toEqual([
      { skillId: s2, order: 0, enabled: true },
      { skillId: s1, order: 1, enabled: true },
      { skillId: s3, order: 2, enabled: false },
    ]);

    const versions = await repo.listVersions(agent.id);
    expect(versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(versions[0]?.configJson).toMatchObject({
      provider: 'anthropic',
      model: 'claude-x',
      system_prompt: 'promoted prompt',
      skills: [s2, s1, s3],
    });
    // older rows untouched
    expect(versions[1]).toMatchObject(before[0]!);
    expect(versions[2]).toMatchObject(before[1]!);

    const [runAfter] = await db.select().from(t.evalRuns).where(eq(t.evalRuns.id, run.id));
    expect(runAfter).toMatchObject({ status: 'running', configVersion: 2 });
  });

  it('skillIds: null leaves the skill links unchanged (AC-91)', async () => {
    const agent = await repo.insert({
      workspaceId: ws,
      name: 'null-skills',
      provider: 'openai',
      model: 'm',
      systemPrompt: 'p',
    });
    const a = await skill();
    const b = await skill();
    await repo.setSkillItems(agent.id, [
      { skillId: a, enabled: true },
      { skillId: b, enabled: false },
    ]);
    const before = await links(agent.id);

    const out = await repo.promoteConfig(ws, agent.id, {
      provider: 'openai',
      model: 'm2',
      systemPrompt: 'p2',
      skillIds: null,
    });
    expect(out).toEqual({ version: 2, skippedSkillIds: [] });
    expect(await links(agent.id)).toEqual(before);
    const v = (await repo.listVersions(agent.id))[0];
    expect(v?.configJson).toMatchObject({ model: 'm2', system_prompt: 'p2', skills: [a, b] });
  });

  it('skips snapshot skill ids that no longer exist in the workspace and reports them', async () => {
    const agent = await repo.insert({
      workspaceId: ws,
      name: 'skip-missing',
      provider: 'openai',
      model: 'm',
      systemPrompt: 'p',
    });
    const mine = await skill();
    const foreign = await skill(otherWs);
    const ghost = crypto.randomUUID();
    const out = await repo.promoteConfig(ws, agent.id, {
      provider: 'openai',
      model: 'm',
      systemPrompt: 'p',
      skillIds: [mine, foreign, ghost],
    });
    expect(out?.version).toBe(2);
    expect(new Set(out?.skippedSkillIds)).toEqual(new Set([foreign, ghost]));
    expect(await links(agent.id)).toEqual([{ skillId: mine, order: 0, enabled: true }]);
  });

  it('returns undefined for an unknown agent or another workspace and writes nothing', async () => {
    const agent = await repo.insert({
      workspaceId: ws,
      name: 'scoped',
      provider: 'openai',
      model: 'm',
      systemPrompt: 'p',
    });
    const cfg = { provider: 'openai' as const, model: 'x', systemPrompt: 'y', skillIds: null };
    expect(await repo.promoteConfig(ws, crypto.randomUUID(), cfg)).toBeUndefined();
    expect(await repo.promoteConfig(otherWs, agent.id, cfg)).toBeUndefined();
    expect((await repo.getById(ws, agent.id))?.version).toBe(1);
    expect(await repo.listVersions(agent.id)).toHaveLength(1);
  });
});
