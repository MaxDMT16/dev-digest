import { describe, expect, it } from 'vitest';
import { ToolError, errors } from '../../src/domain/errors.js';
import type { BlastDownstream } from '../../src/domain/types.js';
import { getBlastRadius, getBlastRadiusOutput } from '../../src/tools/get-blast-radius.js';
import { makeBlast, makePull, makeRepo } from '../helpers/builders.js';
import { makeCtx } from '../helpers/context.js';
import { FakeDevDigestApi } from '../helpers/fake-api.js';

const repo = makeRepo({ id: 'r1', fullName: 'acme/payments-api' });
const pull = makePull({ id: 'p1', number: 482 });
const args = { repo: 'acme/payments-api', pr: 482 };

const setup = (blast = makeBlast()) =>
  new FakeDevDigestApi({ repos: [repo], pulls: { r1: [pull] }, blast: { p1: blast } });

async function ok(api: FakeDevDigestApi) {
  const out = await getBlastRadius.run(args, makeCtx(api).ctx);
  if (!out.ok) throw new Error(`unexpected failure: ${out.error.message}`);
  return out.data as BlastOut;
}
type BlastOut = ReturnType<typeof getBlastRadiusOutput.parse>;

describe('get_blast_radius', () => {
  it('returns the projected map and validates against the output schema', async () => {
    const api = setup();
    const data = await ok(api);
    expect(() => getBlastRadiusOutput.parse(data)).not.toThrow();
    expect(data).toMatchObject({
      repo: 'acme/payments-api',
      pr: 482,
      ref_sha: 'abc1234',
      degraded: false,
      reason: null,
      truncated: false,
      changed_symbols: [{ name: 'listUsers', file: 'src/users.ts', kind: 'function' }],
      downstream: [
        {
          symbol: 'listUsers',
          callers_total: 2,
          callers: [{ name: 'handler', file: 'src/server.ts', line: 14 }, { name: 'job' }],
          endpoints_affected: ['GET /api/users'],
          crons_affected: ['0 3 * * *'],
        },
      ],
    });
    expect(data.next).toContain('get_findings');
    expect(api.calls.map((c) => c.method)).toEqual(['listRepos', 'listPulls', 'getBlastRadius']);
  });

  it('passes degraded + reason through and advises a resync in the UI', async () => {
    const data = await ok(setup(makeBlast({ degraded: true, reason: 'index_partial' })));
    expect(data.degraded).toBe(true);
    expect(data.reason).toBe('index_partial');
    expect(data.next).toContain('index_partial');
    expect(data.next).toContain('Resync the repo in the DevDigest UI');
  });

  it('repo_not_found for an unknown repo', async () => {
    const api = setup();
    await expect(getBlastRadius.run({ repo: 'nope/missing', pr: 1 }, makeCtx(api).ctx)).rejects.toMatchObject({
      code: 'repo_not_found',
    });
    expect(api.count('getBlastRadius')).toBe(0);
  });

  it('pr_not_found when the PR number does not resolve', async () => {
    const api = setup();
    await expect(getBlastRadius.run({ ...args, pr: 999 }, makeCtx(api).ctx)).rejects.toMatchObject({
      code: 'pr_not_found',
    });
    expect(api.count('getBlastRadius')).toBe(0);
  });

  it('pr_not_found when the API answers 404, with the human identifiers', async () => {
    const api = setup().failWith('getBlastRadius', errors.prGone());
    const err = await getBlastRadius.run(args, makeCtx(api).ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe('pr_not_found');
    expect((err as ToolError).message).toContain('PR #482 not found for acme/payments-api');
  });

  it('other API errors propagate unchanged', async () => {
    const api = setup().failWith('getBlastRadius', errors.apiServerError(500, 'internal_error', 'x'));
    await expect(getBlastRadius.run(args, makeCtx(api).ctx)).rejects.toMatchObject({ code: 'api_server_error' });
  });

  it('truncates the tail of downstream beyond 25k chars with truncated:true and next', async () => {
    const downstream: BlastDownstream[] = Array.from({ length: 200 }, (_, i) => ({
      symbol: `symbol${i}`,
      file: `src/f${i}.ts`,
      kind: 'function',
      callersTotal: 20,
      callers: Array.from({ length: 20 }, (_, j) => ({ name: `caller${i}_${j}`, file: `src/c${j}.ts`, line: j + 1 })),
      endpointsAffected: [],
      cronsAffected: [],
    }));
    const data = await ok(setup(makeBlast({ downstream })));
    expect(data.truncated).toBe(true);
    expect(data.downstream.length).toBeGreaterThan(0);
    expect(data.downstream.length).toBeLessThan(200);
    expect(data.downstream[0]?.symbol).toBe('symbol0');
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(25_000);
    expect(data.next).toContain(`of 200 impacted symbols`);
  });
});
