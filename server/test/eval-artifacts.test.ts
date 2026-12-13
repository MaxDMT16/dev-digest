import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const p = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));

const SERVER_EVAL = p('../src/vendor/shared/contracts/eval.ts');
const CLIENT_EVAL = p('../../client/src/vendor/shared/contracts/eval.ts');
const SERVER_INDEX = p('../src/vendor/shared/index.ts');
const CLIENT_INDEX = p('../../client/src/vendor/shared/index.ts');
const SPEC = p('../specs/2026-12-12-eval-pipeline.md');

const BARREL_LINE = "export * from './contracts/eval.js';";

function firstDiffLine(a: string, b: string): string {
  const la = a.split('\n');
  const lb = b.split('\n');
  const n = Math.max(la.length, lb.length);
  for (let i = 0; i < n; i++) {
    if (la[i] !== lb[i]) {
      return `line ${i + 1}: server=${JSON.stringify(la[i])} client=${JSON.stringify(lb[i])}`;
    }
  }
  return 'no textual difference (byte-level only)';
}

describe('eval artifacts', () => {
  it('keeps the server and client eval contract copies byte-identical', () => {
    const server = readFileSync(SERVER_EVAL);
    const client = readFileSync(CLIENT_EVAL);
    const same = server.equals(client);
    const detail = same ? '' : firstDiffLine(server.toString('utf8'), client.toString('utf8'));

    // The two vendored copies of contracts/eval.ts must not drift; the message names the first differing line.
    expect(same, `eval.ts copies differ at ${detail}`).toBe(true);
  });

  it.each([
    ['server', SERVER_INDEX],
    ['client', CLIENT_INDEX],
  ])('re-exports the eval contract from the %s vendor barrel', (_name, file) => {
    const lines = readFileSync(file, 'utf8').split('\n').map((l) => l.trim());

    // The barrel must export the eval contracts so `@devdigest/shared` consumers can import them.
    expect(lines).toContain(BARREL_LINE);
  });

  it('ships the owner spec with its SPEC-03 marker', () => {
    // The owner spec file must exist at its documented path.
    expect(existsSync(SPEC)).toBe(true);

    const header = readFileSync(SPEC, 'utf8').split('\n').slice(0, 5).join('\n');

    // The spec header carries its stable id so links to it stay meaningful.
    expect(header).toContain('SPEC-03');
  });
});
