import { describe, it, expect, vi } from 'vitest';
import { BlastRadius } from '@devdigest/shared';
import { NotFoundError } from '../src/platform/errors.js';
import { BlastService, type BlastStore } from '../src/modules/blast/service.js';
import type { BlastResult } from '../src/modules/repo-intel/types.js';

const PATCH_CHANGE = '@@ -3,2 +3,2 @@\n ctx\n-old\n+new\n';
const PATCH_NEW_FILE = '@@ -0,0 +1,2 @@\n+a\n+b\n';

function store(over: Partial<BlastStore> = {}): BlastStore {
  return {
    pullContext: async () => ({ repoId: 'repo-1', headSha: 'headsha' }),
    listFiles: async () => [
      { path: 'a.ts', patch: PATCH_CHANGE },
      { path: 'b.ts', patch: null },
      { path: 'c.ts', patch: PATCH_NEW_FILE },
    ],
    ...over,
  };
}

const result = (over: Partial<BlastResult> = {}): BlastResult => ({
  changedSymbols: [{ file: 'a.ts', name: 'foo', kind: 'function', line: 1, endLine: 9 }],
  callers: [{ file: 'x.ts', symbol: 'run', viaSymbol: 'foo', viaFile: 'a.ts', line: 4, rank: 1 }],
  impactedEndpoints: [],
  indexedSha: 'indexed1',
  degraded: false,
  ...over,
});

function make(res: BlastResult, st: BlastStore = store()) {
  const getBlastRadius = vi.fn(async () => res);
  const info = vi.fn();
  const service = new BlastService({ store: st, repoIntel: { getBlastRadius } });
  return { service, getBlastRadius, info };
}

describe('BlastService', () => {
  it('makes exactly one facade call with indexOnly and old-side ranges', async () => {
    const { service, getBlastRadius } = make(result());
    await service.get('ws', 'pr');
    expect(getBlastRadius).toHaveBeenCalledTimes(1);
    expect(getBlastRadius).toHaveBeenCalledWith('repo-1', ['a.ts', 'b.ts', 'c.ts'], {
      indexOnly: true,
      // b.ts has no patch -> no entry (fallback to all symbols); c.ts is new -> [].
      changedRanges: { 'a.ts': [{ start: 4, end: 4 }], 'c.ts': [] },
    });
  });

  it('only needs the store and the facade (no container, llm or git)', () => {
    // Constructor takes only these deps: there is nothing else to touch.
    const { service } = make(result());
    expect(service).toBeInstanceOf(BlastService);
  });

  it('logs the read in the NFR-1 format', async () => {
    const { service, info } = make(result());
    await service.get('ws', 'pr', { info });
    const msg = info.mock.calls[0]![1] as string;
    expect(msg).toMatch(/blast: read index sha=\S+ status=\S+ symbols=\d+ callers=\d+/);
    expect(msg).toBe('blast: read index sha=indexed1 status=ok symbols=1 callers=1');
  });

  it('logs placeholders and the degraded reason when the index is empty', async () => {
    const { service, info } = make(
      { changedSymbols: [], callers: [], impactedEndpoints: [], degraded: true, reason: 'no_data' },
    );
    await service.get('ws', 'pr', { info });
    const msg = info.mock.calls[0]![1] as string;
    expect(msg).toMatch(/blast: read index sha=\S+ status=\S+ symbols=\d+ callers=\d+/);
    expect(msg).toBe('blast: read index sha=- status=no_data symbols=0 callers=0');
  });

  it('throws NotFoundError when the PR is not in the workspace and skips the facade', async () => {
    const { service, getBlastRadius } = make(result(), store({ pullContext: async () => null }));
    await expect(service.get('ws', 'pr')).rejects.toBeInstanceOf(NotFoundError);
    expect(getBlastRadius).not.toHaveBeenCalled();
  });

  it('uses indexedSha as ref_sha, else the PR head sha', async () => {
    const withIdx = await make(result()).service.get('ws', 'pr');
    expect(withIdx.ref_sha).toBe('indexed1');
    const noIdx = await make(result({ indexedSha: undefined })).service.get('ws', 'pr');
    expect(noIdx.ref_sha).toBe('headsha');
  });

  it('returns a BlastRadius-valid body and does not mask facade errors', async () => {
    const body = await make(result()).service.get('ws', 'pr');
    expect(() => BlastRadius.parse(body)).not.toThrow();

    const boom = new BlastService({
      store: store(),
      repoIntel: { getBlastRadius: async () => Promise.reject(new Error('db down')) },
    });
    await expect(boom.get('ws', 'pr')).rejects.toThrow('db down');
  });
});
