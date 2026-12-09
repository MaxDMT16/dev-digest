import { and, asc, eq } from 'drizzle-orm';
import { PrBriefRecord } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BriefPull, BriefStore, StoredBrief } from './types.js';

/** Data access for the PR Brief (`pr_brief`), workspace-scoped through the pull request. */
export class BriefRepository implements BriefStore {
  constructor(private db: Db) {}

  async pullHead(workspaceId: string, prId: string): Promise<{ headSha: string | null } | null> {
    const [row] = await this.db
      .select({ headSha: t.pullRequests.headSha })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    return row ? { headSha: row.headSha } : null;
  }

  async pullForBrief(workspaceId: string, prId: string): Promise<BriefPull | null> {
    const [row] = await this.db
      .select({
        repoId: t.pullRequests.repoId,
        number: t.pullRequests.number,
        title: t.pullRequests.title,
        body: t.pullRequests.body,
        headSha: t.pullRequests.headSha,
        repoFullName: t.repos.fullName,
      })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    if (!row) return null;
    const files = await this.db
      .select({
        path: t.prFiles.path,
        additions: t.prFiles.additions,
        deletions: t.prFiles.deletions,
        patch: t.prFiles.patch,
      })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));
    return { ...row, files };
  }

  async get(prId: string): Promise<StoredBrief> {
    const [row] = await this.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));
    if (!row) return { record: null, invalid: false };
    const parsed = PrBriefRecord.safeParse(row.json);
    return parsed.success ? { record: parsed.data, invalid: false } : { record: null, invalid: true };
  }

  /** The only write: replaces the stored brief of the PR. */
  async upsert(prId: string, record: PrBriefRecord): Promise<void> {
    await this.db
      .insert(t.prBrief)
      .values({ prId, json: record })
      .onConflictDoUpdate({ target: t.prBrief.prId, set: { json: record } });
  }
}
