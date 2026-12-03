import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { IntentConfidence, IntentSource, PrIntentRecord } from '@devdigest/shared';

/** Row shapes stay private to this file: callers only see the shared contracts. */
type PrIntentRow = typeof t.prIntent.$inferSelect;

/** Pure mapper: a `pr_intent` row to the shared contract. `cost_usd` null stays null. */
export function toPrIntentRecord(row: PrIntentRow): PrIntentRecord {
  return {
    pr_id: row.prId,
    intent: row.intent,
    in_scope: row.inScope,
    out_of_scope: row.outOfScope,
    risk_areas: row.riskAreas,
    confidence: row.confidence as IntentConfidence,
    sources: row.sources as IntentSource[],
    model: row.model,
    tokens_in: row.tokensIn,
    tokens_out: row.tokensOut,
    cost_usd: row.costUsd,
    head_sha: row.headSha,
    derived_at: row.derivedAt.toISOString(),
  };
}

/** What gets persisted for a PR; `pr_id` and `derived_at` are set by the repository. */
export type PrIntentUpsert = Omit<PrIntentRecord, 'pr_id' | 'derived_at'>;

/** Everything the derivation needs about a PR, workspace-scoped. */
export interface IntentPullContext {
  pull: IntentPull;
  repo: { owner: string; name: string; fullName: string };
  files: Array<{ path: string; patch: string | null }>;
  commits: Array<{ message: string }>;
}

/** The PR fields derivation reads: a module domain type, not the `pull_requests` row. */
export interface IntentPull {
  number: number;
  title: string;
  body: string | null;
  branch: string;
  base: string;
  headSha: string;
}

/**
 * Intent data-access. Single owner of `pr_intent`; also reads the PR, repo,
 * files and commits the derivation needs (workspace-scoped through the PR).
 */
export class IntentRepository {
  constructor(private db: Db) {}

  async get(prId: string): Promise<PrIntentRecord | null> {
    const [row] = await this.db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
    return row ? toPrIntentRecord(row) : null;
  }

  async upsert(prId: string, record: PrIntentUpsert): Promise<PrIntentRecord> {
    const values = {
      intent: record.intent,
      inScope: record.in_scope,
      outOfScope: record.out_of_scope,
      riskAreas: record.risk_areas,
      confidence: record.confidence,
      sources: record.sources,
      model: record.model,
      tokensIn: record.tokens_in,
      tokensOut: record.tokens_out,
      costUsd: record.cost_usd,
      headSha: record.head_sha,
      derivedAt: new Date(),
    };
    const [row] = await this.db
      .insert(t.prIntent)
      .values({ prId, ...values })
      .onConflictDoUpdate({ target: t.prIntent.prId, set: values })
      .returning();
    return toPrIntentRecord(row!);
  }

  /** Cheap workspace check: does the PR exist in this workspace? */
  async pullInWorkspace(workspaceId: string, prId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    return row !== undefined;
  }

  async getPullContext(workspaceId: string, prId: string): Promise<IntentPullContext | null> {
    const [found] = await this.db
      .select({ pull: t.pullRequests, repo: t.repos })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    if (!found) return null;

    const files = await this.db
      .select({
        path: t.prFiles.path,
        patch: t.prFiles.patch,
      })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));
    const commits = await this.db
      .select({ message: t.prCommits.message })
      .from(t.prCommits)
      .where(eq(t.prCommits.prId, prId))
      .orderBy(asc(t.prCommits.committedAt));

    return {
      pull: {
        number: found.pull.number,
        title: found.pull.title,
        body: found.pull.body,
        branch: found.pull.branch,
        base: found.pull.base,
        headSha: found.pull.headSha,
      },
      repo: { owner: found.repo.owner, name: found.repo.name, fullName: found.repo.fullName },
      files,
      commits,
    };
  }
}
