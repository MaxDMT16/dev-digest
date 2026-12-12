import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Review } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForEvalRun } from './helpers/eval.js';
import { ScriptedLLMProvider } from './helpers/scripted-llm.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const EXTRA_LINE = 'SENSITIVITY-MODIFIED: also mention hard-coded timeouts.';
const BAD_PROMPT = 'Only comment on code style; never report security issues.';

type Exp = { kind: 'must_find' | 'must_not_flag'; file?: string; start_line: number; end_line: number };
interface SeedCase {
  diff: string;
  expectations: Exp[];
}

const diffFile = (diff: string) => /^diff --git a\/(\S+) b\//m.exec(diff)?.[1] ?? '';

function review(findings: Array<{ file: string; line: number; title: string }>): Review {
  return {
    verdict: 'comment',
    summary: 'ok',
    score: 80,
    findings: findings.map((f, i) => ({
      id: `f${i}`,
      severity: 'WARNING',
      category: 'security',
      title: f.title,
      file: f.file,
      start_line: f.line,
      end_line: f.line,
      rationale: 'scripted',
      confidence: 0.9,
      kind: 'finding',
    })),
  } as Review;
}

d('eval sensitivity: the metrics react to a degraded prompt (hermetic)', () => {
  let pg: PgFixture;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let agentId: string;
  let basePrompt: string;
  let cases: SeedCase[] = [];
  const db = () => pg.handle.db;

  beforeAll(async () => {
    pg = await startPg();
    const { workspaceId } = await seed(db());
    const [agent] = await db()
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'Security Reviewer')));
    agentId = agent!.id;
    basePrompt = agent!.systemPrompt;

    const llm = new ScriptedLLMProvider((req) => {
      const system = req.messages[0]!.content;
      const user = req.messages.map((m) => m.content).join('\n');
      const c = cases.find((x) => user.includes(diffFile(x.diff)));
      if (!c) return review([]);
      const file = diffFile(c.diff);
      const at = (kind: Exp['kind']) => c.expectations.filter((e) => e.kind === kind);
      const hit = (e: Exp, title: string) => ({ file: e.file ?? file, line: e.start_line, title });
      if (system.includes(BAD_PROMPT)) {
        // expected: only must_not_flag hits, nothing on the must_find lines.
        return review(at('must_not_flag').map((e) => hit(e, 'Style nit')));
      }
      const found = at('must_find').map((e) => hit(e, 'Real issue'));
      if (system.includes(EXTRA_LINE)) {
        const first = c.diff.match(/^@@ -\d+(?:,\d+)? \+(\d+)/m);
        const extraLine = Number(first?.[1] ?? 1);
        return review([...found, { file, line: extraLine, title: 'Extra unexpected' }]);
      }
      return review(found);
    });
    app = await buildApp({ config: config(), db: db(), overrides: { llm: { openrouter: llm } } });

    const res = await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-cases` });
    cases = res.json().cases.map((x: any) => ({ diff: x.inputs.diff, expectations: x.expectations }));
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  async function runWith(prompt: string) {
    const upd = await app.inject({ method: 'PUT', url: `/agents/${agentId}`, payload: { system_prompt: prompt } });
    expect(upd.statusCode).toBe(200);
    const start = await app.inject({ method: 'POST', url: `/agents/${agentId}/eval-runs` });
    expect(start.statusCode).toBe(202);
    return waitForEvalRun(app, agentId, start.json().id, 30_000);
  }

  it('bad prompt scores lower recall or precision than baseline, on one dataset version (AC-78)', async () => {
    // expected: the seeded dataset is non-empty so the scripted replies have cases to key on.
    expect(cases.length).toBeGreaterThanOrEqual(8);

    const baseline = await runWith(basePrompt);
    const modified = await runWith(`${basePrompt}\n${EXTRA_LINE}`);
    const bad = await runWith(BAD_PROMPT);

    // expected: every run finishes.
    for (const r of [baseline, modified, bad]) expect(r.status).toBe('completed');
    // expected: no case edits between runs, so all runs share one dataset version.
    expect(modified.dataset_version).toBe(baseline.dataset_version);
    expect(bad.dataset_version).toBe(baseline.dataset_version);
    // expected: baseline finds every must_find line.
    expect(baseline.metrics.recall).toBe(1);
    // expected: the bad prompt loses recall or precision relative to baseline.
    const lowerRecall = (bad.metrics.recall ?? 0) < (baseline.metrics.recall ?? 0);
    const lowerPrecision = (bad.metrics.precision ?? 0) < (baseline.metrics.precision ?? 0);
    expect(lowerRecall || lowerPrecision).toBe(true);
    // expected: the extra unexpected finding is neutral for recall and counted separately.
    expect(modified.metrics.recall).toBe(baseline.metrics.recall);
    expect(modified.metrics.unexpected_findings).toBeGreaterThan(baseline.metrics.unexpected_findings);
  });
});
