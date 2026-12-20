import { describe, it, expect, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';

/**
 * Rate-limit isolation of POST /ci/sync (SPEC-04, AC-115 / AC-70).
 *
 * `buildApp` skips the global limiter when nodeEnv is 'test', so the config is
 * switched to 'production' here to register the real limiter. No DB is needed:
 * the limiter runs in an onRequest hook before any handler, and the probe
 * requests either 4xx on validation or fail the handler (status != 429 is all
 * that is asserted). Postgres connects lazily.
 *
 * @fastify/rate-limit: a route with an object `config.rateLimit` gets its OWN
 * hook and its OWN store (store.child) INSTEAD OF the global hook, so its
 * traffic is not counted against the global per-IP budget.
 */
const base = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
const config = { ...base, nodeEnv: 'production' as const, logLevel: 'silent' as const };

const GLOBAL_MAX = 120;
const SYNC_MAX = 30;

// The handler's first step is getContext() -> auth. Failing it immediately keeps
// each /ci/sync call to a few ms; with a real (unreachable) DB in CI every call
// hangs ~2.5 s, 30 calls outlast the 60 s window and the limiter resets.
const failFastAuth = {
  currentUser: async () => {
    throw new Error('auth stubbed: fail fast');
  },
  currentWorkspace: async () => {
    throw new Error('auth stubbed: fail fast');
  },
};
const build = () => buildApp({ config, overrides: { auth: failFastAuth } });

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const sync = (a: FastifyInstance) =>
  a.inject({ method: 'POST', url: '/ci/sync', payload: {} });
// A globally limited route that fails validation (400) without touching the DB.
const probe = (a: FastifyInstance) =>
  a.inject({ method: 'GET', url: '/ci/runs?limit=not-a-number' });

describe('POST /ci/sync rate limit isolation', () => {
  it('exhausting the /ci/sync budget does not consume the global per-IP budget', async () => {
    app = await build();

    // Expected: /ci/sync keeps its own limit of 30/min -> 429 on the 31st call.
    const statuses: number[] = [];
    for (let i = 0; i < SYNC_MAX + 5; i++) statuses.push((await sync(app)).statusCode);
    expect(statuses.slice(0, SYNC_MAX).every((s) => s !== 429)).toBe(true);
    expect(statuses.slice(SYNC_MAX).every((s) => s === 429)).toBe(true);

    // Expected: the full global budget is still available to other routes
    // (35 sync calls above would have left only 85 if they were counted).
    const others: number[] = [];
    for (let i = 0; i < GLOBAL_MAX; i++) others.push((await probe(app)).statusCode);
    expect(others.filter((s) => s === 429)).toEqual([]);

    // Expected: the global limit itself is unchanged (121st request -> 429).
    expect((await probe(app)).statusCode).toBe(429);
  });

  it('allows the 60 s auto-poll plus manual refreshes inside one minute', async () => {
    app = await build();
    // Expected: one auto-poll tick plus 20 manual Refresh clicks stay under 30/min.
    for (let i = 0; i < 21; i++) expect((await sync(app)).statusCode).not.toBe(429);
  });

  it('a full /ci/sync lockout does not 429 an unrelated route', async () => {
    app = await build();
    for (let i = 0; i < SYNC_MAX + 1; i++) await sync(app);
    // Expected: /ci/sync is locked out, other routes still answer.
    expect((await sync(app)).statusCode).toBe(429);
    expect((await probe(app)).statusCode).not.toBe(429);
  });
});
