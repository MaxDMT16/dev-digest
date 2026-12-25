import { describe, it, expect, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { main } from './index.js';
import { runCi } from './run.js';
import {
  FIXTURE_DIFF_RAW,
  GITHUB_TOKEN_VALUE,
  GROUNDED_PLUS_HALLUCINATED,
  OPENROUTER_KEY,
  makeStubLlm,
  makeWorkspace,
  type Workspace,
} from './testing.js';

describe('main (CLI wiring)', () => {
  let ws: Workspace;
  afterEach(() => ws.cleanup());

  function capture() {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, log: (l: string) => out.push(l), logError: (l: string) => err.push(l) };
  }

  it('with no env prints "[agent-runner] FAILED: ..." and returns 1 (never a silent no-op)', async () => {
    ws = makeWorkspace();
    const c = capture();
    const code = await main({}, { log: c.log, logError: c.logError });
    expect(code).toBe(1);
    expect(c.err).toHaveLength(1);
    expect(c.err[0]).toMatch(/^\[agent-runner\] FAILED: /);
  });

  it('AC-105: an empty key logs "OPENROUTER_API_KEY is not set" and never builds the provider', async () => {
    ws = makeWorkspace();
    const c = capture();
    let built = 0;
    const code = await main(
      {
        ...ws.env,
        OPENROUTER_API_KEY: '',
        DEVDIGEST_DIR: ws.dir,
        DEVDIGEST_RESULT_PATH: ws.resultPath,
      },
      {
        ...c,
        readBundle: () => 'bytes',
        createLlm: () => {
          built++;
          return makeStubLlm(GROUNDED_PLUS_HALLUCINATED).llm;
        },
      },
    );
    expect(code).toBe(1);
    expect(built).toBe(0);
    expect(c.err.join('\n')).toContain('OPENROUTER_API_KEY is not set');
    expect(existsSync(ws.resultPath)).toBe(false);
  });

  it('AC-27: env values (key, token) never appear in any log line, on failure or success', async () => {
    ws = makeWorkspace();
    const c = capture();
    const env = { ...ws.env, DEVDIGEST_DIR: ws.dir, DEVDIGEST_RESULT_PATH: ws.resultPath, DEVDIGEST_POST_AS: 'none' };
    // Failure path: bad slug.
    await main({ ...env, DEVDIGEST_AGENT: '../x' }, { ...c, readBundle: () => 'b' });
    // Success path.
    const code = await main(env, {
      ...c,
      readBundle: () => 'b',
      createLlm: () => makeStubLlm(GROUNDED_PLUS_HALLUCINATED).llm,
      runCiImpl: (d) => runCi({ ...d, fetchDiff: async () => FIXTURE_DIFF_RAW }),
    });
    const all = [...c.out, ...c.err].join('\n');
    expect(all).not.toContain(OPENROUTER_KEY);
    expect(all).not.toContain(GITHUB_TOKEN_VALUE);
    expect(code).toBe(1); // the grounded CRITICAL trips the default gate; the point is the logs
  });
});
