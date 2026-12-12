import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import {
  EvalCaseFile,
  EvalCaseInputs,
  EvalCaseResult,
  EvalConfigSnapshot,
  EvalExpectations,
  Provider,
} from '@devdigest/shared';
import type {
  EvalCase,
  EvalDashboardRun,
  EvalRunDetail,
  EvalRunSummary,
  EvalTrendPoint,
} from '@devdigest/shared';
import { ConflictError } from '../../platform/errors.js';
import type {
  CreateRunInput,
  DashboardAgentRow,
  EvalAgent,
  EvalCaseEdit,
  EvalCaseSnapshot,
  EvalLogger,
  EvalRunAggregate,
  EvalStore,
  FindingDraftSource,
  NewEvalCase,
  RunCaseRow,
  SkillVersionRow,
} from './types.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type CaseRow = typeof t.evalCases.$inferSelect;
type RunRow = typeof t.evalRuns.$inferSelect;
type ResultRow = typeof t.evalRunResults.$inferSelect;

const NOOP_LOG: EvalLogger = { warn() {} };

/** Postgres unique_violation, surfaced directly or wrapped by drizzle (`cause`). */
function uniqueViolation(err: unknown): { constraint: string } | null {
  const e = err as {
    code?: string;
    constraint_name?: string;
    message?: string;
    cause?: { code?: string; constraint_name?: string; message?: string };
  };
  if (e?.code !== '23505' && e?.cause?.code !== '23505') return null;
  const constraint =
    e.constraint_name ?? e.cause?.constraint_name ?? `${e.message ?? ''} ${e.cause?.message ?? ''}`;
  return { constraint };
}

/** A ConflictError (409) carrying a specific machine code instead of the generic `conflict`. */
function conflict(code: string, message: string): ConflictError {
  const err = new ConflictError(message, { code });
  Object.defineProperty(err, 'code', { value: code, enumerable: true, configurable: true });
  return err;
}

function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

/**
 * Eval data-access (SPEC-03). Workspace-scoped; every case write is ONE
 * transaction together with its dataset-version bump (AC-24). jsonb columns are
 * `safeParse`d on read: an invalid row degrades (null / empty + warn), never a 500.
 */
export class EvalRepository implements EvalStore {
  constructor(
    private db: Db,
    private log: EvalLogger = NOOP_LOG,
  ) {}

  // ================================================================ mapping

  private toCase(r: CaseRow): EvalCase {
    const files = EvalCaseFile.array().safeParse(r.inputFiles);
    const expectations = EvalExpectations.safeParse(r.expectations);
    const lastResult = r.lastResult == null ? null : EvalCaseResult.safeParse(r.lastResult);
    if (!files.success || !expectations.success || (lastResult && !lastResult.success)) {
      this.log.warn({ caseId: r.id }, 'eval: stored case has invalid jsonb, degrading the invalid part');
    }
    return {
      id: r.id,
      agent_id: r.agentId,
      name: r.name,
      draft: r.draft,
      source_finding_id: r.sourceFindingId,
      inputs: {
        diff: r.inputDiff,
        files: files.success ? files.data : [],
        pr_title: r.prTitle,
        pr_description: r.prDescription,
      },
      expectations: expectations.success ? expectations.data : [],
      last_result: lastResult && lastResult.success ? lastResult.data : null,
      created_at: r.createdAt.toISOString(),
      updated_at: r.updatedAt.toISOString(),
    };
  }

  private parseSnapshot(raw: unknown, ctx: { runId: string; position: number }): EvalCaseSnapshot | null {
    const o = (raw ?? {}) as { name?: unknown; inputs?: unknown; expectations?: unknown };
    const inputs = EvalCaseInputs.safeParse(o.inputs);
    const expectations = EvalExpectations.safeParse(o.expectations);
    if (typeof o.name !== 'string' || !inputs.success || !expectations.success) {
      this.log.warn(ctx, 'eval: stored case snapshot is invalid, ignoring it');
      return null;
    }
    return { name: o.name, inputs: inputs.data, expectations: expectations.data };
  }

  private toRun(r: RunRow): EvalRunSummary {
    const provider = Provider.safeParse(r.provider);
    return {
      id: r.id,
      agent_id: r.agentId,
      status: r.status,
      started_at: r.startedAt.toISOString(),
      finished_at: iso(r.finishedAt),
      duration_ms: r.durationMs,
      config_version: r.configVersion ?? 0,
      dataset_version: r.datasetVersion ?? 0,
      provider: provider.success ? provider.data : 'openrouter',
      model: r.model ?? '',
      case_count: r.caseCount,
      finished_count: r.finishedCount,
      passed_count: r.passedCount,
      failed_count: r.failedCount,
      error_count: r.errorCount,
      metrics: {
        recall: r.recall,
        precision: r.precision,
        citation_accuracy: r.citationAccuracy,
        invalid_citations: r.invalidCitations,
        unexpected_findings: r.unexpectedFindings,
      },
      cost_usd: r.costUsd,
      cost_partial: r.costPartial,
      failure_reason: r.failureReason,
    };
  }

  private toConfig(r: RunRow): EvalRunDetail['config'] {
    const parsed = EvalConfigSnapshot.safeParse(r.configSnapshot);
    if (parsed.success) return parsed.data;
    this.log.warn({ runId: r.id }, 'eval: stored config snapshot is invalid, rebuilding from columns');
    const summary = this.toRun(r);
    return {
      config_version: summary.config_version,
      provider: summary.provider,
      model: summary.model,
      system_prompt: '',
      skills: null,
    };
  }

  private toRunCaseResult(r: ResultRow): EvalRunDetail['results'][number] {
    const snap = this.parseSnapshot(r.caseSnapshot, { runId: r.runId, position: r.position });
    const result = r.result == null ? null : EvalCaseResult.safeParse(r.result);
    if (result && !result.success) {
      this.log.warn({ runId: r.runId, position: r.position }, 'eval: stored case result is invalid, ignoring it');
    }
    return {
      position: r.position,
      case_id: r.caseId,
      case_name: snap?.name ?? '',
      status: r.status,
      result: result && result.success ? result.data : null,
    };
  }

  // ================================================================ agents

  async getAgent(ws: string, agentId: string): Promise<EvalAgent | undefined> {
    const [row] = await this.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, ws), eq(t.agents.id, agentId)));
    if (!row) return undefined;
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      name: row.name,
      provider: row.provider,
      model: row.model,
      systemPrompt: row.systemPrompt,
      version: row.version,
    };
  }

  // ================================================================ cases

  async listCases(ws: string, agentId: string): Promise<EvalCase[]> {
    const rows = await this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.agentId, agentId)))
      .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
    return rows.map((r) => this.toCase(r));
  }

  async listConfirmedCases(ws: string, agentId: string): Promise<EvalCase[]> {
    const rows = await this.db
      .select()
      .from(t.evalCases)
      .where(
        and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.agentId, agentId), eq(t.evalCases.draft, false)),
      )
      .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
    return rows.map((r) => this.toCase(r));
  }

  async getCase(ws: string, agentId: string, caseId: string): Promise<EvalCase | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(
        and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.agentId, agentId), eq(t.evalCases.id, caseId)),
      );
    return row ? this.toCase(row) : undefined;
  }

  async getCaseBySourceFinding(ws: string, findingId: string): Promise<EvalCase | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.sourceFindingId, findingId)));
    return row ? this.toCase(row) : undefined;
  }

  /** +1 on the agent's dataset version (row is created at 1 on first bump). */
  private async bumpDataset(tx: Tx, ws: string, agentId: string): Promise<void> {
    await tx
      .insert(t.evalDatasets)
      .values({ agentId, workspaceId: ws, version: 1 })
      .onConflictDoUpdate({
        target: t.evalDatasets.agentId,
        set: { version: sql`${t.evalDatasets.version} + 1`, updatedAt: new Date() },
      });
  }

  async createCase(ws: string, input: NewEvalCase): Promise<EvalCase> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(t.evalCases)
          .values({
            workspaceId: ws,
            agentId: input.agentId,
            sourceFindingId: input.sourceFindingId,
            name: input.name,
            draft: input.draft,
            inputDiff: input.inputs.diff,
            inputFiles: input.inputs.files,
            prTitle: input.inputs.pr_title,
            prDescription: input.inputs.pr_description,
            expectations: input.expectations,
          })
          .returning();
        if (!input.draft) await this.bumpDataset(tx, ws, input.agentId);
        return this.toCase(row!);
      });
    } catch (err) {
      throw this.mapCaseConflict(err);
    }
  }

  async updateCase(
    ws: string,
    agentId: string,
    caseId: string,
    edit: EvalCaseEdit,
  ): Promise<EvalCase | undefined> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .update(t.evalCases)
          .set({
            name: edit.name,
            inputDiff: edit.inputs.diff,
            inputFiles: edit.inputs.files,
            prTitle: edit.inputs.pr_title,
            prDescription: edit.inputs.pr_description,
            expectations: edit.expectations,
            updatedAt: new Date(),
          })
          .where(
            and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.agentId, agentId), eq(t.evalCases.id, caseId)),
          )
          .returning();
        if (!row) return undefined;
        if (!row.draft) await this.bumpDataset(tx, ws, agentId);
        return this.toCase(row);
      });
    } catch (err) {
      throw this.mapCaseConflict(err);
    }
  }

  async deleteCase(ws: string, agentId: string, caseId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(t.evalCases)
        .where(
          and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.agentId, agentId), eq(t.evalCases.id, caseId)),
        )
        .returning({ id: t.evalCases.id, draft: t.evalCases.draft });
      if (!row) return false;
      if (!row.draft) await this.bumpDataset(tx, ws, agentId);
      return true;
    });
  }

  async confirmCase(ws: string, agentId: string, caseId: string): Promise<EvalCase | undefined> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .update(t.evalCases)
          .set({ draft: false, updatedAt: new Date() })
          .where(
            and(
              eq(t.evalCases.workspaceId, ws),
              eq(t.evalCases.agentId, agentId),
              eq(t.evalCases.id, caseId),
              eq(t.evalCases.draft, true),
            ),
          )
          .returning();
        if (row) {
          await this.bumpDataset(tx, ws, agentId);
          return this.toCase(row);
        }
        // Already confirmed (no bump) or gone.
        const [existing] = await tx
          .select()
          .from(t.evalCases)
          .where(
            and(eq(t.evalCases.workspaceId, ws), eq(t.evalCases.agentId, agentId), eq(t.evalCases.id, caseId)),
          );
        return existing ? this.toCase(existing) : undefined;
      });
    } catch (err) {
      throw this.mapCaseConflict(err);
    }
  }

  private mapCaseConflict(err: unknown): unknown {
    const u = uniqueViolation(err);
    if (!u) return err;
    if (u.constraint.includes('source_finding')) {
      return conflict('eval_case_exists_for_finding', 'This finding already has an eval case');
    }
    return conflict('eval_case_name_taken', 'A case with this name already exists for this agent');
  }

  async datasetVersion(ws: string, agentId: string): Promise<number> {
    const [row] = await this.db
      .select({ version: t.evalDatasets.version })
      .from(t.evalDatasets)
      .where(and(eq(t.evalDatasets.workspaceId, ws), eq(t.evalDatasets.agentId, agentId)));
    return row?.version ?? 0;
  }

  async setCaseLastResult(caseId: string, result: EvalCaseResult): Promise<void> {
    await this.db.update(t.evalCases).set({ lastResult: result }).where(eq(t.evalCases.id, caseId));
  }

  async findingDraftSource(ws: string, findingId: string): Promise<FindingDraftSource | undefined> {
    const [row] = await this.db
      .select({
        finding: t.findings,
        agentId: t.reviews.agentId,
        prId: t.pullRequests.id,
        prTitle: t.pullRequests.title,
        prBody: t.pullRequests.body,
      })
      .from(t.findings)
      .innerJoin(t.reviews, eq(t.findings.reviewId, t.reviews.id))
      .innerJoin(t.pullRequests, eq(t.reviews.prId, t.pullRequests.id))
      .where(
        and(
          eq(t.findings.id, findingId),
          eq(t.reviews.workspaceId, ws),
          eq(t.pullRequests.workspaceId, ws),
        ),
      );
    if (!row) return undefined;
    const [file] = await this.db
      .select({ patch: t.prFiles.patch })
      .from(t.prFiles)
      .where(and(eq(t.prFiles.prId, row.prId), eq(t.prFiles.path, row.finding.file)))
      .limit(1);
    const f = row.finding;
    return {
      finding: {
        id: f.id,
        file: f.file,
        startLine: f.startLine,
        endLine: f.endLine,
        severity: f.severity,
        category: f.category,
        title: f.title,
        acceptedAt: f.acceptedAt,
        dismissedAt: f.dismissedAt,
      },
      agentId: row.agentId,
      pr: { title: row.prTitle, body: row.prBody },
      patch: file?.patch ?? null,
    };
  }

  // ================================================================ runs

  async createRun(ws: string, input: CreateRunInput): Promise<EvalRunSummary> {
    try {
      return await this.db.transaction(async (tx) => {
        const [run] = await tx
          .insert(t.evalRuns)
          .values({
            workspaceId: ws,
            agentId: input.agentId,
            status: 'running',
            configSnapshot: input.config,
            configVersion: input.config.config_version,
            datasetVersion: input.datasetVersion,
            provider: input.config.provider,
            model: input.config.model,
            caseCount: input.cases.length,
            startedAt: input.startedAt,
          })
          .returning();
        if (input.cases.length > 0) {
          await tx.insert(t.evalRunResults).values(
            input.cases.map((c, position) => ({
              runId: run!.id,
              caseId: c.caseId,
              position,
              caseSnapshot: c.snapshot,
              status: 'pending' as const,
            })),
          );
        }
        return this.toRun(run!);
      });
    } catch (err) {
      if (uniqueViolation(err)) {
        throw conflict('eval_run_in_progress', 'An eval run of this agent is already in progress');
      }
      throw err;
    }
  }

  async runCases(runId: string): Promise<RunCaseRow[]> {
    const rows = await this.db
      .select()
      .from(t.evalRunResults)
      .where(eq(t.evalRunResults.runId, runId))
      .orderBy(asc(t.evalRunResults.position));
    return rows.map((r) => ({
      position: r.position,
      caseId: r.caseId,
      status: r.status,
      snapshot: this.parseSnapshot(r.caseSnapshot, { runId, position: r.position }),
    }));
  }

  async finishRunCase(runId: string, position: number, result: EvalCaseResult): Promise<void> {
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(t.evalRunResults)
        .set({ status: result.status, result, finishedAt: new Date() })
        .where(
          and(
            eq(t.evalRunResults.runId, runId),
            eq(t.evalRunResults.position, position),
            eq(t.evalRunResults.status, 'pending'),
          ),
        )
        .returning({ id: t.evalRunResults.id });
      if (updated.length === 0) return; // already finished: counters must not double count
      await tx
        .update(t.evalRuns)
        .set({
          finishedCount: sql`${t.evalRuns.finishedCount} + 1`,
          passedCount: sql`${t.evalRuns.passedCount} + ${result.status === 'pass' ? 1 : 0}`,
          failedCount: sql`${t.evalRuns.failedCount} + ${result.status === 'fail' ? 1 : 0}`,
          errorCount: sql`${t.evalRuns.errorCount} + ${result.status === 'error' ? 1 : 0}`,
        })
        .where(eq(t.evalRuns.id, runId));
    });
  }

  private async durationSince(runId: string, finishedAt: Date): Promise<number | null> {
    const [row] = await this.db
      .select({ startedAt: t.evalRuns.startedAt })
      .from(t.evalRuns)
      .where(eq(t.evalRuns.id, runId));
    return row ? Math.max(0, finishedAt.getTime() - row.startedAt.getTime()) : null;
  }

  async completeRun(runId: string, aggregate: EvalRunAggregate, finishedAt: Date): Promise<void> {
    const durationMs = await this.durationSince(runId, finishedAt);
    await this.db
      .update(t.evalRuns)
      .set({
        status: 'completed',
        recall: aggregate.metrics.recall,
        precision: aggregate.metrics.precision,
        citationAccuracy: aggregate.metrics.citation_accuracy,
        invalidCitations: aggregate.metrics.invalid_citations,
        unexpectedFindings: aggregate.metrics.unexpected_findings,
        costUsd: aggregate.costUsd,
        costPartial: aggregate.costPartial,
        finishedAt,
        durationMs,
      })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'running')));
  }

  async failRun(runId: string, reason: string, finishedAt: Date): Promise<void> {
    const durationMs = await this.durationSince(runId, finishedAt);
    await this.db
      .update(t.evalRuns)
      .set({ status: 'failed', failureReason: reason, finishedAt, durationMs })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'running')));
  }

  async failRunningRuns(now: Date): Promise<number> {
    const rows = await this.db
      .update(t.evalRuns)
      .set({ status: 'failed', failureReason: 'server_restart', finishedAt: now })
      .where(eq(t.evalRuns.status, 'running'))
      .returning({ id: t.evalRuns.id });
    return rows.length;
  }

  async getRun(ws: string, runId: string): Promise<EvalRunDetail | undefined> {
    const [run] = await this.db
      .select()
      .from(t.evalRuns)
      .where(and(eq(t.evalRuns.workspaceId, ws), eq(t.evalRuns.id, runId)));
    if (!run) return undefined;
    const results = await this.db
      .select()
      .from(t.evalRunResults)
      .where(eq(t.evalRunResults.runId, runId))
      .orderBy(asc(t.evalRunResults.position));
    return {
      ...this.toRun(run),
      config: this.toConfig(run),
      results: results.map((r) => this.toRunCaseResult(r)),
    };
  }

  async listRuns(ws: string, agentId: string, since: Date): Promise<EvalRunSummary[]> {
    const rows = await this.db
      .select()
      .from(t.evalRuns)
      .where(
        and(eq(t.evalRuns.workspaceId, ws), eq(t.evalRuns.agentId, agentId), gte(t.evalRuns.startedAt, since)),
      )
      .orderBy(desc(t.evalRuns.startedAt));
    return rows.map((r) => this.toRun(r));
  }

  async latestCompletedRuns(ws: string, agentId: string, n: number): Promise<EvalRunSummary[]> {
    const rows = await this.db
      .select()
      .from(t.evalRuns)
      .where(
        and(
          eq(t.evalRuns.workspaceId, ws),
          eq(t.evalRuns.agentId, agentId),
          eq(t.evalRuns.status, 'completed'),
        ),
      )
      .orderBy(desc(t.evalRuns.startedAt))
      .limit(n);
    return rows.map((r) => this.toRun(r));
  }

  async activeRun(ws: string, agentId: string): Promise<EvalRunSummary | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalRuns)
      .where(
        and(eq(t.evalRuns.workspaceId, ws), eq(t.evalRuns.agentId, agentId), eq(t.evalRuns.status, 'running')),
      );
    return row ? this.toRun(row) : undefined;
  }

  // ================================================================ dashboard

  async dashboardAgents(ws: string): Promise<DashboardAgentRow[]> {
    const counts = await this.db
      .select({ agentId: t.evalCases.agentId, n: sql<number>`count(*)::int` })
      .from(t.evalCases)
      .where(eq(t.evalCases.workspaceId, ws))
      .groupBy(t.evalCases.agentId);
    if (counts.length === 0) return [];
    const agents = await this.db
      .select()
      .from(t.agents)
      .where(
        and(
          eq(t.agents.workspaceId, ws),
          inArray(
            t.agents.id,
            counts.map((c) => c.agentId),
          ),
        ),
      )
      .orderBy(asc(t.agents.name));
    const n = new Map(counts.map((c) => [c.agentId, c.n]));
    return Promise.all(
      agents.map(async (a) => ({
        id: a.id,
        name: a.name,
        provider: a.provider,
        model: a.model,
        casesTotal: n.get(a.id) ?? 0,
        latest: (await this.latestCompletedRuns(ws, a.id, 1))[0] ?? null,
      })),
    );
  }

  async recentRuns(ws: string, limit: number): Promise<EvalDashboardRun[]> {
    const rows = await this.db
      .select({ run: t.evalRuns, agentName: t.agents.name })
      .from(t.evalRuns)
      .innerJoin(t.agents, eq(t.evalRuns.agentId, t.agents.id))
      .where(and(eq(t.evalRuns.workspaceId, ws), eq(t.agents.workspaceId, ws)))
      .orderBy(desc(t.evalRuns.startedAt))
      .limit(limit);
    return rows.map((r) => ({ ...this.toRun(r.run), agent_name: r.agentName }));
  }

  async trend(ws: string, agentIds: string[], n: number): Promise<Map<string, EvalTrendPoint[]>> {
    const out = new Map<string, EvalTrendPoint[]>();
    await Promise.all(
      agentIds.map(async (id) => {
        const runs = await this.latestCompletedRuns(ws, id, n);
        out.set(
          id,
          runs
            .slice()
            .reverse()
            .map((r) => ({
              run_id: r.id,
              started_at: r.started_at,
              recall: r.metrics.recall,
              precision: r.metrics.precision,
              citation_accuracy: r.metrics.citation_accuracy,
            })),
        );
      }),
    );
    return out;
  }

  // ================================================================ skills (D15)

  async skillVersions(ws: string, ids: string[]): Promise<SkillVersionRow[]> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: t.skills.id, name: t.skills.name, version: t.skills.version })
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, ws), inArray(t.skills.id, ids)));
  }
}
