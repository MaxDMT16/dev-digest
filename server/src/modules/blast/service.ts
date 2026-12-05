import type { BlastRadius } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import type { RepoIntel } from '../repo-intel/types.js';
import { MAX_CALLERS_PER_SYMBOL } from './constants.js';
import { buildBlastRadius } from './helpers.js';
import { oldSideRanges, type LineRange } from './hunks.js';

export interface BlastPullContext {
  repoId: string;
  headSha: string;
}

export interface BlastFileRow {
  path: string;
  patch: string | null;
}

/** Narrow data port; `BlastRepository` satisfies it. */
export interface BlastStore {
  pullContext(workspaceId: string, prId: string): Promise<BlastPullContext | null>;
  listFiles(prId: string): Promise<BlastFileRow[]>;
}

export interface BlastLogger {
  info(obj: Record<string, unknown>, msg: string): void;
}

const NOOP_LOGGER: BlastLogger = { info() {} };

/**
 * Blast radius of a stored PR, read from the persistent index only
 * (no LLM, no GitHub, no git, no re-indexing).
 */
export class BlastService {
  private store: BlastStore;
  private repoIntel: Pick<RepoIntel, 'getBlastRadius'>;

  constructor(deps: {
    store: BlastStore;
    repoIntel: Pick<RepoIntel, 'getBlastRadius'>;
  }) {
    this.store = deps.store;
    this.repoIntel = deps.repoIntel;
  }

  async get(
    workspaceId: string,
    prId: string,
    log: BlastLogger = NOOP_LOGGER,
  ): Promise<BlastRadius> {
    const ctx = await this.store.pullContext(workspaceId, prId);
    if (!ctx) throw new NotFoundError('Pull request not found');

    const rows = await this.store.listFiles(prId);
    const files = rows.map((r) => r.path);
    // A file without a usable patch gets no entry: the facade then falls back to
    // "all symbols of the file". A new file (`-0,0`) yields an empty range list.
    const changedRanges: Record<string, LineRange[]> = {};
    for (const r of rows) {
      if (r.patch && r.patch.trim() !== '') changedRanges[r.path] = oldSideRanges(r.patch);
    }

    const result = await this.repoIntel.getBlastRadius(ctx.repoId, files, {
      indexOnly: true,
      changedRanges,
    });

    log.info(
      {
        prId,
        indexedSha: result.indexedSha ?? null,
        degraded: result.degraded ?? false,
        reason: result.reason ?? null,
      },
      `blast: read index sha=${result.indexedSha || '-'} status=${
        result.degraded ? (result.reason ?? 'degraded') : 'ok'
      } symbols=${result.changedSymbols.length} callers=${result.callers.length}`,
    );

    return buildBlastRadius(result, {
      refSha: result.indexedSha || ctx.headSha || null,
      maxCallersPerSymbol: MAX_CALLERS_PER_SYMBOL,
    });
  }
}
