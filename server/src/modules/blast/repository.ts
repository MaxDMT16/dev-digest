import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BlastPullContext, BlastFileRow } from './service.js';

/** Read-only data access for blast (workspace-scoped through the PR). */
export class BlastRepository {
  constructor(private db: Db) {}

  async pullContext(workspaceId: string, prId: string): Promise<BlastPullContext | null> {
    const [row] = await this.db
      .select({ repoId: t.pullRequests.repoId, headSha: t.pullRequests.headSha })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    return row ?? null;
  }

  async listFiles(prId: string): Promise<BlastFileRow[]> {
    return this.db
      .select({ path: t.prFiles.path, patch: t.prFiles.patch })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));
  }
}
