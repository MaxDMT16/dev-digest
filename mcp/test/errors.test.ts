import { describe, expect, it } from 'vitest';
import { ToolError, errors } from '../src/domain/errors.js';

const catalogue: ToolError[] = [
  errors.apiUnreachable('http://127.0.0.1:3001'),
  errors.apiTimeout('http://127.0.0.1:3001', 'GET', '/repos', 15),
  errors.forbiddenHost('evil.test'),
  errors.repoNotFound('a/b', ['x/y']),
  errors.prNotFound(5, 'a/b'),
  errors.agentNotFound('Nope', ['Security Reviewer']),
  errors.agentAmbiguous('Sec', [
    { id: 'a1', name: 'Sec' },
    { id: 'a2', name: 'Sec' },
  ]),
  errors.noReview('a/b', 5),
  errors.runFailed('run1', 'Sec', 'no key'),
  errors.runMissing('run1'),
  errors.rateLimited(17),
  errors.apiValidation('validation_error', 'bad'),
  errors.apiServerError(500, 'internal_error', 'boom'),
  errors.contractMismatch('/repos'),
  errors.notImplemented('get_blast_radius'),
  errors.invalidArguments('repo: required'),
  errors.internal(),
];

describe('error catalogue', () => {
  it('covers every code once', () => {
    expect(new Set(catalogue.map((e) => e.code)).size).toBe(catalogue.length);
  });

  it.each(catalogue.map((e) => [e.code, e] as const))('%s names a next step', (_code, e) => {
    expect(e.next.length).toBeGreaterThan(5);
    expect(e.message.endsWith(e.next)).toBe(true);
    expect(e.message).not.toContain('\n');
  });

  it('matches the spec wording', () => {
    expect(errors.apiUnreachable('http://x').message).toBe(
      'DevDigest API not reachable at http://x. Start it with ./scripts/dev.sh in the DevDigest repo (or set DEVDIGEST_API_URL), then retry.',
    );
    expect(errors.agentNotFound('Z', ['A', 'B']).message).toBe("Agent 'Z' not found; call list_agents (available: A, B).");
    expect(errors.agentAmbiguous('S', [{ id: 'a1', name: 'S' }, { id: 'a2', name: 'S' }]).message).toBe(
      "Agent name 'S' matches 2 agents; pass one id: a1 (S), a2 (S).",
    );
    expect(errors.rateLimited(null).message).toBe(
      'DevDigest rate limit hit (10 review starts per minute). Retry in 60s.',
    );
    expect(errors.internal().message).toBe('Internal MCP error; see server stderr.');
    expect(errors.notImplemented('get_blast_radius').message).toBe(
      'get_blast_radius is not implemented yet (M4 homework). Use get_findings for review output meanwhile.',
    );
  });

  it('caps listed names and the run error', () => {
    const many = Array.from({ length: 30 }, (_, i) => `repo${i}`);
    expect(errors.repoNotFound('a/b', many).message).toContain('(30 total)');
    expect(errors.runFailed('r', 'A', 'x'.repeat(1000)).message.length).toBeLessThan(600);
  });
});
