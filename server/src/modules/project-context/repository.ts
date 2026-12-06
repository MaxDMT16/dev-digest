import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ProjectContextStore, WorkspaceUsage } from './types.js';

/** Data access for project-context attachments (tenancy through the owner's workspace). */
export class ProjectContextRepository implements ProjectContextStore {
  constructor(private db: Db) {}

  async repoInWorkspace(
    workspaceId: string,
    repoId: string,
  ): Promise<{ id: string; clonePath: string | null } | null> {
    const [row] = await this.db
      .select({ id: t.repos.id, clonePath: t.repos.clonePath })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row ?? null;
  }

  async agentInWorkspace(workspaceId: string, agentId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)));
    return !!row;
  }

  async skillInWorkspace(workspaceId: string, skillId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.skills.id })
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)));
    return !!row;
  }

  async getAgentPaths(agentId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.agentContextDocs.path })
      .from(t.agentContextDocs)
      .where(eq(t.agentContextDocs.agentId, agentId))
      .orderBy(asc(t.agentContextDocs.position));
    return rows.map((r) => r.path);
  }

  async getSkillPaths(skillId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.skillContextDocs.path })
      .from(t.skillContextDocs)
      .where(eq(t.skillContextDocs.skillId, skillId))
      .orderBy(asc(t.skillContextDocs.position));
    return rows.map((r) => r.path);
  }

  /** Replace the whole set in ONE transaction; position = array index. */
  async setAgentPaths(agentId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(t.agentContextDocs).where(eq(t.agentContextDocs.agentId, agentId));
      if (paths.length === 0) return;
      await tx
        .insert(t.agentContextDocs)
        .values(paths.map((path, position) => ({ agentId, path, position })));
    });
  }

  async setSkillPaths(skillId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(t.skillContextDocs).where(eq(t.skillContextDocs.skillId, skillId));
      if (paths.length === 0) return;
      await tx
        .insert(t.skillContextDocs)
        .values(paths.map((path, position) => ({ skillId, path, position })));
    });
  }

  /**
   * Per agent: own paths plus skills enabled on the link AND globally (link
   * order); plus every workspace skill's paths. Each agent counts regardless of
   * `agents.enabled`.
   */
  async workspaceUsage(workspaceId: string): Promise<WorkspaceUsage> {
    const agents = await this.db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(eq(t.agents.workspaceId, workspaceId));
    const agentIds = agents.map((a) => a.id);
    const own = new Map<string, string[]>();
    const links = new Map<string, string[]>();
    if (agentIds.length > 0) {
      const ownRows = await this.db
        .select({ agentId: t.agentContextDocs.agentId, path: t.agentContextDocs.path })
        .from(t.agentContextDocs)
        .where(inArray(t.agentContextDocs.agentId, agentIds))
        .orderBy(asc(t.agentContextDocs.position));
      for (const r of ownRows) own.set(r.agentId, [...(own.get(r.agentId) ?? []), r.path]);

      const linkRows = await this.db
        .select({ agentId: t.agentSkills.agentId, skillId: t.agentSkills.skillId })
        .from(t.agentSkills)
        .innerJoin(t.skills, eq(t.agentSkills.skillId, t.skills.id))
        .where(
          and(
            inArray(t.agentSkills.agentId, agentIds),
            eq(t.agentSkills.enabled, true),
            eq(t.skills.enabled, true),
            eq(t.skills.workspaceId, workspaceId),
          ),
        )
        .orderBy(asc(t.agentSkills.order));
      for (const r of linkRows) links.set(r.agentId, [...(links.get(r.agentId) ?? []), r.skillId]);
    }

    const skillRows = await this.db
      .select({ skillId: t.skillContextDocs.skillId, path: t.skillContextDocs.path })
      .from(t.skillContextDocs)
      .innerJoin(t.skills, eq(t.skillContextDocs.skillId, t.skills.id))
      .where(eq(t.skills.workspaceId, workspaceId))
      .orderBy(asc(t.skillContextDocs.position));
    const skillPaths = new Map<string, string[]>();
    for (const r of skillRows) skillPaths.set(r.skillId, [...(skillPaths.get(r.skillId) ?? []), r.path]);

    return {
      agents: agentIds.map((id) => ({ ownPaths: own.get(id) ?? [], skillIds: links.get(id) ?? [] })),
      skillPaths,
    };
  }

  /**
   * Union for the PR Brief: agents with `enabled = true` (name, id order), each
   * contributing its own paths then its enabled skills' paths (link order);
   * first position of a path wins.
   */
  async pathsForEnabledAgents(workspaceId: string): Promise<string[]> {
    const agents = await this.db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.enabled, true)))
      .orderBy(asc(t.agents.name), asc(t.agents.id));
    const agentIds = agents.map((a) => a.id);
    if (agentIds.length === 0) return [];

    const ownRows = await this.db
      .select({ agentId: t.agentContextDocs.agentId, path: t.agentContextDocs.path })
      .from(t.agentContextDocs)
      .where(inArray(t.agentContextDocs.agentId, agentIds))
      .orderBy(asc(t.agentContextDocs.position));
    const own = new Map<string, string[]>();
    for (const r of ownRows) own.set(r.agentId, [...(own.get(r.agentId) ?? []), r.path]);

    const linkRows = await this.db
      .select({ agentId: t.agentSkills.agentId, skillId: t.agentSkills.skillId })
      .from(t.agentSkills)
      .innerJoin(t.skills, eq(t.agentSkills.skillId, t.skills.id))
      .where(
        and(
          inArray(t.agentSkills.agentId, agentIds),
          eq(t.agentSkills.enabled, true),
          eq(t.skills.enabled, true),
          eq(t.skills.workspaceId, workspaceId),
        ),
      )
      .orderBy(asc(t.agentSkills.order));
    const links = new Map<string, string[]>();
    for (const r of linkRows) links.set(r.agentId, [...(links.get(r.agentId) ?? []), r.skillId]);

    const skillIds = [...new Set(linkRows.map((r) => r.skillId))];
    const skillPaths = new Map<string, string[]>();
    if (skillIds.length > 0) {
      const skillRows = await this.db
        .select({ skillId: t.skillContextDocs.skillId, path: t.skillContextDocs.path })
        .from(t.skillContextDocs)
        .where(inArray(t.skillContextDocs.skillId, skillIds))
        .orderBy(asc(t.skillContextDocs.position));
      for (const r of skillRows) skillPaths.set(r.skillId, [...(skillPaths.get(r.skillId) ?? []), r.path]);
    }

    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of agentIds) {
      const paths = [...(own.get(id) ?? []), ...(links.get(id) ?? []).flatMap((s) => skillPaths.get(s) ?? [])];
      for (const p of paths) {
        if (seen.has(p)) continue;
        seen.add(p);
        out.push(p);
      }
    }
    return out;
  }

  /** Paths of one run: the agent's own, then each given skill's in the given order. */
  async pathsForRun(
    agentId: string,
    skillIds: string[],
  ): Promise<{ agentPaths: string[]; skillPaths: string[][] }> {
    const agentPaths = await this.getAgentPaths(agentId);
    if (skillIds.length === 0) return { agentPaths, skillPaths: [] };
    const rows = await this.db
      .select({ skillId: t.skillContextDocs.skillId, path: t.skillContextDocs.path })
      .from(t.skillContextDocs)
      .where(inArray(t.skillContextDocs.skillId, skillIds))
      .orderBy(asc(t.skillContextDocs.position));
    const bySkill = new Map<string, string[]>();
    for (const r of rows) bySkill.set(r.skillId, [...(bySkill.get(r.skillId) ?? []), r.path]);
    return { agentPaths, skillPaths: skillIds.map((id) => bySkill.get(id) ?? []) };
  }
}
