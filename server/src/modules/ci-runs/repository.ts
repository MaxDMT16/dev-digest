import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  CiTrigger,
  ciWorkflowPath,
  type CiRun,
  type CiRunNotice,
  type CiRejectReason,
} from '@devdigest/shared';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { CI_SOURCE } from './constants.js';
import {
  isUniqueViolation,
  parseCheckState,
  parseCounts,
  parseFindings,
  parseVerdict,
  prGithubUrl,
} from './helpers.js';
import type {
  AcceptedRunInsert,
  CheckPatch,
  CiRunsStore,
  InstallationRecord,
  RejectedRunInsert,
} from './types.js';

type Cond = NonNullable<Parameters<typeof and>[number]>;

/**
 * Accepted runs are selected by status only: `agent_run_id` is ON DELETE SET NULL, so a run whose
 * agent run was deleted stays listed (AC-138, AC-141).
 */
export const acceptedRunsCondition = (base: Cond[]) =>
  and(...base, inArray(t.ciRuns.status, ['succeeded', 'gate_failed']));

export const noticesCondition = (base: Cond[]) => and(...base, eq(t.ciRuns.status, 'rejected'));

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** Data access for CI sync and the CI runs list. Workspace-scoped; never deletes a run. */
export class CiRunsRepository implements CiRunsStore {
  constructor(private db: Db) {}

  async listInstallations(workspaceId: string): Promise<InstallationRecord[]> {
    const rows = await this.db
      .select({ i: t.ciInstallations, agentName: t.agents.name })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(eq(t.ciInstallations.workspaceId, workspaceId))
      .orderBy(t.ciInstallations.installedAt);
    if (rows.length === 0) return [];

    // Latest accepted run per installation (AC-114).
    const latest = new Map<string, { outcome: 'succeeded' | 'gate_failed'; ran_at: string }>();
    const accepted = await this.db
      .select({ id: t.ciRuns.ciInstallationId, status: t.ciRuns.status, ranAt: t.ciRuns.ranAt })
      .from(t.ciRuns)
      .where(
        and(
          eq(t.ciRuns.workspaceId, workspaceId),
          inArray(
            t.ciRuns.ciInstallationId,
            rows.map((r) => r.i.id),
          ),
          ne(t.ciRuns.status, 'rejected'),
        ),
      )
      .orderBy(desc(t.ciRuns.ranAt));
    for (const a of accepted) {
      if (!a.id || !a.ranAt || latest.has(a.id)) continue;
      if (a.status === 'succeeded' || a.status === 'gate_failed') {
        latest.set(a.id, { outcome: a.status, ran_at: a.ranAt.toISOString() });
      }
    }

    return rows.map(({ i, agentName }) => {
      const triggers = z.array(CiTrigger).safeParse(i.triggers);
      return {
        id: i.id,
        agent_id: i.agentId,
        agent_name: agentName,
        agent_slug: i.agentSlug,
        repo_id: i.repoId,
        repo_full_name: i.repo,
        github_repo_id: i.githubRepoId,
        target: i.targetType,
        triggers: triggers.success ? triggers.data : [],
        post_as: i.postAs,
        manifest_version: i.manifestVersion,
        workflow_template_version: i.workflowTemplateVersion,
        runner_version: i.runnerVersion,
        install_mode: i.installMode ?? 'pr',
        state: i.state,
        pr_url: i.prUrl,
        branch: i.branch,
        workflow_path: ciWorkflowPath(i.agentSlug),
        installed_at: i.installedAt.toISOString(),
        outdated: false, // the CI tab reads `outdated` from ci-export
        latest_run: latest.get(i.id) ?? null,
        check: {
          state: parseCheckState(i.checkState),
          last_success_at: iso(i.lastSuccessAt),
          next_check_at: iso(i.nextCheckAt),
        },
        workspaceId: i.workspaceId,
        prNumber: i.prNumber,
        activatedAt: i.activatedAt,
        lastCheckedAt: i.lastCheckedAt,
        installedAtDate: i.installedAt,
      } satisfies InstallationRecord;
    });
  }

  async updateCheck(installationId: string, p: CheckPatch): Promise<void> {
    await this.db
      .update(t.ciInstallations)
      .set({
        checkState: p.checkState,
        lastCheckedAt: p.lastCheckedAt,
        ...(p.lastSuccessAt ? { lastSuccessAt: p.lastSuccessAt } : {}),
        nextCheckAt: p.nextCheckAt,
      })
      .where(eq(t.ciInstallations.id, installationId));
  }

  async activate(installationId: string, activatedAt: Date): Promise<void> {
    await this.db
      .update(t.ciInstallations)
      .set({ state: 'active', activatedAt, updatedAt: new Date() })
      .where(and(eq(t.ciInstallations.id, installationId), eq(t.ciInstallations.state, 'pending')));
  }

  async markPrClosed(installationId: string): Promise<void> {
    await this.db
      .update(t.ciInstallations)
      .set({ state: 'pr_closed', updatedAt: new Date() })
      .where(and(eq(t.ciInstallations.id, installationId), eq(t.ciInstallations.state, 'pending')));
  }

  async setGithubRepoId(installationId: string, githubRepoId: number): Promise<void> {
    await this.db
      .update(t.ciInstallations)
      .set({ githubRepoId, updatedAt: new Date() })
      .where(and(eq(t.ciInstallations.id, installationId), isNull(t.ciInstallations.githubRepoId)));
  }

  async storedAttempts(repoId: string, githubRunIds: number[]): Promise<Set<string>> {
    if (githubRunIds.length === 0) return new Set();
    const rows = await this.db
      .select({ run: t.ciRuns.githubRunId, attempt: t.ciRuns.runAttempt })
      .from(t.ciRuns)
      .where(and(eq(t.ciRuns.repoId, repoId), inArray(t.ciRuns.githubRunId, githubRunIds)));
    return new Set(rows.map((r) => `${r.run}:${r.attempt}`));
  }

  async insertAccepted(i: AcceptedRunInsert): Promise<boolean> {
    try {
      await this.db.transaction(async (tx) => {
        const [run] = await tx.insert(t.agentRuns).values(i.agentRun).returning({ id: t.agentRuns.id });
        const runId = run!.id;
        await tx.insert(t.runTraces).values({ runId, trace: i.trace });
        await tx.insert(t.ciRuns).values({
          workspaceId: i.workspaceId,
          ciInstallationId: i.installationId,
          repoId: i.repoId,
          repoFullName: i.repoFullName,
          agentId: i.agentId,
          agentRunId: runId,
          githubRunId: i.githubRunId,
          runAttempt: i.runAttempt,
          prNumber: i.prNumber,
          headSha: i.headSha,
          ranAt: i.ranAt,
          status: i.status,
          verdict: i.verdict,
          runnerVersion: i.runnerVersion,
          findingsCount: i.findingsCount,
          counts: i.counts,
          findings: i.findings,
          costUsd: i.costUsd,
          durationMs: i.durationMs,
          githubUrl: i.runUrl,
          jobUrl: i.jobUrl,
          source: CI_SOURCE,
        });
      });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false; // the transaction rolled back: no orphan agent run
      throw err;
    }
  }

  async insertRejected(i: RejectedRunInsert): Promise<boolean> {
    try {
      await this.db.insert(t.ciRuns).values({
        workspaceId: i.workspaceId,
        ciInstallationId: i.installationId,
        repoId: i.repoId,
        repoFullName: i.repoFullName,
        agentId: i.agentId,
        githubRunId: i.githubRunId,
        runAttempt: i.runAttempt,
        prNumber: i.prNumber,
        headSha: i.headSha,
        ranAt: i.ranAt,
        status: 'rejected',
        rejectReason: i.reason,
        conclusion: i.conclusion,
        githubUrl: i.runUrl,
        source: CI_SOURCE,
      });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false;
      throw err;
    }
  }

  async listRuns(
    workspaceId: string,
    q: { agentId?: string; limit: number },
  ): Promise<{ runs: CiRun[]; notices: CiRunNotice[] }> {
    const base = [eq(t.ciRuns.workspaceId, workspaceId)];
    if (q.agentId) base.push(eq(t.ciRuns.agentId, q.agentId));

    const select = {
      r: t.ciRuns,
      agentName: t.agents.name,
      studioPrId: t.pullRequests.id,
    };
    const fetchRows = (cond: ReturnType<typeof and>) =>
      this.db
        .select(select)
        .from(t.ciRuns)
        .leftJoin(t.agents, eq(t.agents.id, t.ciRuns.agentId))
        .leftJoin(
          t.pullRequests,
          and(eq(t.pullRequests.repoId, t.ciRuns.repoId), eq(t.pullRequests.number, t.ciRuns.prNumber)),
        )
        .where(cond)
        .orderBy(sql`${t.ciRuns.ranAt} desc nulls last`, desc(t.ciRuns.createdAt))
        .limit(q.limit);

    const [runRows, noticeRows] = await Promise.all([
      fetchRows(acceptedRunsCondition(base)),
      fetchRows(noticesCondition(base)),
    ]);

    const runs: CiRun[] = [];
    for (const { r, agentName, studioPrId } of runRows) {
      if ((r.status !== 'succeeded' && r.status !== 'gate_failed') || r.prNumber === null) continue;
      runs.push({
        id: r.id,
        installation_id: r.ciInstallationId,
        agent: { id: r.agentId, name: agentName },
        repo_id: r.repoId,
        repo_full_name: r.repoFullName,
        pr_number: r.prNumber,
        pr_github_url: prGithubUrl(r.repoFullName, r.prNumber),
        studio_pr_id: studioPrId,
        outcome: r.status,
        verdict: parseVerdict(r.verdict),
        findings_count: r.findingsCount ?? 0,
        counts: parseCounts(r.counts),
        runner_version: r.runnerVersion ?? '',
        cost_usd: r.costUsd, // null = unknown
        duration_ms: r.durationMs,
        job_url: r.jobUrl,
        run_url: r.githubUrl ?? '',
        run_attempt: r.runAttempt,
        ran_at: (r.ranAt ?? r.createdAt).toISOString(),
        findings: parseFindings(r.findings),
      });
    }

    const notices: CiRunNotice[] = noticeRows.map(({ r, agentName }) => ({
      id: r.id,
      repo_full_name: r.repoFullName,
      agent_id: r.agentId,
      agent_name: agentName,
      pr_number: r.prNumber,
      run_url: r.githubUrl ?? '',
      run_attempt: r.runAttempt,
      reason: r.rejectReason as CiRejectReason,
      conclusion: r.conclusion,
      ran_at: (r.ranAt ?? r.createdAt).toISOString(),
    }));
    return { runs, notices };
  }
}
