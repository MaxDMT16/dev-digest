import { describe, expect, it } from 'vitest';
import { waitForRun } from '../src/app/wait.js';
import { ToolError } from '../src/domain/errors.js';
import { makeRun } from './helpers/builders.js';
import { makeCtx } from './helpers/context.js';
import { FakeDevDigestApi } from './helpers/fake-api.js';

const base = { prId: 'p1', runId: 'r1', waitSeconds: 60, pollMs: 3000 };

describe('waitForRun', () => {
  it('returns finished when the run is done after a few polls', async () => {
    const api = new FakeDevDigestApi({
      runsScript: (_p, call) => [makeRun({ runId: 'r1', status: call >= 3 ? 'done' : 'running' })],
    });
    const { ctx, clock } = makeCtx(api);
    const progress: number[] = [];
    const res = await waitForRun(ctx, { ...base, onProgress: (e) => progress.push(e) });
    expect(res.state).toBe('finished');
    expect(api.count('listRuns')).toBe(3);
    expect(clock.sleeps).toEqual([3000, 3000]);
    expect(progress).toEqual([0, 3]);
  });

  it('returns the failed run so the caller can report it', async () => {
    const api = new FakeDevDigestApi({ runs: { p1: [makeRun({ runId: 'r1', status: 'failed', error: 'no key' })] } });
    const res = await waitForRun(makeCtx(api).ctx, base);
    expect(res).toMatchObject({ state: 'finished', run: { status: 'failed', error: 'no key' } });
  });

  it('returns cancelled as finished', async () => {
    const api = new FakeDevDigestApi({ runs: { p1: [makeRun({ runId: 'r1', status: 'cancelled' })] } });
    expect((await waitForRun(makeCtx(api).ctx, base)).state).toBe('finished');
  });

  it('times out as running (not an error) after waitSeconds', async () => {
    const api = new FakeDevDigestApi({ runs: { p1: [makeRun({ runId: 'r1', status: 'running' })] } });
    const { ctx, clock } = makeCtx(api);
    const res = await waitForRun(ctx, { ...base, waitSeconds: 10 });
    expect(res).toMatchObject({ state: 'running', reason: 'timeout' });
    expect(clock.now()).toBe(10_000);
    expect(clock.sleeps).toEqual([3000, 3000, 3000, 1000]);
  });

  it('waitSeconds 0 returns running without polling', async () => {
    const api = new FakeDevDigestApi({});
    const res = await waitForRun(makeCtx(api).ctx, { ...base, waitSeconds: 0 });
    expect(res).toMatchObject({ state: 'running', reason: 'timeout' });
    expect(api.count('listRuns')).toBe(0);
  });

  it('stops within one poll interval when aborted', async () => {
    const api = new FakeDevDigestApi({ runs: { p1: [makeRun({ runId: 'r1', status: 'running' })] } });
    const ctl = new AbortController();
    const { ctx, clock } = makeCtx(api, { signal: ctl.signal });
    clock.onSleep = () => ctl.abort();
    const res = await waitForRun(ctx, base);
    expect(res).toMatchObject({ state: 'running', reason: 'aborted' });
    expect(api.count('listRuns')).toBe(1);
    expect(clock.sleeps).toHaveLength(1);
  });

  it('throws run_missing when the run row is gone', async () => {
    const api = new FakeDevDigestApi({ runs: { p1: [makeRun({ runId: 'other' })] } });
    const err = await waitForRun(makeCtx(api).ctx, base).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe('run_missing');
  });
});
