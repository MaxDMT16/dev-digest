import { describe, it, expect } from 'vitest';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import { ConfigError, RateLimitError } from '../src/platform/errors.js';
import { PrHistoryService, type PrHistoryStore } from '../src/modules/pr-history/service.js';
import { MAX_COMMITS_PER_FILE, MAX_FILES, MAX_ITEMS, TTL_MS } from '../src/modules/pr-history/constants.js';

function makeStore(paths: string[], headSha = 'sha1'): PrHistoryStore & { calls: number } {
  const store = {
    calls: 0,
    pullContext: async () => ({ number: 10, headSha, owner: 'acme', name: 'app' }),
    listFiles: async () => {
      store.calls++;
      return paths.map((path) => ({ path, additions: 1, deletions: 0 }));
    },
  };
  return store;
}

const pr = (number: number, mergedAt: string, title = `PR ${number}`) => ({
  number,
  title,
  author: 'dev',
  mergedAt,
});

function setup(
  paths: string[],
  gh: MockGitHubClient,
  opts: { getGitHub?: () => Promise<MockGitHubClient>; clock?: { t: number } } = {},
) {
  const clock = opts.clock ?? { t: 1_000 };
  const store = makeStore(paths);
  const svc = new PrHistoryService({
    store,
    getGitHub: opts.getGitHub ?? (async () => gh),
    now: () => clock.t,
  });
  return { svc, store, clock };
}

describe('PrHistoryService', () => {
  it('no token: degraded no_token, 200-shaped, and NOT cached', async () => {
    let calls = 0;
    const { svc } = setup(['a.ts'], new MockGitHubClient(), {
      getGitHub: async () => {
        calls++;
        throw new ConfigError('GITHUB_TOKEN is not configured');
      },
    });
    expect(await svc.get('ws', 'pr')).toEqual({ history: [], degraded: true, reason: 'no_token' });
    await svc.get('ws', 'pr');
    expect(calls).toBe(2);
  });

  it('aggregates by number, fills files_overlap, excludes the current PR, sorts merged_at DESC', async () => {
    const gh = new MockGitHubClient({
      pathPulls: {
        'a.ts': [pr(5, '2026-01-01T00:00:00Z'), pr(10, '2026-03-01T00:00:00Z'), pr(7, '2026-02-01T00:00:00Z')],
        'b.ts': [pr(5, '2026-01-01T00:00:00Z'), pr(8, '2026-04-01T00:00:00Z')],
      },
    });
    const { svc } = setup(['a.ts', 'b.ts'], gh);
    const res = await svc.get('ws', 'pr');
    expect(res.degraded).toBeUndefined();
    expect(res.history.map((h) => h.pr_number)).toEqual([8, 7, 5]);
    expect(res.history.find((h) => h.pr_number === 5)!.files_overlap.sort()).toEqual(['a.ts', 'b.ts']);
    expect(res.history.find((h) => h.pr_number === 7)!.files_overlap).toEqual(['a.ts']);
    expect(res.history.some((h) => h.pr_number === 10)).toBe(false);
  });

  it('limits: at most MAX_FILES files, K commits per file, MAX_ITEMS items', async () => {
    const paths = Array.from({ length: MAX_FILES + 5 }, (_, i) => `f${i}.ts`);
    const many = Array.from({ length: MAX_ITEMS + 10 }, (_, i) =>
      pr(100 + i, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()),
    );
    const gh = new MockGitHubClient({ pathPulls: many });
    const { svc } = setup(paths, gh);
    const res = await svc.get('ws', 'pr');
    expect(gh.pathPullsCalls).toHaveLength(MAX_FILES);
    expect(gh.pathPullsCalls.every((c) => c.maxCommits === MAX_COMMITS_PER_FILE)).toBe(true);
    expect(res.history).toHaveLength(MAX_ITEMS);
  });

  it('caches successful results by (prId, head_sha) and expires after the TTL', async () => {
    const gh = new MockGitHubClient({ pathPulls: [pr(1, '2026-01-01T00:00:00Z')] });
    const { svc, clock } = setup(['a.ts'], gh);
    await svc.get('ws', 'pr');
    clock.t += TTL_MS - 1;
    await svc.get('ws', 'pr');
    expect(gh.pathPullsCalls).toHaveLength(1);
    clock.t += 2;
    await svc.get('ws', 'pr');
    expect(gh.pathPullsCalls).toHaveLength(2);
  });

  it('GitHub error -> github_error, not cached', async () => {
    const gh = new MockGitHubClient({ pathPullsError: Object.assign(new Error('boom'), { status: 500 }) });
    const { svc } = setup(['a.ts'], gh);
    expect(await svc.get('ws', 'pr')).toEqual({ history: [], degraded: true, reason: 'github_error' });
    await svc.get('ws', 'pr');
    expect(gh.pathPullsCalls).toHaveLength(2);
  });

  it('domain RateLimitError -> rate_limited', async () => {
    const { svc } = setup(['a.ts'], new MockGitHubClient({ pathPullsError: new RateLimitError() }));
    expect((await svc.get('ws', 'pr')).reason).toBe('rate_limited');
  });

  it('no files -> degraded no_files without calling GitHub', async () => {
    const gh = new MockGitHubClient();
    const { svc } = setup([], gh);
    expect(await svc.get('ws', 'pr')).toEqual({ history: [], degraded: true, reason: 'no_files' });
    expect(gh.pathPullsCalls).toHaveLength(0);
  });

  it('does not log the error message or headers', async () => {
    const logs: unknown[] = [];
    const gh = new MockGitHubClient({
      pathPullsError: Object.assign(new Error('Bearer ghp_SECRET'), { status: 401 }),
    });
    const svc = new PrHistoryService({
      store: makeStore(['a.ts']),
      getGitHub: async () => gh,
    });
    await svc.get('ws', 'pr', { info: (o, m) => logs.push(o, m) });
    expect(JSON.stringify(logs)).not.toContain('ghp_SECRET');
  });
});
