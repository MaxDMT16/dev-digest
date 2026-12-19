import type { FastifyInstance } from 'fastify';
import type { Review, StructuredRequest, StructuredResult } from '@devdigest/shared';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/platform/config.js';
import { MockEmbedder, MockGitClient } from '../../src/adapters/mocks.js';
import * as t from '../../src/db/schema.js';
import type { PgFixture } from './pg.js';
import { ScriptedLLMProvider } from './scripted-llm.js';

type Db = PgFixture['handle']['db'];

/** One file, new side covers lines 10..13 (line 11 is the added one). */
export const DIFF_ONE = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

/** Two files, so `map-reduce` makes one model call per file. */
export const DIFF_TWO = `${DIFF_ONE}
diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -10,3 +10,4 @@
   a: 1,
+  b: 2,
   c: 3,`;

export interface FindingSpec {
  file?: string;
  line?: number;
  title?: string;
  severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
}

/** A Review fixture; severity is uppercase (server/INSIGHTS.md). */
export function reviewWith(findings: FindingSpec[], summary = 'ok'): Review {
  return {
    verdict: 'comment',
    summary,
    score: 80,
    findings: findings.map((f, i) => ({
      id: `f${i}`,
      severity: f.severity ?? 'WARNING',
      category: 'bug',
      title: f.title ?? 'Finding',
      file: f.file ?? 'src/config.ts',
      start_line: f.line ?? 11,
      end_line: f.line ?? 11,
      rationale: 'r',
      confidence: 0.9,
      kind: 'finding',
    })),
  } as Review;
}

/** The agent's own system prompt (an injection guard is appended, so match with `includes`). */
export function systemPromptOf(req: StructuredRequest<unknown>): string {
  const sys = req.messages.find((m) => m.role === 'system');
  return typeof sys?.content === 'string' ? sys.content : '';
}

/** Records the call on ARRIVAL, then waits for `release()` (GatedLLM records after the gate). */
export class ArrivalGatedLLM extends ScriptedLLMProvider {
  arrived = 0;
  private open!: () => void;
  private readonly gate = new Promise<void>((r) => {
    this.open = r;
  });
  release(): void {
    this.open();
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.arrived += 1;
    await this.gate;
    return super.completeStructured(req);
  }
}

export async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** App whose three provider keys all resolve to the same fake LLM; git returns `diff`. */
export async function makeApp(
  pg: PgFixture,
  llm: ScriptedLLMProvider,
  opts: { diff?: string; nodeEnv?: string } = {},
): Promise<FastifyInstance> {
  return buildApp({
    config: loadConfig({ ...process.env, NODE_ENV: opts.nodeEnv ?? 'test' } as NodeJS.ProcessEnv),
    db: pg.handle.db,
    overrides: {
      embedder: new MockEmbedder(),
      git: new MockGitClient({ diff: opts.diff ?? DIFF_ONE }),
      llm: { openai: llm, anthropic: llm, openrouter: llm },
    },
  });
}

let seq = 0;

/** A fresh repo + PR per call (server/INSIGHTS.md: per-test repo and PR). */
export async function setupPr(db: Db, workspaceId: string) {
  const name = `multi-${Date.now()}-${seq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 1,
      title: 'Multi-agent PR',
      author: 'dev',
      branch: 'feat/x',
      base: 'main',
      headSha: 'abc123',
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
    })
    .returning();
  return { repo: repo!, pr: pr! };
}

export async function insertAgent(
  db: Db,
  workspaceId: string,
  over: Partial<typeof t.agents.$inferInsert> & { name: string },
) {
  const [agent] = await db
    .insert(t.agents)
    .values({
      workspaceId,
      provider: 'openrouter',
      model: 'm-1',
      systemPrompt: `PROMPT-${over.name}`,
      ...over,
    })
    .returning();
  return agent!;
}

export interface RunSpec {
  agentId: string | null;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  /** ms after the multi-run's `ranAt` (default 0) */
  offsetMs?: number;
  durationMs?: number | null;
  costUsd?: number | null;
  error?: string | null;
  source?: 'local' | 'ci';
  score?: number | null;
}

/** Insert a multi_agent_runs row and its agent_runs rows directly (explicit timestamps). */
export async function insertMultiRun(
  db: Db,
  workspaceId: string,
  prId: string,
  ranAt: Date,
  runs: RunSpec[],
) {
  const [multi] = await db.insert(t.multiAgentRuns).values({ workspaceId, prId, ranAt }).returning();
  const runIds: string[] = [];
  for (const r of runs) {
    const [row] = await db
      .insert(t.agentRuns)
      .values({
        workspaceId,
        agentId: r.agentId,
        prId,
        ranAt: new Date(ranAt.getTime() + (r.offsetMs ?? 0)),
        provider: 'seed',
        model: 'seed',
        status: r.status,
        durationMs: r.durationMs ?? null,
        costUsd: r.costUsd ?? null,
        error: r.error ?? null,
        source: r.source ?? 'local',
        score: r.score ?? null,
        multiAgentRunId: multi!.id,
      })
      .returning();
    runIds.push(row!.id);
  }
  return { id: multi!.id, runIds };
}

/** Poll the detail until the derived status is `finished`. */
export async function waitMultiFinished(app: FastifyInstance, id: string, timeoutMs = 15_000) {
  let body: any;
  await waitFor(async () => {
    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${id}` });
    body = res.json();
    return res.statusCode === 200 && body.status === 'finished';
  }, timeoutMs);
  return body;
}
