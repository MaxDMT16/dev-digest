import type { GitHubClient, PrHistory } from '@devdigest/shared';
import { AppError, ConfigError, NotFoundError } from '../../platform/errors.js';
import { MAX_CACHE_ENTRIES, MAX_COMMITS_PER_FILE, MAX_ITEMS, TTL_MS } from './constants.js';
import { aggregateHistory, classifyGithubError, selectFiles, type FileChurn } from './helpers.js';

export interface PrHistoryPullContext {
  number: number;
  headSha: string;
  owner: string;
  name: string;
}

/** Narrow data port; `PrHistoryRepository` satisfies it. */
export interface PrHistoryStore {
  pullContext(workspaceId: string, prId: string): Promise<PrHistoryPullContext | null>;
  listFiles(prId: string): Promise<FileChurn[]>;
}

export interface PrHistoryLogger {
  info(obj: Record<string, unknown>, msg: string): void;
}

const NOOP_LOGGER: PrHistoryLogger = { info() {} };

const degraded = (reason: NonNullable<PrHistory['reason']>): PrHistory => ({
  history: [],
  degraded: true,
  reason,
});

/**
 * Prior PRs that touched the files of this PR (GitHub REST, per file).
 * Never throws for GitHub/config problems: those become a degraded 200.
 * Only successful results are cached, by (prId, headSha), with an injected clock.
 */
export class PrHistoryService {
  private cache = new Map<string, { at: number; value: PrHistory }>();
  private store: PrHistoryStore;
  private getGitHub: () => Promise<Pick<GitHubClient, 'listMergedPullsForPath'>>;
  private now: () => number;
  private log: PrHistoryLogger;

  constructor(deps: {
    store: PrHistoryStore;
    getGitHub: () => Promise<Pick<GitHubClient, 'listMergedPullsForPath'>>;
    now?: () => number;
    log?: PrHistoryLogger;
  }) {
    this.store = deps.store;
    this.getGitHub = deps.getGitHub;
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? NOOP_LOGGER;
  }

  async get(workspaceId: string, prId: string, log: PrHistoryLogger = this.log): Promise<PrHistory> {
    const ctx = await this.store.pullContext(workspaceId, prId);
    if (!ctx) throw new NotFoundError('Pull request not found');

    const key = `${prId}:${ctx.headSha}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < TTL_MS) return hit.value;
    if (hit) this.cache.delete(key);

    const files = selectFiles(await this.store.listFiles(prId));
    if (files.length === 0) return degraded('no_files');

    let result: PrHistory;
    try {
      const github = await this.getGitHub();
      const repo = { owner: ctx.owner, name: ctx.name };
      const perFile = await Promise.all(
        files.map(async (path) => ({
          path,
          pulls: await github.listMergedPullsForPath(repo, path, { maxCommits: MAX_COMMITS_PER_FILE }),
        })),
      );
      result = { history: aggregateHistory(perFile, ctx.number, MAX_ITEMS) };
    } catch (err) {
      if (err instanceof ConfigError) return degraded('no_token');
      const reason = classifyGithubError(err);
      // Only the domain error code is logged: never the error body/headers (may echo credentials).
      log.info({ prId, reason, errorCode: err instanceof AppError ? err.code : null }, 'pr-history: degraded');
      return degraded(reason);
    }

    this.remember(key, result);
    return result;
  }

  private remember(key: string, value: PrHistory): void {
    this.cache.set(key, { at: this.now(), value });
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
