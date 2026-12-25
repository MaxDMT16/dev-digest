import { describe, it, expect } from 'vitest';
import type { LLMProvider, StructuredResult } from '@devdigest/shared';
import { MockGitClient } from '../../server/src/adapters/mocks.js';
import { reviewPullRequest, modelCallFromEvent, type ReviewEvent } from '../src/index.js';

const fixture = {
  verdict: 'request_changes',
  summary: 'secret key committed',
  score: 38,
  findings: [
    {
      id: 'f1',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'sk_live in diff',
      confidence: 0.98,
      kind: 'finding',
    },
    {
      id: 'f-hallucinated',
      severity: 'WARNING',
      category: 'bug',
      title: 'phantom finding on a line not in the diff',
      file: 'src/config.ts',
      start_line: 999,
      end_line: 999,
      rationale: 'not real',
      confidence: 0.3,
      kind: 'finding',
    },
  ],
};

const TWO_FILE_DIFF =
  'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n x\n+y\n z\n' +
  'diff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1,2 +1,3 @@\n x\n+y\n z';

interface StubOpts {
  costs?: (number | null)[];
  throwOnCall?: number;
}

/** Stub provider: call i returns the fixture with tokens 10*(i+1)/5*(i+1). */
function stub(opts: StubOpts = {}): LLMProvider & { count: () => number } {
  let n = 0;
  return {
    id: 'openai',
    count: () => n,
    async completeStructured<T>(req): Promise<StructuredResult<T>> {
      const i = n++;
      if (opts.throwOnCall === i + 1) throw new Error('boom');
      return {
        data: fixture as unknown as T,
        model: `${req.model}-resolved`,
        tokensIn: 10 * (i + 1),
        tokensOut: 5 * (i + 1),
        costUsd: opts.costs ? (opts.costs[i] ?? null) : 0.5,
        raw: `raw${i}`,
        attempts: i + 1,
      };
    },
    async listModels() {
      return [];
    },
    async complete() {
      throw new Error('not used');
    },
    async embed() {
      return [];
    },
  };
}

function fakeClock(step: number) {
  let t = 1000;
  return () => {
    const v = t;
    t += step;
    return v;
  };
}

describe('reviewPullRequest per-call usage', () => {
  it('single-pass gives exactly one call labelled "all files"', async () => {
    const diff = await new MockGitClient().diff();
    // expect: tokens/cost from the stub, ms from the fake clock (start 1000, end 1250)
    const out = await reviewPullRequest({
      systemPrompt: 's',
      model: 'm',
      diff,
      llm: stub(),
      now: fakeClock(250),
    });
    expect(out.calls).toEqual([
      { label: 'all files', model: 'm-resolved', tokensIn: 10, tokensOut: 5, costUsd: 0.5, ms: 250, attempts: 1 },
    ]);
  });

  it('map-reduce gives one call per file, labels in order', async () => {
    const diff = (await new MockGitClient({ diff: TWO_FILE_DIFF }).diff());
    const out = await reviewPullRequest({
      systemPrompt: 's',
      model: 'm',
      diff,
      llm: stub(),
      strategy: 'map-reduce',
      now: fakeClock(7),
    });
    expect(out.mode).toBe('map-reduce');
    // expect: N calls in chunk order; per-call tokens match the stub's i-th answer
    expect(out.calls?.map((c) => c.label)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(out.calls?.map((c) => c.tokensIn)).toEqual([10, 20]);
    expect(out.calls?.every((c) => c.ms === 7)).toBe(true);
    // expect: totals still equal the sum of the per-call records
    expect(out.tokensIn).toBe(30);
  });

  it('keeps an unknown cost as null (never 0)', async () => {
    const diff = await new MockGitClient({ diff: TWO_FILE_DIFF }).diff();
    const out = await reviewPullRequest({
      systemPrompt: 's',
      model: 'm',
      diff,
      llm: stub({ costs: [0.25, null] }),
      strategy: 'map-reduce',
    });
    expect(out.calls?.map((c) => c.costUsd)).toEqual([0.25, null]);
    expect(out.costUsd).toBeNull();
  });

  it('emits call 1 (data.modelCall) before a throw on call 2', async () => {
    const diff = await new MockGitClient({ diff: TWO_FILE_DIFF }).diff();
    const events: ReviewEvent[] = [];
    await expect(
      reviewPullRequest({
        systemPrompt: 's',
        model: 'm',
        diff,
        llm: stub({ throwOnCall: 2 }),
        strategy: 'map-reduce',
        onEvent: (e) => events.push(e),
      }),
    ).rejects.toThrow('boom');
    // expect: exactly one completed call was reported
    const calls = events.map(modelCallFromEvent).filter((c) => c !== undefined);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.label).toBe('src/a.ts');
  });

  it('modelCallFromEvent ignores events without a valid modelCall', () => {
    expect(modelCallFromEvent({ kind: 'info', msg: 'x' })).toBeUndefined();
    expect(modelCallFromEvent({ kind: 'result', msg: 'x', data: { modelCall: { label: 1 } } })).toBeUndefined();
    expect(modelCallFromEvent({ kind: 'tool', msg: 'x', data: { file: 'a' } })).toBeUndefined();
  });

  it('AC-92: outcome fields and event kind/msg sequence are unchanged', async () => {
    const diff = await new MockGitClient().diff();
    const events: ReviewEvent[] = [];
    const out = await reviewPullRequest({
      systemPrompt: 's',
      model: 'm',
      diff,
      llm: stub(),
      onEvent: (e) => events.push(e),
    });
    // expect (derived from the pre-change loop/emit code): same sequence and messages as before
    expect(events.map((e) => [e.kind, e.msg])).toEqual([
      ['info', 'Reviewing 1 changed file(s) in one pass'],
      ['tool', 'Reviewing all files in one pass'],
      ['result', 'all files: 2 candidate finding(s)'],
      ['result', 'Reduced to 2 finding(s); verdict=request_changes, score=38'],
      ['info', 'grounding dropped "phantom finding on a line not in the diff": ' + out.dropped[0]!.reason],
      ['result', 'Citation grounding: 1/2 passed'],
    ]);
    // expect: only the per-chunk result event carries data.modelCall; tool event data unchanged
    expect(events[1]!.data).toEqual({ file: 'all files' });
    expect(events.filter((e) => modelCallFromEvent(e))).toHaveLength(1);
    expect(out.mode).toBe('single-pass');
    expect(out.grounding).toBe('1/2 passed');
    expect(out.review.findings).toHaveLength(1);
    expect(out.review.score).toBe(65);
    expect(out.dropped).toHaveLength(1);
    expect(out.chunks).toEqual([{ label: 'all files' }]);
    expect(out.tokensIn).toBe(10);
    expect(out.tokensOut).toBe(5);
    expect(out.costUsd).toBe(0.5);
    expect(out.raw).toBe('raw0');
    expect(out.assembly.user).toContain('sk_live_xxx');
  });
});
