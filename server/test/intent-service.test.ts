import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrIntentRecord, type RepoRef } from '@devdigest/shared';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { IntentService, type IntentServiceDeps } from '../src/modules/intent/service.js';
import type { IntentPullContext, PrIntentUpsert } from '../src/modules/intent/repository.js';
import type { Logger } from '../src/modules/reviews/run-executor.js';
import { readContainedFile } from '../src/platform/contained-read.js';
import { NotFoundError } from '../src/platform/errors.js';

const WS = 'ws-1';
const PR_ID = 'pr-1';
const BODY_SENTINEL = 'BODYSENTINEL-xyz';
const ISSUE_SENTINEL = 'ISSUESENTINEL-xyz';
const DOC_SENTINEL = 'DOCSENTINEL-xyz';
const SECRET = 'SECRETSENTINEL-xyz';

/** In-memory stand-in for IntentRepository (one PR). */
class MemRepo {
  row: PrIntentRecord | null = null;
  upserts = 0;
  constructor(public ctx: IntentPullContext | null) {}
  async pullInWorkspace(workspaceId: string, prId: string) {
    return this.ctx !== null && workspaceId === WS && prId === PR_ID;
  }
  async getPullContext(workspaceId: string, prId: string) {
    return this.ctx && workspaceId === WS && prId === PR_ID ? this.ctx : null;
  }
  async get() {
    return this.row;
  }
  async upsert(prId: string, r: PrIntentUpsert): Promise<PrIntentRecord> {
    this.upserts++;
    this.row = { ...r, pr_id: prId, derived_at: new Date().toISOString() };
    return this.row;
  }
}

function makeCtx(body: string, files: IntentPullContext['files'] = []): IntentPullContext {
  return {
    pull: { number: 42, title: 'Add limiter', branch: 'feat/limiter', base: 'main', headSha: 'sha-head', body },
    repo: { owner: 'acme', name: 'widgets', fullName: 'acme/widgets' },
    files: files.length ? files : [{ path: 'src/a.ts', patch: null }],
    commits: [{ message: 'feat: add limiter\n\nlong' }],
  };
}

const OUTPUT = {
  intent: 'Stop unauthenticated clients from exhausting the API.',
  in_scope: ['Add limiter'],
  out_of_scope: [],
  risk_areas: ['auth surface'],
  confidence: 'high',
};

type LogEntry = { level: string; obj: unknown; msg?: string };
function spyLogger() {
  const entries: LogEntry[] = [];
  const mk = (level: string) => (obj: unknown, msg?: string) => {
    entries.push({ level, obj, ...(msg !== undefined ? { msg } : {}) });
  };
  const log: Logger = { info: mk('info'), warn: mk('warn'), error: mk('error'), debug: mk('debug') };
  return { log, entries, dump: () => JSON.stringify(entries) };
}

class GatedLLM extends MockLLMProvider {
  release!: () => void;
  private gate = new Promise<void>((r) => (this.release = r));
  override async completeStructured<T>(req: Parameters<MockLLMProvider['completeStructured']>[0]) {
    await this.gate;
    return super.completeStructured(req as never) as Promise<never>;
  }
}

describe('IntentService', () => {
  let cloneDir: string;
  let outsideDir: string;

  beforeAll(async () => {
    cloneDir = await mkdtemp(join(tmpdir(), 'intent-clone-'));
    outsideDir = await mkdtemp(join(tmpdir(), 'intent-outside-'));
    await mkdir(join(cloneDir, 'docs'), { recursive: true });
    await writeFile(join(cloneDir, 'docs', 'plan.md'), `# Plan\n${DOC_SENTINEL}`, 'utf8');
    await writeFile(join(cloneDir, 'docs', 'empty.md'), '  \n\n', 'utf8');
    await writeFile(join(outsideDir, 'secret.md'), SECRET, 'utf8');
    await symlink(join(outsideDir, 'secret.md'), join(cloneDir, 'docs', 'leak.md'));
  });
  afterAll(async () => {
    await rm(cloneDir, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  });

  function setup(
    body: string,
    opts: {
      output?: unknown;
      github?: MockGitHubClient;
      llm?: MockLLMProvider;
      files?: IntentPullContext['files'];
      llmFails?: boolean;
    } = {},
  ) {
    const repo = new MemRepo(makeCtx(body, opts.files));
    const llm =
      opts.llm ??
      new MockLLMProvider('openai', {
        structuredBySchema: { IntentClassification: opts.output ?? OUTPUT },
      });
    const github = opts.github ?? new MockGitHubClient();
    const deps: IntentServiceDeps = {
      repository: repo,
      getGitHub: async () => github,
      getLlmForFeature: async () => ({ llm, model: 'test/model', provider: 'openrouter' }),
      git: { clonePathFor: (_r: RepoRef) => cloneDir },
      readDoc: readContainedFile,
    };
    return { service: new IntentService(deps), repo, llm, github };
  }
  const llmCalls = (llm: MockLLMProvider) => llm.calls.filter((c) => c.method === 'completeStructured');

  it('derives, persists metadata and head sha, and passes sessionId', async () => {
    const { service, repo, llm } = setup('Plain short body');
    const rec = await service.derive(WS, PR_ID, {});
    expect(rec.intent).toBe(OUTPUT.intent);
    expect(rec.model).toBe('test/model');
    expect(rec.tokens_in).toBe(100);
    expect(rec.tokens_out).toBe(50);
    expect(rec.cost_usd).toBe(0.001);
    expect(rec.head_sha).toBe('sha-head');
    expect(repo.upserts).toBe(1);
    const req = llmCalls(llm)[0]!.req as { schemaName: string; sessionId: string };
    expect(req.schemaName).toBe('IntentClassification');
    expect(req.sessionId).toBe('acme/widgets#42:intent');
  });

  it('reuses the stored row without an LLM call unless forced', async () => {
    const { service, repo, llm } = setup('Plain short body');
    await service.derive(WS, PR_ID, {});
    await service.derive(WS, PR_ID, {});
    expect(llmCalls(llm)).toHaveLength(1);
    await service.derive(WS, PR_ID, { force: true });
    expect(llmCalls(llm)).toHaveLength(2);
    expect(repo.upserts).toBe(2);
  });

  it('joins concurrent derivations into one LLM call, including forced ones', async () => {
    const llm = new GatedLLM('openai', { structuredBySchema: { IntentClassification: OUTPUT } });
    const { service } = setup('Plain short body', { llm });
    const a = service.derive(WS, PR_ID, { force: true });
    const b = service.derive(WS, PR_ID, { force: true });
    await new Promise((r) => setTimeout(r, 10));
    llm.release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toBe(rb);
    expect(llmCalls(llm)).toHaveLength(1);
  });

  it('takes the lower of the server ceiling and the model confidence', async () => {
    // Thin input: ceiling low, model says high.
    const thin = setup('Short');
    expect((await thin.service.derive(WS, PR_ID, {})).confidence).toBe('low');
    // Rich input (substantive body + issue): ceiling high, model says low.
    const body = `${'The public API has no request limits and one client can exhaust the pool. '.repeat(2)}Closes #5`;
    const rich = setup(body, { output: { ...OUTPUT, confidence: 'low' } });
    expect((await rich.service.derive(WS, PR_ID, {})).confidence).toBe('low');
    const rich2 = setup(body);
    expect((await rich2.service.derive(WS, PR_ID, {})).confidence).toBe('high');
  });

  it('marks the issue unfetched when GitHub fails, but still succeeds', async () => {
    class FailingGitHub extends MockGitHubClient {
      override async getIssue(): Promise<never> {
        throw new Error('offline https://api.github.com/secret-url');
      }
    }
    const spy = spyLogger();
    const { service } = setup('Closes #5', { github: new FailingGitHub() });
    const rec = await service.derive(WS, PR_ID, {}, spy.log);
    expect(rec.sources).toContainEqual({ kind: 'issue', ref: '#5', status: 'unfetched' });
    expect(spy.entries.some((e) => e.level === 'warn')).toBe(true);
    expect(spy.dump()).not.toContain('secret-url');
  });

  it('clamps over-long output and logs a warning', async () => {
    const spy = spyLogger();
    const output = {
      intent: 'I'.repeat(900),
      in_scope: Array.from({ length: 12 }, (_, i) => `${i}`.padEnd(300, 's')),
      out_of_scope: ['  ', 'real'],
      risk_areas: Array.from({ length: 9 }, () => 'r'.repeat(80)),
      confidence: 'low',
    };
    const { service } = setup('x', { output });
    const rec = await service.derive(WS, PR_ID, {}, spy.log);
    expect(rec.intent).toHaveLength(500);
    expect(rec.in_scope).toHaveLength(8);
    expect(rec.in_scope.every((s) => s.length === 200)).toBe(true);
    expect(rec.out_of_scope).toEqual(['real']);
    expect(rec.risk_areas).toHaveLength(6);
    expect(rec.risk_areas.every((s) => s.length === 40)).toBe(true);
    expect(spy.entries.some((e) => e.level === 'warn' && e.msg === 'intent: model output clamped')).toBe(true);
  });

  it('keeps the stored row untouched when the LLM fails', async () => {
    const { service, repo } = setup('x');
    const first = await service.derive(WS, PR_ID, {});
    const failing = new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: { bad: true } } });
    const s2 = new IntentService({
      repository: repo,
      getGitHub: async () => new MockGitHubClient(),
      getLlmForFeature: async () => ({ llm: failing, model: 'm', provider: 'openrouter' }),
      git: { clonePathFor: () => cloneDir },
      readDoc: readContainedFile,
    });
    const spy = spyLogger();
    await expect(s2.derive(WS, PR_ID, { force: true }, spy.log)).rejects.toThrow();
    expect(repo.row).toBe(first);
    expect(repo.upserts).toBe(1);
    expect(spy.entries.some((e) => e.level === 'error' && e.msg === 'intent: derivation failed')).toBe(true);
    // the in-flight entry is released: a later derive can run again
    await expect(s2.derive(WS, PR_ID, { force: true })).rejects.toThrow();
  });

  it('throws NotFoundError for a PR outside the workspace', async () => {
    const { service } = setup('x');
    await expect(service.derive('other-ws', PR_ID, {})).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.get('other-ws', PR_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(await service.get(WS, PR_ID)).toBeNull();
  });

  it('puts a doc from the clone inside an <untrusted source="doc:..."> block', async () => {
    const { service, llm } = setup('Design in docs/plan.md');
    const rec = await service.derive(WS, PR_ID, {});
    const msgs = (llmCalls(llm)[0]!.req as { messages: { role: string; content: string }[] }).messages;
    const user = msgs.find((m) => m.role === 'user')!.content;
    expect(user).toMatch(/<untrusted source="doc:docs\/plan\.md">\n# Plan\n[^]*DOCSENTINEL-xyz\n<\/untrusted>/);
    expect(rec.sources).toContainEqual({ kind: 'doc', ref: 'docs/plan.md', status: 'used' });
  });

  it('refuses a symlink escaping the clone and marks the doc missing', async () => {
    const { service, llm } = setup('See docs/leak.md');
    const rec = await service.derive(WS, PR_ID, {});
    const user = JSON.stringify(llmCalls(llm)[0]!.req);
    expect(user).not.toContain(SECRET);
    expect(rec.sources).toContainEqual({ kind: 'doc', ref: 'docs/leak.md', status: 'missing' });
  });

  it('falls back to the added-file patch when the doc is not in the clone', async () => {
    const files = [
      { path: 'docs/new.md', patch: `@@ -0,0 +1,2 @@\n+# New\n+${DOC_SENTINEL}` },
    ];
    const { service, llm } = setup('Spec: docs/new.md', { files });
    const rec = await service.derive(WS, PR_ID, {});
    expect(JSON.stringify(llmCalls(llm)[0]!.req)).toContain(DOC_SENTINEL);
    expect(rec.sources).toContainEqual({ kind: 'doc', ref: 'docs/new.md', status: 'used' });
  });

  it('treats an empty doc as missing so it cannot raise the confidence ceiling', async () => {
    // Thin body + empty doc: ceiling stays low, model says high.
    const { service } = setup('See docs/empty.md');
    const rec = await service.derive(WS, PR_ID, {});
    expect(rec.sources).toContainEqual({ kind: 'doc', ref: 'docs/empty.md', status: 'missing' });
    expect(rec.confidence).toBe('low');
  });

  it('ignores a 400-char doc path: derivation succeeds and every stored ref fits the contract', async () => {
    const longPath = `${'d/'.repeat(200)}x.md`;
    const { service, repo } = setup(`See [plan](${longPath})`);
    const rec = await service.derive(WS, PR_ID, {});
    expect(rec.sources.some((s) => s.kind === 'doc')).toBe(false);
    expect(repo.row!.sources.every((s) => s.ref.length <= 300)).toBe(true);
    expect(() => PrIntentRecord.parse(rec)).not.toThrow();
  });

  it('never fetches external URLs and logs hosts only', async () => {
    const spy = spyLogger();
    let issueCalls = 0;
    class CountingGitHub extends MockGitHubClient {
      override async getIssue(r: RepoRef, n: number) {
        issueCalls++;
        return super.getIssue(r, n);
      }
    }
    const { service, llm } = setup('Context: https://wiki.example.com/private/page?token=TOK123', {
      github: new CountingGitHub(),
    });
    const rec = await service.derive(WS, PR_ID, {}, spy.log);
    expect(issueCalls).toBe(0);
    expect(rec.sources).toContainEqual({ kind: 'external', ref: 'wiki.example.com', status: 'unfetched' });
    expect(spy.dump()).toContain('wiki.example.com');
    expect(spy.dump()).not.toContain('TOK123');
    expect(spy.dump()).not.toContain('private/page');
    // the host reaches the classifier as a plain trusted line
    const sent = JSON.stringify(llmCalls(llm)[0]!.req);
    expect(sent).toContain('(hosts only): wiki.example.com.');
  });

  it('never logs the body, issue text, doc text or raw model output', async () => {
    class SentinelGitHub extends MockGitHubClient {
      override async getIssue(_r: RepoRef, n: number) {
        return { number: n, title: 'T', body: ISSUE_SENTINEL, state: 'open' };
      }
    }
    const spy = spyLogger();
    const body = `${BODY_SENTINEL} Closes #5 see docs/plan.md and docs/missing.md`;
    const { service } = setup(body, {
      github: new SentinelGitHub(),
      output: { ...OUTPUT, intent: 'RAWOUTSENTINEL', confidence: 'low' },
    });
    await service.derive(WS, PR_ID, { force: true }, spy.log);
    await service.derive(WS, PR_ID, {}, spy.log);
    const dump = spy.dump();
    for (const s of [BODY_SENTINEL, ISSUE_SENTINEL, DOC_SENTINEL, 'RAWOUTSENTINEL']) {
      expect(dump).not.toContain(s);
    }
    const derived = spy.entries.find((e) => e.msg === 'intent: derived')!.obj as Record<string, unknown>;
    expect(derived).toMatchObject({
      prId: PR_ID,
      provider: 'openrouter',
      model: 'test/model',
      tokensIn: 100,
      confidence: 'low',
      ceiling: 'medium',
      modelConfidence: 'low',
      force: true,
    });
    expect(spy.entries.some((e) => e.msg === 'intent: reused stored')).toBe(true);
  });

  it('keeps unknown cost as null', async () => {
    const llm = new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: OUTPUT } });
    const orig = llm.completeStructured.bind(llm);
    llm.completeStructured = (async (req: never) => ({ ...(await orig(req)), costUsd: null })) as never;
    const { service } = setup('x', { llm });
    expect((await service.derive(WS, PR_ID, {})).cost_usd).toBeNull();
  });
});
