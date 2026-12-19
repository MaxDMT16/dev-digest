import type { FastifyInstance } from 'fastify';
import type { Review, StructuredRequest, StructuredResult } from '@devdigest/shared';
import { ScriptedLLMProvider } from './scripted-llm.js';

/** Polls GET /agents/:id/eval-runs/:runId until the run is no longer `running`. */
export async function waitForEvalRun(
  app: FastifyInstance,
  agentId: string,
  runId: string,
  timeoutMs = 10_000,
): Promise<any> {
  const start = Date.now();
  for (;;) {
    const res = await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-runs/${runId}` });
    const body = res.json();
    if (res.statusCode !== 200 || body.status !== 'running') return body;
    if (Date.now() - start > timeoutMs) throw new Error(`eval run ${runId} still running after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** A diff for `file` whose new side covers lines 10..13. */
export const diffFor = (file: string): string =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -10,3 +10,4 @@\n a\n+b\n c\n d`;

export function reviewOf(
  findings: Array<{ file: string; line: number; title?: string }>,
): Review {
  return {
    verdict: 'comment',
    summary: 'ok',
    score: 80,
    findings: findings.map((f, i) => ({
      id: `f${i}`,
      severity: 'WARNING',
      category: 'bug',
      title: f.title ?? 'Finding',
      file: f.file,
      start_line: f.line,
      end_line: f.line,
      rationale: 'r',
      confidence: 0.9,
      kind: 'finding',
    })),
  } as Review;
}

/** Scripted provider whose calls wait until `release()` is called. */
export class GatedLLM extends ScriptedLLMProvider {
  private open!: () => void;
  private readonly gate = new Promise<void>((r) => {
    this.open = r;
  });
  release(): void {
    this.open();
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    await this.gate;
    return super.completeStructured(req);
  }
}

export const caseBody = (
  name: string,
  file = 'src/a.ts',
  expectations: unknown[] = [{ kind: 'must_find', file, start_line: 11, end_line: 11 }],
  extra: Record<string, unknown> = {},
) => ({
  name,
  inputs: { diff: diffFor(file), files: [], pr_title: 'PR', pr_description: 'desc' },
  expectations,
  ...extra,
});

export async function createAgent(
  app: FastifyInstance,
  name: string,
  over: Record<string, unknown> = {},
): Promise<{ id: string; version: number }> {
  const res = await app.inject({
    method: 'POST',
    url: '/agents',
    payload: { name, provider: 'openrouter', model: 'm-1', system_prompt: 'Review.', ...over },
  });
  if (res.statusCode !== 201) throw new Error(`createAgent failed: ${res.body}`);
  return res.json();
}

export async function addCase(
  app: FastifyInstance,
  agentId: string,
  body: ReturnType<typeof caseBody>,
): Promise<any> {
  const res = await app.inject({ method: 'POST', url: `/agents/${agentId}/eval-cases`, payload: body });
  if (res.statusCode !== 201) throw new Error(`addCase failed: ${res.body}`);
  return res.json();
}
