import { describe, it, expect } from 'vitest';
import type { BlastRadius, LLMProvider, PrBriefRecord, StructuredResult } from '@devdigest/shared';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import { BriefService } from '../src/modules/brief/service.js';
import type {
  BriefBlastReader,
  BriefDocsReader,
  BriefIntentReader,
  BriefPull,
  BriefServiceDeps,
  BriefStore,
  StoredBrief,
} from '../src/modules/brief/types.js';
import { classifyPath } from '../src/modules/smart-diff/classifier.js';
import { ConfigError, ExternalServiceError, NotFoundError } from '../src/platform/errors.js';
import { TimeoutError } from '../src/platform/resilience.js';

const WS = 'ws-1';
const PR = 'pr-1';
const PATCH_SENTINEL = 'stripeKeySENTINEL';

const PATCH = `@@ -10,2 +10,5 @@ ctx\n ctx\n+const ${PATCH_SENTINEL} = 'x';\n+const b = 2;\n+const c = 3;\n ctx`;

const PULL: BriefPull = {
  repoId: 'repo-1',
  number: 7,
  repoFullName: 'acme/widgets',
  title: 'Add limiter',
  body: 'Adds a limiter.',
  headSha: 'sha-head',
  files: [
    { path: 'src/config.ts', additions: 3, deletions: 0, patch: PATCH },
    { path: 'src/other.ts', additions: 1, deletions: 0, patch: null },
  ],
};

const OUTPUT = {
  summary: 'Adds a limiter.',
  risks: [
    {
      kind: 'security',
      title: 'Config value',
      explanation: 'because',
      severity: 'high',
      file_refs: ['src/config.ts:11', 'src/invented.ts:3'],
    },
  ],
  review_focus: [
    { file: 'src/config.ts', line: 11, reason: 'new key' },
    { file: 'src/invented.ts', line: 3, reason: 'ghost' },
  ],
};

class MemStore implements BriefStore {
  record: PrBriefRecord | null = null;
  upserts = 0;
  pullReads = 0;
  constructor(public pull: BriefPull | null = PULL) {}
  async pullHead(ws: string, id: string) {
    return this.pull && ws === WS && id === PR ? { headSha: this.pull.headSha } : null;
  }
  async pullForBrief(ws: string, id: string) {
    this.pullReads++;
    return this.pull && ws === WS && id === PR ? this.pull : null;
  }
  async get(): Promise<StoredBrief> {
    return { record: this.record, invalid: false };
  }
  async upsert(_id: string, r: PrBriefRecord) {
    this.upserts++;
    this.record = r;
  }
}

type LogEntry = { level: 'info' | 'warn'; obj: Record<string, unknown>; msg?: string };
function makeLog() {
  const entries: LogEntry[] = [];
  return {
    entries,
    log: {
      info: (obj: unknown, msg?: string) => entries.push({ level: 'info', obj: obj as never, msg }),
      warn: (obj: unknown, msg?: string) => entries.push({ level: 'warn', obj: obj as never, msg }),
    },
    generation: () => entries.filter((e) => e.msg === 'brief: generation'),
  };
}

const okBlast: BlastRadius = {
  changed_symbols: [],
  downstream: [
    {
      symbol: 'loadConfig',
      callers: [{ name: 'boot', file: 'src/server.ts', line: 14 }],
      endpoints_affected: [],
      crons_affected: [],
    },
  ],
  summary: 'CALLERSENTINEL summary',
};

interface Setup {
  store?: MemStore;
  llm?: LLMProvider;
  intent?: BriefIntentReader;
  blast?: BriefBlastReader;
  docs?: BriefDocsReader;
  getLlm?: BriefServiceDeps['getLlmForFeature'];
}

function build(s: Setup = {}) {
  const store = s.store ?? new MemStore();
  const mock = new MockLLMProvider('openai', { structuredBySchema: { PrBrief: OUTPUT } });
  const llm = s.llm ?? mock;
  const getLlmCalls: Array<[string, string]> = [];
  const docsCalls: Array<{ maxTotalTokens: number }> = [];
  const svc = new BriefService({
    store,
    intent: s.intent ?? { get: async () => null },
    blast: s.blast ?? { get: async () => okBlast },
    docs:
      s.docs ??
      ({
        resolveForWorkspace: async (i) => {
          docsCalls.push(i);
          return { docs: [], skipped: [], attachedCount: 0 };
        },
      } satisfies BriefDocsReader),
    getLlmForFeature:
      s.getLlm ??
      (async (ws, feature) => {
        getLlmCalls.push([ws, feature]);
        return { llm, model: 'gpt-test', provider: 'openai' };
      }),
    classifyRole: classifyPath,
    now: () => new Date('2026-12-06T10:00:00.000Z'),
  });
  const structured = () => mock.calls.filter((c) => c.method === 'completeStructured');
  return { svc, store, mock, structured, getLlmCalls, docsCalls };
}

const userMessage = (req: unknown): string =>
  (req as { messages: Array<{ role: string; content: string }> }).messages.find(
    (m) => m.role === 'user',
  )!.content;

/** A fake whose structured call resolves with a chosen result (or the given behaviour). */
function fakeLlm(
  behave: () => Promise<StructuredResult<unknown>>,
): LLMProvider & { count: number } {
  const f = {
    id: 'openai' as const,
    count: 0,
    listModels: async () => [],
    complete: async () => {
      throw new Error('unused');
    },
    embed: async () => [],
    completeStructured: async () => {
      f.count++;
      return behave() as never;
    },
  };
  return f;
}

describe('BriefService.generate', () => {
  it('makes exactly one structured call with maxTokens 2000 and schemaName PrBrief, then upserts once', async () => {
    const { svc, store, structured, getLlmCalls } = build();
    const { log, generation } = makeLog();
    const res = await svc.generate(WS, PR, log);

    expect(structured()).toHaveLength(1);
    const req = structured()[0]!.req as { maxTokens: number; schemaName: string; sessionId: string };
    expect(req.maxTokens).toBe(2000);
    expect(req.schemaName).toBe('PrBrief');
    expect(req.sessionId).toBe('acme/widgets#7:brief');
    expect(getLlmCalls).toEqual([[WS, 'risk_brief']]); // AC-28
    expect(store.upserts).toBe(1);
    expect(res.stale).toBe(false);
    expect(res.brief).toMatchObject({
      head_sha: 'sha-head',
      model: 'gpt-test',
      tokens_in: 100,
      tokens_out: 50,
      cost_usd: 0.001,
      generated_at: '2026-12-06T10:00:00.000Z',
    });
    // invented path never stored (grounding runs in the service)
    expect(res.brief!.review_focus).toHaveLength(1);
    expect(res.brief!.risks[0]!.file_refs).toEqual(['src/config.ts:11']);
    expect(generation()).toHaveLength(1);
  });

  it('logs exactly one generation line on success with all fields (AC-27)', async () => {
    const { svc } = build();
    const { log, entries, generation } = makeLog();
    await svc.generate(WS, PR, log);
    expect(entries).toHaveLength(1);
    const e = generation()[0]!;
    expect(e.level).toBe('info');
    expect(e.obj).toMatchObject({
      prId: PR,
      model: 'gpt-test',
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      attempts: 1,
      outcome: 'ok',
    });
    expect(typeof e.obj.durationMs).toBe('number');
    expect(JSON.stringify(e.obj)).not.toContain('CALLERSENTINEL');
  });

  it("logs costUsd 'unknown' and stores null when the adapter cost is null", async () => {
    const llm = fakeLlm(async () => ({
      data: OUTPUT,
      model: 'gpt-test',
      tokensIn: 5,
      tokensOut: 6,
      costUsd: null,
      raw: '',
      attempts: 2,
    }));
    const { svc } = build({ llm });
    const { log, generation } = makeLog();
    const res = await svc.generate(WS, PR, log);
    expect(res.brief!.cost_usd).toBeNull();
    expect(generation()[0]!.obj).toMatchObject({ costUsd: 'unknown', attempts: 2, outcome: 'ok' });
  });

  it('single-flight: two concurrent generates make one call and share the result (AC-36)', async () => {
    const { svc, structured, store } = build();
    const [a, b] = await Promise.all([svc.generate(WS, PR), svc.generate(WS, PR)]);
    expect(structured()).toHaveLength(1);
    expect(store.upserts).toBe(1);
    expect(a).toBe(b);
  });

  it('single-flight entry is cleared after a failure: the next call makes a new LLM call', async () => {
    let n = 0;
    const llm = fakeLlm(async () => {
      n++;
      if (n === 1) throw new ExternalServiceError('boom');
      return { data: OUTPUT, model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0.1, raw: '', attempts: 1 };
    });
    const { svc, store } = build({ llm });
    await expect(svc.generate(WS, PR)).rejects.toBeInstanceOf(ExternalServiceError);
    const res = await svc.generate(WS, PR);
    expect(llm.count).toBe(2);
    expect(res.brief).not.toBeNull();
    expect(store.upserts).toBe(1);
  });

  it('ConfigError is re-thrown naming Risk Brief, with zero calls, no upsert, one log line (AC-34)', async () => {
    const { svc, store, structured } = build({
      getLlm: async () => {
        throw new ConfigError('OPENAI_API_KEY is not configured');
      },
    });
    const { log, generation } = makeLog();
    const err = await svc.generate(WS, PR, log).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as ConfigError).message).toMatch(/^Risk Brief model/);
    expect(structured()).toHaveLength(0);
    expect(store.upserts).toBe(0);
    expect(generation()).toHaveLength(1);
    expect(generation()[0]!.obj).toMatchObject({ outcome: 'config_error', attempts: 0 });
  });

  it('unknown PR: NotFoundError before the model is resolved (AC-46)', async () => {
    const { svc, getLlmCalls, structured } = build({ store: new MemStore(null) });
    await expect(svc.generate(WS, PR)).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.generate('other-ws', PR)).rejects.toBeInstanceOf(NotFoundError);
    expect(getLlmCalls).toHaveLength(0);
    expect(structured()).toHaveLength(0);
  });

  it('LLM failure: no upsert, previous record untouched, one warn line with attempts (AC-25/35/38)', async () => {
    const llm = fakeLlm(async () => {
      throw Object.assign(new ExternalServiceError('schema failed'), { attempts: 3 });
    });
    const store = new MemStore();
    store.record = { ...(await build().svc.generate(WS, PR)).brief! , summary: 'OLD' };
    const { svc } = build({ store, llm });
    const { log, generation } = makeLog();
    await expect(svc.generate(WS, PR, log)).rejects.toBeInstanceOf(ExternalServiceError);
    expect(store.upserts).toBe(0);
    expect(store.record!.summary).toBe('OLD');
    expect(generation()).toHaveLength(1);
    expect(generation()[0]!.level).toBe('warn');
    expect(generation()[0]!.obj).toMatchObject({
      model: 'gpt-test',
      costUsd: 'unknown',
      attempts: 3,
      outcome: 'invalid_output',
    });
  });

  it('failure without an attempts count logs attempts null', async () => {
    const llm = fakeLlm(async () => {
      throw new Error('network');
    });
    const { svc } = build({ llm });
    const { log, generation } = makeLog();
    await expect(svc.generate(WS, PR, log)).rejects.toThrow('network');
    expect(generation()[0]!.obj).toMatchObject({ attempts: null, outcome: 'error' });
    expect('attempts' in generation()[0]!.obj).toBe(true);
  });

  it('timeout: no upsert, outcome timeout', async () => {
    const llm = fakeLlm(async () => {
      throw new TimeoutError(90_000);
    });
    const { svc, store } = build({ llm });
    const { log, generation } = makeLog();
    await expect(svc.generate(WS, PR, log)).rejects.toBeInstanceOf(TimeoutError);
    expect(store.upserts).toBe(0);
    expect(generation()[0]!.obj.outcome).toBe('timeout');
  });

  it('empty summary after the call: nothing stored, outcome invalid_output, attempts kept', async () => {
    const llm = fakeLlm(async () => ({
      data: { ...OUTPUT, summary: '   ' },
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
      costUsd: 0.1,
      raw: '',
      attempts: 2,
    }));
    const { svc, store } = build({ llm });
    const { log, generation } = makeLog();
    await expect(svc.generate(WS, PR, log)).rejects.toBeInstanceOf(ExternalServiceError);
    expect(store.upserts).toBe(0);
    expect(generation()[0]!.obj).toMatchObject({ outcome: 'invalid_output', attempts: 2, tokensIn: 1 });
  });
});

describe('BriefService inputs', () => {
  const inputsOf = async (s: Setup) => {
    const b = build(s);
    const res = await b.svc.generate(WS, PR);
    return { res, ...b, message: b.structured()[0] ? userMessage(b.structured()[0]!.req) : '' };
  };

  it('intent null -> intent missing (AC-7); intent reader throwing is tolerated too', async () => {
    const a = await inputsOf({ intent: { get: async () => null } });
    expect(a.res.brief!.inputs).toContainEqual({ input: 'intent', status: 'missing' });
    const b = await inputsOf({
      intent: {
        get: async () => {
          throw new Error('db down');
        },
      },
    });
    expect(b.res.brief!.inputs).toContainEqual({ input: 'intent', status: 'missing' });
  });

  it('blast degraded index_failed -> missing + reason, no caller facts in the message (AC-8)', async () => {
    const { res, message } = await inputsOf({
      blast: {
        get: async () => ({ ...okBlast, degraded: true, reason: 'index_failed' as const }),
      },
    });
    expect(res.brief!.inputs).toContainEqual({
      input: 'blast_radius',
      status: 'missing',
      reason: 'index_failed',
    });
    expect(message).not.toContain('src/server.ts');
    expect(message).not.toContain('CALLERSENTINEL');
  });

  it('blast reader throwing -> missing unavailable', async () => {
    const { res } = await inputsOf({
      blast: {
        get: async () => {
          throw new Error('x');
        },
      },
    });
    expect(res.brief!.inputs).toContainEqual({
      input: 'blast_radius',
      status: 'missing',
      reason: 'unavailable',
    });
  });

  it('blast index_partial -> partial, callers used (AC-9); a caller focus line is grounded', async () => {
    const llm = fakeLlm(async () => ({
      data: {
        ...OUTPUT,
        review_focus: [{ file: 'src/server.ts', line: 14, reason: 'caller' }],
      },
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
      costUsd: 0.1,
      raw: '',
      attempts: 1,
    }));
    const { res } = await inputsOf({
      llm,
      blast: { get: async () => ({ ...okBlast, degraded: true, reason: 'index_partial' as const }) },
    });
    expect(res.brief!.inputs).toContainEqual({
      input: 'blast_radius',
      status: 'partial',
      reason: 'index_partial',
    });
    expect(res.brief!.review_focus).toEqual([{ file: 'src/server.ts', line: 14, reason: 'caller' }]);
  });

  it('docs reader is called with maxTotalTokens 6000 and the repo id; none attached is reported (AC-29/31)', async () => {
    const { res, docsCalls } = await inputsOf({});
    expect(docsCalls).toEqual([{ workspaceId: WS, repoId: 'repo-1', maxTotalTokens: 6000 }]);
    expect(res.brief!.inputs).toContainEqual({
      input: 'documents',
      status: 'missing',
      reason: 'none_attached',
    });
  });

  it('docs: all no_clone -> missing no_clone; attached docs reach the prompt', async () => {
    const a = await inputsOf({
      docs: {
        resolveForWorkspace: async () => ({
          docs: [],
          skipped: [{ path: 'docs/a.md', reason: 'no_clone' }],
          attachedCount: 1,
        }),
      },
    });
    expect(a.res.brief!.inputs).toContainEqual({
      input: 'documents',
      status: 'missing',
      reason: 'no_clone',
    });
    const b = await inputsOf({
      docs: {
        resolveForWorkspace: async () => ({
          docs: [{ path: 'docs/a.md', content: 'DOCSENTINEL', tokens: 3, truncated: false }],
          skipped: [],
          attachedCount: 1,
        }),
      },
    });
    expect(b.message).toContain('DOCSENTINEL');
    expect(b.res.brief!.inputs.some((i) => i.input === 'documents')).toBe(false);
  });

  it('the user message carries file ranges but no patch body (AC-30)', async () => {
    const { message } = await inputsOf({});
    expect(message).toContain('src/config.ts');
    expect(message).toContain('11-13');
    expect(message).not.toContain(PATCH_SENTINEL);
  });
});

describe('BriefService.get', () => {
  it('returns null + not stale without any LLM call, stale when the head moved, 404 when unknown', async () => {
    const { svc, store, structured } = build();
    expect(await svc.get(WS, PR)).toEqual({ brief: null, stale: false });
    await svc.generate(WS, PR);
    expect((await svc.get(WS, PR)).stale).toBe(false);
    store.pull = { ...PULL, headSha: 'sha-new' };
    expect((await svc.get(WS, PR)).stale).toBe(true);
    expect(structured()).toHaveLength(1);
    await expect(svc.get('other', PR)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('an invalid stored row is ignored with a warn log', async () => {
    const store = new MemStore();
    store.get = async () => ({ record: null, invalid: true });
    const { svc } = build({ store });
    const { log, entries } = makeLog();
    expect(await svc.get(WS, PR, log)).toEqual({ brief: null, stale: false });
    expect(entries[0]!.level).toBe('warn');
  });
});
