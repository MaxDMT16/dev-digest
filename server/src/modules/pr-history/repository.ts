import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { PrHistoryPullContext } from './service.js';
import type { FileChurn } from './helpers.js';

/** Read-only data access for PR history (workspace-scoped through the PR). */
export class PrHistoryRepository {
  constructor(private db: Db) {}

  async pullContext(workspaceId: string, prId: string): Promise<PrHistoryPullContext | null> {
    const [row] = await this.db
      .select({
        number: t.pullRequests.number,
        headSha: t.pullRequests.headSha,
        owner: t.repos.owner,
        name: t.repos.name,
      })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    return row ?? null;
  }

  async listFiles(prId: string): Promise<FileChurn[]> {
    return this.db
      .select({ path: t.prFiles.path, additions: t.prFiles.additions, deletions: t.prFiles.deletions })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId));
  }
}
