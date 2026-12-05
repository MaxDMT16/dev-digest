import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { FindingAnchor, SmartDiffInputFile } from './helpers.js';

/** Read-only data access for smart-diff (workspace-scoped through the PR). */
export class SmartDiffRepository {
  constructor(private db: Db) {}

  async pullInWorkspace(workspaceId: string, prId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    return row !== undefined;
  }

  async listFiles(prId: string): Promise<SmartDiffInputFile[]> {
    return this.db
      .select({
        path: t.prFiles.path,
        additions: t.prFiles.additions,
        deletions: t.prFiles.deletions,
      })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));
  }

  /**
   * Open (not dismissed) findings of each agent's LATEST `review` row for the PR.
   * Mirrors `pulls/findings-summary.ts`: `agent_id = null` is one anonymous agent.
   */
  async openFindingAnchors(prId: string): Promise<FindingAnchor[]> {
    const reviews = await this.db
      .select({ id: t.reviews.id, agentId: t.reviews.agentId })
      .from(t.reviews)
      .where(and(eq(t.reviews.prId, prId), eq(t.reviews.kind, 'review')))
      .orderBy(desc(t.reviews.createdAt));

    const seen = new Set<string>();
    const latestIds: string[] = [];
    for (const rv of reviews) {
      const key = rv.agentId ?? '';
      if (seen.has(key)) continue;
      seen.add(key);
      latestIds.push(rv.id);
    }
    if (latestIds.length === 0) return [];

    return this.db
      .select({ file: t.findings.file, startLine: t.findings.startLine })
      .from(t.findings)
      .where(and(inArray(t.findings.reviewId, latestIds), isNull(t.findings.dismissedAt)));
  }
}
