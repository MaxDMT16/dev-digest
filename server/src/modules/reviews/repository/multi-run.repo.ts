import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import { AgentRunStatus, Verdict } from '@devdigest/shared';
import type { FindingRecord } from '@devdigest/shared';
import { findingRowToDto } from '../helpers.js';
import type {
  AgentEstimateRow,
  AgentRef,
  CreateMultiRunResult,
  MultiRunAgentRecord,
  MultiRunPull,
  MultiRunRecord,
  MultiRunStore,
} from '../multi-run-types.js';

/** `null` or an unknown DB status is reported as a failed run. */
function toStatus(raw: string | null): AgentRunStatus {
  const parsed = AgentRunStatus.safeParse(raw);
  return parsed.success ? parsed.data : 'failed';
}

function toVerdict(raw: string | null): Verdict | null {
  const parsed = Verdict.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Data access of the multi-agent review feature. Every read is workspace-scoped;
 * rows are mapped to domain types here and never leave this file.
 */
export class MultiRunRepository implements MultiRunStore {
  constructor(private db: Db) {}

  async pullInWorkspace(ws: string, prId: string): Promise<MultiRunPull | null> {
    const [row] = await this.db
      .select({ pr: t.pullRequests, repoFullName: t.repos.fullName })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.id, prId), eq(t.pullRequests.workspaceId, ws)));
    return row ? toPull(row.pr, row.repoFullName) : null;
  }

  async listEnabledAgents(ws: string): Promise<AgentRef[]> {
    const rows = await this.db
      .select({
        id: t.agents.id,
        name: t.agents.name,
        description: t.agents.description,
        provider: t.agents.provider,
        model: t.agents.model,
      })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, ws), eq(t.agents.enabled, true)))
      .orderBy(asc(t.agents.name), asc(t.agents.id));
    return rows;
  }

  /**
   * One transaction under a per-PR advisory lock, so two concurrent starts for the
   * same PR cannot both pass the active check.
   */
  createMultiRun(ws: string, prId: string, agents: AgentRef[]): Promise<CreateMultiRunResult> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'multi_agent_run:' + prId}, 0))`);

      const [active] = await tx
        .select({ id: t.multiAgentRuns.id })
        .from(t.multiAgentRuns)
        .innerJoin(t.agentRuns, eq(t.agentRuns.multiAgentRunId, t.multiAgentRuns.id))
        .where(
          and(
            eq(t.multiAgentRuns.prId, prId),
            eq(t.multiAgentRuns.workspaceId, ws),
            eq(t.agentRuns.status, 'running'),
          ),
        )
        .orderBy(desc(t.multiAgentRuns.ranAt))
        .limit(1);
      if (active) return { kind: 'active', activeId: active.id };

      const [multi] = await tx
        .insert(t.multiAgentRuns)
        .values({ workspaceId: ws, prId })
        .returning({ id: t.multiAgentRuns.id });
      const multiId = multi!.id;

      const inserted = await tx
        .insert(t.agentRuns)
        .values(
          agents.map((a) => ({
            workspaceId: ws,
            agentId: a.id,
            prId,
            provider: a.provider,
            model: a.model,
            status: 'running',
            source: 'local' as const,
            multiAgentRunId: multiId,
          })),
        )
        .returning({ id: t.agentRuns.id, agentId: t.agentRuns.agentId });

      const runIdByAgent = new Map(inserted.map((r) => [r.agentId, r.id]));
      return {
        kind: 'created',
        id: multiId,
        runs: agents.map((a) => ({ runId: runIdByAgent.get(a.id)!, agentId: a.id, agentName: a.name })),
      } satisfies CreateMultiRunResult;
    });
  }

  async getMultiRun(ws: string, id: string): Promise<MultiRunRecord | null> {
    const [record] = await this.load(ws, [eq(t.multiAgentRuns.id, id)], 1, true);
    return record ?? null;
  }

  listRecent(ws: string, limit: number): Promise<MultiRunRecord[]> {
    return this.load(ws, [], limit, false);
  }

  async latestForPull(ws: string, prId: string): Promise<MultiRunRecord | null> {
    const [record] = await this.load(ws, [eq(t.multiAgentRuns.prId, prId)], 1, false);
    return record ?? null;
  }

  /** Latest `done` run per agent; CI runs (`source = 'ci'`) never feed an estimate. */
  async estimates(ws: string, prId: string, agentIds: string[]): Promise<Map<string, AgentEstimateRow>> {
    const out = new Map<string, AgentEstimateRow>();
    if (agentIds.length === 0) return out;
    const rows = await this.db
      .selectDistinctOn([t.agentRuns.agentId], {
        agentId: t.agentRuns.agentId,
        runId: t.agentRuns.id,
        durationMs: t.agentRuns.durationMs,
        costUsd: t.agentRuns.costUsd,
        summary: t.reviews.summary,
      })
      .from(t.agentRuns)
      .leftJoin(t.reviews, and(eq(t.reviews.runId, t.agentRuns.id), eq(t.reviews.kind, 'review')))
      .where(
        and(
          eq(t.agentRuns.workspaceId, ws),
          eq(t.agentRuns.prId, prId),
          eq(t.agentRuns.status, 'done'),
          eq(t.agentRuns.source, 'local'),
          inArray(t.agentRuns.agentId, agentIds),
        ),
      )
      .orderBy(t.agentRuns.agentId, desc(t.agentRuns.ranAt), desc(t.agentRuns.id), desc(t.reviews.createdAt));
    for (const r of rows) {
      if (r.agentId === null) continue;
      out.set(r.agentId, {
        runId: r.runId,
        durationMs: r.durationMs,
        costUsd: r.costUsd ?? null,
        summary: r.summary ?? null,
      });
    }
    return out;
  }

  // ---- internals ----------------------------------------------------------

  /** Newest-first multi-runs of a workspace with their agent runs (and optionally findings). */
  private async load(
    ws: string,
    extra: ReturnType<typeof eq>[],
    limit: number,
    withFindings: boolean,
  ): Promise<MultiRunRecord[]> {
    const multis = await this.db
      .select({ multi: t.multiAgentRuns, pr: t.pullRequests, repoFullName: t.repos.fullName })
      .from(t.multiAgentRuns)
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.multiAgentRuns.prId))
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.multiAgentRuns.workspaceId, ws), ...extra))
      .orderBy(desc(t.multiAgentRuns.ranAt), desc(t.multiAgentRuns.id))
      .limit(limit);
    if (multis.length === 0) return [];

    const runs = await this.db
      .select({
        run: t.agentRuns,
        agentName: t.agents.name,
        agentDescription: t.agents.description,
      })
      .from(t.agentRuns)
      .leftJoin(t.agents, eq(t.agents.id, t.agentRuns.agentId))
      .where(
        and(
          eq(t.agentRuns.workspaceId, ws),
          inArray(t.agentRuns.multiAgentRunId, multis.map((m) => m.multi.id)),
        ),
      );

    const runIds = runs.map((r) => r.run.id);
    // `reviews.run_id` has no FK; keep the newest `review` row per run.
    const reviewByRun = new Map<string, typeof t.reviews.$inferSelect>();
    const findingsByReview = new Map<string, FindingRecord[]>();
    if (runIds.length > 0) {
      const reviews = await this.db
        .select()
        .from(t.reviews)
        .where(and(eq(t.reviews.workspaceId, ws), eq(t.reviews.kind, 'review'), inArray(t.reviews.runId, runIds)))
        .orderBy(asc(t.reviews.createdAt), asc(t.reviews.id));
      for (const rv of reviews) if (rv.runId) reviewByRun.set(rv.runId, rv); // later rows win
      const reviewIds = [...reviewByRun.values()].map((r) => r.id);
      if (withFindings && reviewIds.length > 0) {
        const rows = await this.db
          .select()
          .from(t.findings)
          .where(inArray(t.findings.reviewId, reviewIds))
          .orderBy(asc(t.findings.file), asc(t.findings.startLine), asc(t.findings.id));
        for (const f of rows) {
          const list = findingsByReview.get(f.reviewId);
          const dto = findingRowToDto(f);
          if (list) list.push(dto);
          else findingsByReview.set(f.reviewId, [dto]);
        }
      }
    }

    return multis.map(({ multi, pr, repoFullName }) => ({
      id: multi.id,
      ranAt: multi.ranAt,
      pull: toPull(pr, repoFullName),
      agents: runs
        .filter((r) => r.run.multiAgentRunId === multi.id)
        .map(({ run, agentName, agentDescription }): MultiRunAgentRecord => {
          const review = reviewByRun.get(run.id) ?? null;
          return {
            runId: run.id,
            agentId: run.agentId,
            agentName: agentName ?? null,
            agentDescription: agentDescription ?? null,
            status: toStatus(run.status),
            error: run.error,
            ranAt: run.ranAt,
            durationMs: run.durationMs,
            costUsd: run.costUsd ?? null,
            score: run.score,
            verdict: review ? toVerdict(review.verdict) : null,
            summary: review?.summary ?? null,
            findingsCount: run.findingsCount,
            reviewId: review?.id ?? null,
            findings: review ? (findingsByReview.get(review.id) ?? []) : [],
          };
        }),
    }));
  }
}

function toPull(pr: typeof t.pullRequests.$inferSelect, repoFullName: string | null): MultiRunPull {
  return {
    id: pr.id,
    number: pr.number,
    title: pr.title,
    repoId: pr.repoId,
    repoFullName,
    headSha: pr.headSha ?? null,
  };
}
