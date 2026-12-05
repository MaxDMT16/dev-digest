import { describe, it, expect, vi } from 'vitest';
import { RepoIntelService } from '../src/modules/repo-intel/service.js';
import type { IndexState, IndexStatus } from '../src/modules/repo-intel/types.js';
import type {
  FullSymbolRow,
  ResolvedCallerRow,
} from '../src/modules/repo-intel/repository.js';

/**
 * Index-only blast (`getBlastRadius(..., { indexOnly: true })`): status mapping,
 * range filter, self-file drop, second hop, per-declFile attribution. A fake
 * repository stands in for Postgres; `codeIndex` and `getRepoBasics` must never
 * be touched.
 */

const sym = (path: string, name: string, line: number, endLine: number): FullSymbolRow => ({
  path,
  name,
  kind: 'function',
  line,
  endLine,
  exported: true,
  signature: null,
});
const call = (
  fromPath: string,
  toSymbol: string,
  declFile: string,
  line: number,
  rank = 1,
): ResolvedCallerRow => ({ fromPath, toSymbol, declFile, line, rank });

function state(status: IndexStatus, over: Partial<IndexState> = {}): IndexState {
  return {
    repoId: 'r1',
    status,
    filesIndexed: 1,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: 'sha1',
    indexerVersion: 2,
    updatedAt: new Date(0),
    ...over,
  };
}

function build(opts: {
  flag?: boolean;
  state?: IndexState | null;
  symbols?: FullSymbolRow[];
  callers?: (decl: string[], names: string[]) => ResolvedCallerRow[];
  facts?: Array<{ filePath: string; endpoints: string[]; crons: string[] }>;
}) {
  const codeIndex = {
    symbols: vi.fn(async () => []),
    references: vi.fn(async () => []),
  };
  const repo = {
    getRepoBasics: vi.fn(async () => null),
    tryGetIndexState: vi.fn(async () => opts.state ?? null),
    getSymbolRows: vi.fn(async (_id: string, paths: string[]) =>
      (opts.symbols ?? []).filter((s) => paths.includes(s.path)),
    ),
    getResolvedCallers: vi.fn(async (_id: string, decl: string[], names: string[]) =>
      (opts.callers?.(decl, names) ?? []).filter(
        (c) => decl.includes(c.declFile) && names.includes(c.toSymbol),
      ),
    ),
    getFileFacts: vi.fn(async (_id: string, files: string[]) =>
      (opts.facts ?? []).filter((f) => files.includes(f.filePath)),
    ),
  };
  const svc = new RepoIntelService({
    config: { repoIntelEnabled: opts.flag ?? true },
    db: {} as never,
    codeIndex,
  } as never);
  (svc as unknown as { repo: unknown }).repo = repo;
  return { svc, codeIndex, repo };
}

const IDX = { indexOnly: true } as const;

describe('getBlastRadius indexOnly: status mapping', () => {
  const cases: Array<[string, Parameters<typeof build>[0], boolean, string | undefined]> = [
    ['flag off', { flag: false, state: state('full') }, true, 'flag_off'],
    ['no state row', { state: null }, true, 'no_data'],
    ['empty sha', { state: state('full', { lastIndexedSha: '' }) }, true, 'no_data'],
    ['failed', { state: state('failed') }, true, 'index_failed'],
    ['degraded with reason', { state: state('degraded', { degradedReason: 'repo_too_large' }) }, true, 'repo_too_large'],
    ['degraded without reason', { state: state('degraded') }, true, 'index_failed'],
  ];
  for (const [name, o, degraded, reason] of cases) {
    it(`${name} -> degraded=${degraded} reason=${reason}, empty, no reads`, async () => {
      const { svc, repo, codeIndex } = build(o);
      const r = await svc.getBlastRadius('r1', ['a.ts'], IDX);
      expect(r.degraded).toBe(degraded);
      expect(r.reason).toBe(reason);
      expect(r.changedSymbols).toEqual([]);
      expect(r.callers).toEqual([]);
      expect(r.impactedEndpoints).toEqual([]);
      expect(repo.getSymbolRows).not.toHaveBeenCalled();
      expect(codeIndex.symbols).not.toHaveBeenCalled();
    });
  }

  it('partial -> data served, degraded index_partial, indexedSha set', async () => {
    const { svc } = build({
      state: state('partial'),
      symbols: [sym('a.ts', 'foo', 1, 5)],
      callers: () => [call('b.ts', 'foo', 'a.ts', 3)],
    });
    const r = await svc.getBlastRadius('r1', ['a.ts'], IDX);
    expect(r.degraded).toBe(true);
    expect(r.reason).toBe('index_partial');
    expect(r.indexedSha).toBe('sha1');
    expect(r.callers).toHaveLength(1);
  });

  it('full -> degraded false, no reason', async () => {
    const { svc } = build({ state: state('full'), symbols: [sym('a.ts', 'foo', 1, 5)] });
    const r = await svc.getBlastRadius('r1', ['a.ts'], IDX);
    expect(r.degraded).toBe(false);
    expect(r.reason).toBeUndefined();
    expect(r.indexedSha).toBe('sha1');
  });
});

describe('getBlastRadius indexOnly: reads', () => {
  it('never calls codeIndex.* or getRepoBasics', async () => {
    const { svc, codeIndex, repo } = build({
      state: state('full'),
      symbols: [sym('a.ts', 'foo', 1, 5)],
      callers: () => [call('b.ts', 'foo', 'a.ts', 3)],
    });
    await svc.getBlastRadius('r1', ['a.ts'], IDX);
    expect(codeIndex.symbols).not.toHaveBeenCalled();
    expect(codeIndex.references).not.toHaveBeenCalled();
    expect(repo.getRepoBasics).not.toHaveBeenCalled();
  });

  it('range filter keeps intersecting symbols; file without entry keeps all', async () => {
    const symbols = [
      sym('a.ts', 'inside', 10, 20),
      sym('a.ts', 'outside', 30, 40),
      sym('a.ts', 'Cls.method', 11, 12),
      sym('c.ts', 'all1', 1, 2),
      sym('c.ts', 'all2', 50, 60),
    ];
    const { svc } = build({ state: state('full'), symbols });
    const r = await svc.getBlastRadius('r1', ['a.ts', 'c.ts'], {
      ...IDX,
      changedRanges: { 'a.ts': [{ start: 18, end: 25 }] },
    });
    expect(r.changedSymbols.map((s) => s.name).sort()).toEqual(['all1', 'all2', 'inside']);
    expect(r.changedSymbols.find((s) => s.name === 'inside')).toMatchObject({ line: 10, endLine: 20 });
  });

  it('drops self-file callers (NFR-5) and builds secondHop without self-file rows', async () => {
    const { svc } = build({
      state: state('full'),
      symbols: [sym('a.ts', 'foo', 1, 5), sym('b.ts', 'useFoo', 1, 10)],
      callers: () => [
        call('a.ts', 'foo', 'a.ts', 2), // self-file
        call('b.ts', 'foo', 'a.ts', 4, 3),
        call('c.ts', 'useFoo', 'b.ts', 7), // hop 2
        call('b.ts', 'useFoo', 'b.ts', 8), // hop 2 self-file
      ],
      facts: [
        { filePath: 'b.ts', endpoints: [], crons: [] },
        { filePath: 'c.ts', endpoints: ['GET /x'], crons: ['0 * * * *'] },
      ],
    });
    const r = await svc.getBlastRadius('r1', ['a.ts'], IDX);
    expect(r.callers).toEqual([
      { file: 'b.ts', symbol: 'useFoo', viaSymbol: 'foo', viaFile: 'a.ts', line: 4, rank: 3 },
    ]);
    expect(r.secondHop).toEqual([{ viaFile: 'b.ts', viaSymbol: 'useFoo', file: 'c.ts', line: 7 }]);
    expect(Object.keys(r.factsByFile ?? {}).sort()).toEqual(['b.ts', 'c.ts']);
    expect(r.impactedEndpoints).toEqual(['GET /x']);
  });

  it('does not apply a global slice to callers', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => call(`f${i}.ts`, 'foo', 'a.ts', i + 1));
    const { svc } = build({
      state: state('full'),
      symbols: [sym('a.ts', 'foo', 1, 5)],
      callers: () => rows,
    });
    const r = await svc.getBlastRadius('r1', ['a.ts'], IDX);
    expect(r.callers).toHaveLength(60);
  });

  it('attributes same-named symbols in two files by declFile', async () => {
    const { svc } = build({
      state: state('full'),
      symbols: [sym('a.ts', 'run', 1, 5), sym('b.ts', 'run', 1, 5)],
      callers: () => [
        call('x.ts', 'run', 'a.ts', 3),
        call('y.ts', 'run', 'b.ts', 4),
      ],
    });
    const r = await svc.getBlastRadius('r1', ['a.ts', 'b.ts'], IDX);
    const byFile = Object.fromEntries(r.callers.map((c) => [c.file, c.viaFile]));
    expect(byFile).toEqual({ 'x.ts': 'a.ts', 'y.ts': 'b.ts' });
    expect(r.callers).toHaveLength(2);
  });

  it('drops rows from the file x name cross product that match no changed symbol', async () => {
    // only a.ts declares `foo`; b.ts declares `bar`. A (b.ts, foo) row is noise.
    const { svc } = build({
      state: state('full'),
      symbols: [sym('a.ts', 'foo', 1, 5), sym('b.ts', 'bar', 1, 5)],
      callers: () => [call('x.ts', 'foo', 'b.ts', 3), call('y.ts', 'foo', 'a.ts', 4)],
    });
    const r = await svc.getBlastRadius('r1', ['a.ts', 'b.ts'], IDX);
    expect(r.callers.map((c) => c.file)).toEqual(['y.ts']);
  });
});
