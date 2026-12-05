import { describe, expect, it } from 'vitest';
import { ToolError } from '../../src/domain/errors.js';
import type { ConventionRecord, ConventionsData } from '../../src/domain/types.js';
import { getConventions } from '../../src/tools/get-conventions.js';
import type { ToolOutcome } from '../../src/tools/types.js';
import { makeConvention, makeRepo } from '../helpers/builders.js';
import { makeCtx } from '../helpers/context.js';
import { FakeDevDigestApi } from '../helpers/fake-api.js';

const repo = makeRepo({ id: 'r1', fullName: 'acme/payments-api' });
const scan = { createdAt: '2026-12-01T10:00:00.000Z', model: 'gpt-4.1', sourceSha: 'abc123', sampleFileCount: 12 };

function setup(candidates: ConventionRecord[], scanValue: ConventionsData['scan'] = scan) {
  const api = new FakeDevDigestApi({ repos: [repo], conventions: { r1: { scan: scanValue, candidates } } });
  return makeCtx(api).ctx;
}

async function call(args: Record<string, unknown>, ctx: ReturnType<typeof setup>) {
  const outcome: ToolOutcome = await getConventions.run({ repo: 'acme/payments-api', ...args }, ctx);
  if (!outcome.ok) throw new Error(`unexpected failure: ${outcome.error.message}`);
  return outcome.data as {
    repo: string;
    scan: { created_at: string; model: string; source_sha: string | null; sample_file_count: number } | null;
    counts: { accepted: number; pending: number; rejected: number };
    conventions: { rule: string; category: string; status: string; confidence: number; evidence: string }[];
    truncated: boolean;
    next?: string;
  };
}

const mixed = (): ConventionRecord[] => [
  makeConvention({ rule: 'A', status: 'accepted', category: 'naming' }),
  makeConvention({ rule: 'B', status: 'accepted', category: 'structure' }),
  makeConvention({ rule: 'C', status: 'pending', category: 'naming' }),
  makeConvention({ rule: 'D', status: 'rejected', category: 'testing' }),
];

describe('get_conventions', () => {
  it('returns accepted only by default, with scan info', async () => {
    const out = await call({}, setup(mixed()));
    expect(out.repo).toBe('acme/payments-api');
    expect(out.conventions.map((c) => c.rule).sort()).toEqual(['A', 'B']);
    expect(out.scan).toEqual({ created_at: scan.createdAt, model: 'gpt-4.1', source_sha: 'abc123', sample_file_count: 12 });
    expect(out.truncated).toBe(false);
    expect(out.next).toBeUndefined();
  });

  it('supports status all / pending / rejected', async () => {
    const ctx = setup(mixed());
    expect((await call({ status: 'all' }, ctx)).conventions).toHaveLength(4);
    expect((await call({ status: 'pending' }, ctx)).conventions.map((c) => c.rule)).toEqual(['C']);
    expect((await call({ status: 'rejected' }, ctx)).conventions.map((c) => c.rule)).toEqual(['D']);
  });

  it('filters by category', async () => {
    const out = await call({ status: 'all', category: 'naming' }, setup(mixed()));
    expect(out.conventions.map((c) => c.rule).sort()).toEqual(['A', 'C']);
  });

  it('counts are always present and unfiltered', async () => {
    const ctx = setup(mixed());
    for (const args of [{}, { status: 'rejected' }, { category: 'naming' }, { limit: 1 }]) {
      expect((await call(args, ctx)).counts).toEqual({ accepted: 2, pending: 1, rejected: 1 });
    }
  });

  it('scan null gives an empty list pointing to the UI, not an error', async () => {
    const out = await call({}, setup([], null));
    expect(out.scan).toBeNull();
    expect(out.conventions).toEqual([]);
    expect(out.counts).toEqual({ accepted: 0, pending: 0, rejected: 0 });
    expect(out.next).toMatch(/DevDigest UI/);
    expect(out.next).toMatch(/Conventions page/);
  });

  it('suggests status all/pending when nothing is accepted but candidates are pending', async () => {
    const out = await call({}, setup([makeConvention({ status: 'pending' }), makeConvention({ status: 'pending' })]));
    expect(out.conventions).toEqual([]);
    expect(out.counts.pending).toBe(2);
    expect(out.next).toMatch(/status="all"/);
    expect(out.next).toMatch(/status="pending"/);
  });

  it('unknown repo throws repo_not_found listing known repos', async () => {
    const ctx = setup(mixed());
    const err = await getConventions.run({ repo: 'nope/missing' }, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolError);
    if (!(err instanceof ToolError)) return;
    expect(err.code).toBe('repo_not_found');
    expect(err.message).toContain('acme/payments-api');
  });

  it('respects limit and flags truncation with a next step', async () => {
    const many = Array.from({ length: 5 }, (_, i) => makeConvention({ rule: `rule ${i}` }));
    const out = await call({ limit: 2 }, setup(many));
    expect(out.conventions).toHaveLength(2);
    expect(out.truncated).toBe(true);
    expect(out.next).toMatch(/Showing 2 of 5/);
    expect(out.counts.accepted).toBe(5);
  });

  it('keeps output within 25000 chars, truncating rules to 500 chars', async () => {
    const many = Array.from({ length: 100 }, (_, i) => makeConvention({ rule: `${i} ${'x'.repeat(2000)}` }));
    const out = await call({ limit: 100 }, setup(many));
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(25_000);
    expect(out.truncated).toBe(true);
    expect(out.next).toMatch(/narrow/);
    expect(out.conventions.length).toBeGreaterThan(0);
    expect(out.conventions.length).toBeLessThan(100);
    for (const c of out.conventions) expect(c.rule.length).toBeLessThanOrEqual(500);
  });

  it('formats evidence as path:start-end', async () => {
    const out = await call(
      {},
      setup([makeConvention({ evidencePath: 'src/lib/a.ts', evidenceStartLine: 10, evidenceEndLine: 24 })]),
    );
    expect(out.conventions[0]?.evidence).toBe('src/lib/a.ts:10-24');
  });
});
