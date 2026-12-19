import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { CiInstallationRow } from '../../db/rows.js';
import {
  SlugTakenRaceError,
  type CiExportStore,
  type ExportAgent,
  type ExportRepo,
  type ExportSkill,
  type InstalledConfig,
  type InstallationRecord,
  type MemoryRow,
  type UpsertInstallation,
} from './types.js';

const SLUG_CONSTRAINT = 'ci_installations_ws_repo_slug_uq';

/** `constraint_name` of a Postgres unique violation, surfaced directly or wrapped by drizzle (`cause`). */
function uniqueConstraint(err: unknown): string | null {
  const e = err as {
    code?: string;
    constraint_name?: string;
    cause?: { code?: string; constraint_name?: string };
  };
  if (e?.code === '23505') return e.constraint_name ?? '';
  if (e?.cause?.code === '23505') return e.cause.constraint_name ?? '';
  return null;
}

const EMPTY_CONFIG: InstalledConfig = {
  provider: 'openrouter',
  model: '',
  system_prompt_sha256: '',
  strategy: 'single-pass',
  ci_fail_on: 'critical',
  skills: [],
};

function toRecord(
  row: CiInstallationRow,
  agentName: string,
  latestRun: InstallationRecord['latestRun'],
): InstallationRecord {
  const cfg = (row.installedConfig ?? {}) as Partial<InstalledConfig>;
  return {
    id: row.id,
    agentId: row.agentId,
    agentName,
    repoId: row.repoId,
    repoFullName: row.repo,
    githubRepoId: row.githubRepoId,
    agentSlug: row.agentSlug,
    triggers: Array.isArray(row.triggers) ? (row.triggers as string[]) : [],
    postAs: row.postAs,
    manifestVersion: row.manifestVersion,
    workflowTemplateVersion: row.workflowTemplateVersion,
    runnerVersion: row.runnerVersion,
    installedConfig: { ...EMPTY_CONFIG, ...cfg, skills: Array.isArray(cfg.skills) ? cfg.skills : [] },
    installMode: row.installMode,
    state: row.state,
    prUrl: row.prUrl,
    prNumber: row.prNumber,
    branch: row.branch,
    installedAt: row.installedAt,
    activatedAt: row.activatedAt,
    lastSuccessAt: row.lastSuccessAt,
    checkState: row.checkState,
    nextCheckAt: row.nextCheckAt,
    latestRun,
  };
}

/** Data access for Export to CI: agent/skill/memory reads and the `ci_installations` record. */
export class CiExportRepository implements CiExportStore {
  constructor(private db: Db) {}

  async getAgent(workspaceId: string, agentId: string): Promise<ExportAgent | null> {
    const [row] = await this.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)));
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      provider: row.provider,
      model: row.model,
      systemPrompt: row.systemPrompt,
      strategy: row.strategy,
      ciFailOn: row.ciFailOn,
      version: row.version,
    };
  }

  async getRepo(workspaceId: string, repoId: string): Promise<ExportRepo | null> {
    const [row] = await this.db
      .select({ id: t.repos.id, owner: t.repos.owner, name: t.repos.name, fullName: t.repos.fullName })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row ?? null;
  }

  /** Enabled on the link AND globally, in `agent_skills.order` (same rule as the review run). */
  async enabledSkills(agentId: string): Promise<ExportSkill[]> {
    const rows = await this.db
      .select({ skill: t.skills })
      .from(t.agentSkills)
      .innerJoin(t.skills, eq(t.agentSkills.skillId, t.skills.id))
      .where(
        and(eq(t.agentSkills.agentId, agentId), eq(t.agentSkills.enabled, true), eq(t.skills.enabled, true)),
      )
      .orderBy(asc(t.agentSkills.order));
    return rows.map(({ skill }) => ({
      id: skill.id,
      name: skill.name,
      type: skill.type,
      version: skill.version,
      description: skill.description,
      body: skill.body,
    }));
  }

  async repoMemory(workspaceId: string, repoId: string): Promise<MemoryRow[]> {
    const rows = await this.db
      .select({
        kind: t.memory.kind,
        content: t.memory.content,
        confidence: t.memory.confidence,
        createdAt: t.memory.createdAt,
      })
      .from(t.memory)
      .where(
        and(eq(t.memory.workspaceId, workspaceId), eq(t.memory.repoId, repoId), eq(t.memory.scope, 'repo')),
      );
    return rows;
  }

  async listRepoInstallations(workspaceId: string, repoId: string): Promise<InstallationRecord[]> {
    const rows = await this.db
      .select({ row: t.ciInstallations, agentName: t.agents.name })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(and(eq(t.ciInstallations.workspaceId, workspaceId), eq(t.ciInstallations.repoId, repoId)))
      .orderBy(asc(t.ciInstallations.installedAt));
    return rows.map((r) => toRecord(r.row, r.agentName, null));
  }

  async listAgentInstallations(workspaceId: string, agentId: string): Promise<InstallationRecord[]> {
    const rows = await this.db
      .select({ row: t.ciInstallations, agentName: t.agents.name })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(and(eq(t.ciInstallations.workspaceId, workspaceId), eq(t.ciInstallations.agentId, agentId)))
      .orderBy(desc(t.ciInstallations.installedAt));
    if (rows.length === 0) return [];
    const runs = await this.db
      .selectDistinctOn([t.ciRuns.ciInstallationId], {
        installationId: t.ciRuns.ciInstallationId,
        status: t.ciRuns.status,
        ranAt: t.ciRuns.ranAt,
      })
      .from(t.ciRuns)
      .where(
        and(
          inArray(
            t.ciRuns.ciInstallationId,
            rows.map((r) => r.row.id),
          ),
          ne(t.ciRuns.status, 'rejected'),
        ),
      )
      .orderBy(t.ciRuns.ciInstallationId, desc(t.ciRuns.ranAt));
    const latest = new Map<string, InstallationRecord['latestRun']>();
    for (const r of runs) {
      if (r.installationId && r.ranAt && (r.status === 'succeeded' || r.status === 'gate_failed')) {
        latest.set(r.installationId, { outcome: r.status, ranAt: r.ranAt });
      }
    }
    return rows.map((r) => toRecord(r.row, r.agentName, latest.get(r.row.id) ?? null));
  }

  async upsertInstallation(i: UpsertInstallation): Promise<InstallationRecord> {
    const values = {
      workspaceId: i.workspaceId,
      agentId: i.agentId,
      repoId: i.repoId,
      repo: i.repoFullName,
      githubRepoId: i.githubRepoId,
      agentSlug: i.agentSlug,
      targetType: 'gha' as const,
      triggers: i.triggers,
      postAs: i.postAs,
      manifestVersion: i.manifestVersion,
      workflowTemplateVersion: i.workflowTemplateVersion,
      runnerVersion: i.runnerVersion,
      installedConfig: i.installedConfig,
      installMode: i.installMode,
      state: i.state,
      prUrl: i.prUrl,
      prNumber: i.prNumber,
      branch: i.branch,
      activatedAt: i.activatedAt,
      installedAt: i.now,
      updatedAt: i.now,
    };
    try {
      const [row] = await this.db
        .insert(t.ciInstallations)
        .values(values)
        .onConflictDoUpdate({
          target: [t.ciInstallations.workspaceId, t.ciInstallations.repoId, t.ciInstallations.agentId],
          set: {
            ...values,
            // A fresh install restarts the sync bookkeeping.
            lastCheckedAt: null,
            lastSuccessAt: null,
            checkState: 'never',
            nextCheckAt: null,
          },
        })
        .returning();
      const [agent] = await this.db
        .select({ name: t.agents.name })
        .from(t.agents)
        .where(eq(t.agents.id, i.agentId));
      return toRecord(row!, agent?.name ?? '', null);
    } catch (err) {
      if (uniqueConstraint(err) === SLUG_CONSTRAINT) throw new SlugTakenRaceError(i.agentSlug);
      throw err;
    }
  }

  async deleteInstallation(workspaceId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(t.ciInstallations)
      .where(and(eq(t.ciInstallations.workspaceId, workspaceId), eq(t.ciInstallations.id, id)))
      .returning({ id: t.ciInstallations.id });
    return rows.length > 0;
  }
}

