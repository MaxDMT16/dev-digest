import { describe, it, expect } from 'vitest';
import { BlastRadius } from '@devdigest/shared';
import { buildBlastRadius, type BlastInput } from '../src/modules/blast/helpers.js';
import { MAX_CALLERS_PER_SYMBOL } from '../src/modules/blast/constants.js';

const sym = (name: string, file: string, kind = 'function') => ({ name, file, kind });
const caller = (
  file: string,
  symbol: string,
  viaSymbol: string,
  declFile: string,
  line: number,
  rank: number,
) => ({ file, symbol, viaSymbol, viaFile: declFile, line, rank });

const opts = { refSha: 'abc123', maxCallersPerSymbol: 20 };

describe('blast constants', () => {
  it('owns its display limit', () => {
    expect(MAX_CALLERS_PER_SYMBOL).toBe(20);
  });
});

describe('buildBlastRadius', () => {
  it('groups callers per changed symbol (same name in different files stays apart)', () => {
    const input: BlastInput = {
      changedSymbols: [sym('f', 'a.ts'), sym('f', 'b.ts'), sym('g', 'a.ts')],
      callers: [
        caller('x.ts', 'cx', 'f', 'a.ts', 1, 0.5),
        caller('y.ts', 'cy', 'f', 'b.ts', 2, 0.5),
        caller('z.ts', 'cz', 'g', 'a.ts', 3, 0.5),
      ],
    };
    const out = buildBlastRadius(input, opts);
    const by = (s: string, f: string) => out.downstream.find((d) => d.symbol === s && d.file === f);
    expect(by('f', 'a.ts')!.callers.map((c) => c.file)).toEqual(['x.ts']);
    expect(by('f', 'b.ts')!.callers.map((c) => c.file)).toEqual(['y.ts']);
    expect(by('g', 'a.ts')!.callers.map((c) => c.file)).toEqual(['z.ts']);
    expect(out.changed_symbols).toHaveLength(3);
  });

  it('dedups (file, name, viaSymbol) keeping the best row', () => {
    const out = buildBlastRadius(
      {
        changedSymbols: [sym('f', 'a.ts')],
        callers: [
          caller('x.ts', 'cx', 'f', 'a.ts', 30, 0.5),
          caller('x.ts', 'cx', 'f', 'a.ts', 10, 0.5),
          caller('x.ts', 'other', 'f', 'a.ts', 5, 0.5),
        ],
      },
      opts,
    );
    const d = out.downstream[0]!;
    expect(d.callers_total).toBe(2);
    expect(d.callers).toEqual([
      { name: 'other', file: 'x.ts', line: 5 },
      { name: 'cx', file: 'x.ts', line: 10 },
    ]);
  });

  it('caps per symbol and keeps callers_total as the count before the cap', () => {
    const callers = Array.from({ length: 5 }, (_, i) =>
      caller(`c${i}.ts`, `fn${i}`, 'f', 'a.ts', i + 1, 0.1 * i),
    );
    callers.push(caller('o.ts', 'o', 'g', 'a.ts', 1, 0.1));
    const out = buildBlastRadius(
      { changedSymbols: [sym('f', 'a.ts'), sym('g', 'a.ts')], callers },
      { refSha: null, maxCallersPerSymbol: 3 },
    );
    const f = out.downstream.find((d) => d.symbol === 'f')!;
    expect(f.callers).toHaveLength(3);
    expect(f.callers_total).toBe(5);
    expect(f.callers[0]!.file).toBe('c4.ts'); // highest rank first
    expect(out.downstream.find((d) => d.symbol === 'g')!.callers_total).toBe(1);
    expect(out.summary).toContain('6 callers');
  });

  it('sorts callers rank DESC, file ASC, line ASC', () => {
    const out = buildBlastRadius(
      {
        changedSymbols: [sym('f', 'a.ts')],
        callers: [
          caller('b.ts', 'b1', 'f', 'a.ts', 2, 0.5),
          caller('a.ts2', 'a2', 'f', 'a.ts', 9, 0.5),
          caller('b.ts', 'b0', 'f', 'a.ts', 1, 0.5),
          caller('z.ts', 'z', 'f', 'a.ts', 1, 0.9),
          caller('n.ts', 'n', 'f', 'a.ts', 1, 0),
        ],
      },
      opts,
    );
    expect(out.downstream[0]!.callers.map((c) => `${c.file}:${c.line}`)).toEqual([
      'z.ts:1',
      'a.ts2:9',
      'b.ts:1',
      'b.ts:2',
      'n.ts:1',
    ]);
  });

  it('drops callers located in the declaring file (self-file)', () => {
    const out = buildBlastRadius(
      {
        changedSymbols: [sym('config', 'src/config.ts', 'variable')],
        callers: [
          caller('src/config.ts', 'loadEnv', 'config', 'src/config.ts', 20, 0.9),
          caller('src/server.ts', 'startServer', 'config', 'src/config.ts', 14, 0.9),
        ],
      },
      opts,
    );
    expect(out.downstream[0]!.callers_total).toBe(1);
    expect(out.downstream[0]!.callers.map((c) => c.file)).toEqual(['src/server.ts']);
  });

  it('attributes endpoints/crons from hop 1 (even beyond the cap) and hop 2, in separate fields', () => {
    const out = buildBlastRadius(
      {
        changedSymbols: [sym('config', 'src/config.ts', 'variable'), sym('other', 'src/o.ts')],
        callers: [
          caller('src/server.ts', 'startServer', 'config', 'src/config.ts', 14, 0.9),
          caller('src/billing/charge.ts', 'chargeCard', 'config', 'src/config.ts', 31, 0.6),
          caller('src/jobs/cleanup.ts', 'runCleanup', 'config', 'src/config.ts', 9, 0),
          caller('src/api/router.ts', 'registerRoutes', 'other', 'src/o.ts', 31, 0.8),
        ],
        secondHop: [
          { viaFile: 'src/billing/charge.ts', viaSymbol: 'chargeCard', file: 'src/routes/public.ts', line: 8 },
          // not reachable from `config`: hop-1 caller is in router.ts
          { viaFile: 'src/api/router.ts', viaSymbol: 'registerRoutes', file: 'src/routes/other.ts', line: 1 },
        ],
        factsByFile: {
          'src/billing/charge.ts': { endpoints: ['POST /api/charges'], crons: [] },
          'src/routes/public.ts': { endpoints: ['POST /api/public/checkout'], crons: [] },
          'src/jobs/cleanup.ts': { endpoints: [], crons: ['0 3 * * *'] },
          'src/api/router.ts': { endpoints: ['GET /api/users'], crons: [] },
          'src/routes/other.ts': { endpoints: ['GET /nope'], crons: [] },
        },
      },
      { refSha: 'sha', maxCallersPerSymbol: 1 },
    );
    const config = out.downstream.find((d) => d.symbol === 'config')!;
    expect(config.callers).toHaveLength(1);
    expect(config.endpoints_affected).toEqual(['POST /api/charges', 'POST /api/public/checkout']);
    expect(config.crons_affected).toEqual(['0 3 * * *']);
    const other = out.downstream.find((d) => d.symbol === 'other')!;
    expect(other.endpoints_affected).toEqual(['GET /api/users', 'GET /nope']);
    expect(other.crons_affected).toEqual([]);
    expect(out.summary).toBe('2 changed symbols · 4 callers · 4 endpoints · 1 cron/job');
  });

  it('keeps all changed symbols but only those with callers in downstream', () => {
    const out = buildBlastRadius(
      {
        changedSymbols: [sym('lonely', 'a.ts'), sym('used', 'b.ts')],
        callers: [caller('c.ts', 'c', 'used', 'b.ts', 1, 0.1)],
      },
      opts,
    );
    expect(out.changed_symbols.map((s) => s.name)).toEqual(['used', 'lonely']);
    expect(out.downstream.map((d) => d.symbol)).toEqual(['used']);
  });

  it('orders symbols by D13 with tie-breaks', () => {
    const out = buildBlastRadius(
      {
        changedSymbols: [
          sym('zeta', 'a.ts'),
          sym('alpha', 'b.ts'),
          sym('alpha', 'a.ts'),
          sym('many', 'm.ts'),
          sym('hot', 'h.ts'),
        ],
        callers: [
          caller('c1.ts', 'c', 'zeta', 'a.ts', 1, 0.5),
          caller('c1.ts', 'c', 'alpha', 'b.ts', 1, 0.5),
          caller('c1.ts', 'c', 'alpha', 'a.ts', 1, 0.5),
          caller('c1.ts', 'c', 'many', 'm.ts', 1, 0.5),
          caller('c2.ts', 'c', 'many', 'm.ts', 1, 0.2),
          caller('c3.ts', 'c', 'hot', 'h.ts', 1, 0.9),
        ],
      },
      opts,
    );
    // hot (rank .9) > many (rank .5, total 2) > alpha a.ts < alpha b.ts < zeta (rank .5, total 1)
    expect(out.downstream.map((d) => `${d.symbol}@${d.file}`)).toEqual([
      'hot@h.ts',
      'many@m.ts',
      'alpha@a.ts',
      'alpha@b.ts',
      'zeta@a.ts',
    ]);
    expect(out.changed_symbols.map((s) => s.name)).toEqual(['hot', 'many', 'alpha', 'alpha', 'zeta']);
  });

  it('produces a deterministic summary with singular forms', () => {
    const input: BlastInput = {
      changedSymbols: [sym('f', 'a.ts')],
      callers: [caller('x.ts', 'c', 'f', 'a.ts', 1, 0)],
      factsByFile: { 'x.ts': { endpoints: ['GET /a'], crons: ['* * * * *'] } },
    };
    const a = buildBlastRadius(input, opts);
    expect(a.summary).toBe('1 changed symbol · 1 caller · 1 endpoint · 1 cron/job');
    expect(buildBlastRadius(input, opts)).toEqual(a);
  });

  it('passes through degraded, reason and ref_sha, and validates against the contract', () => {
    const out = buildBlastRadius(
      { changedSymbols: [], callers: [], degraded: true, reason: 'index_partial' },
      { refSha: 'f00dbabe0482', maxCallersPerSymbol: 20 },
    );
    expect(out.degraded).toBe(true);
    expect(out.reason).toBe('index_partial');
    expect(out.ref_sha).toBe('f00dbabe0482');
    expect(out.summary).toBe('0 changed symbols · 0 callers · 0 endpoints · 0 cron/job');
    expect(() => BlastRadius.parse(out)).not.toThrow();

    const full = buildBlastRadius(
      { changedSymbols: [sym('f', 'a.ts')], callers: [caller('x.ts', 'c', 'f', 'a.ts', 1, 1)] },
      { refSha: null, maxCallersPerSymbol: 20 },
    );
    expect(() => BlastRadius.parse(full)).not.toThrow();
  });
});
