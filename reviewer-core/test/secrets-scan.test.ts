import { describe, it, expect } from 'vitest';
import { scanSecrets, scanJsonSecrets, ENTROPY_THRESHOLD } from '../src/index.js';

// Fake credentials are assembled at runtime so no literal key sits in the repo.
const A = 'abcdefghij0123456789ABCDEFGHIJ0123456789'; // 40 chars
const fake = {
  openrouter: 'sk-' + 'or-v1-' + A,
  anthropic: 'sk-' + 'ant-' + A,
  github: 'ghp_' + A.slice(0, 36),
  githubPat: 'github_pat_' + A.slice(0, 30),
  aws: 'AKIA' + 'ABCDEFGH12345678',
  slack: 'xox' + 'b-123456789-abcdef',
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  entropy: 'q9Zx7LmP2vKd8RtW4nBcY6hJ',
};
const full = { mode: 'full' } as const;
const prefix = { mode: 'prefix_only' } as const;

describe('scanSecrets — prefix rules', () => {
  it.each([
    ['openrouter key', fake.openrouter, 'api_key_prefix'],
    ['anthropic key', fake.anthropic, 'api_key_prefix'],
    ['github token', fake.github, 'github_token'],
    ['github fine-grained pat', fake.githubPat, 'github_token'],
    ['aws access key', fake.aws, 'aws_access_key'],
    ['slack token', fake.slack, 'slack_token'],
    ['pem private key', fake.pem, 'private_key'],
  ])('flags %s with its kind and line', (_n, value, kind) => {
    // expected: the match is on line 3 and carries the right kind
    const res = scanSecrets(`a\nb\nvalue ${value} end\n`, full);
    expect(res).toEqual([{ line: 3, kind }]);
  });

  it('does not flag short or ordinary strings', () => {
    // expected: "sk-short" (<20 chars) and plain prose are clean
    expect(scanSecrets('sk-short and task-list-item-with-dashes-1234567890', full)).toEqual([]);
    expect(scanSecrets('ghp_tooShort', full)).toEqual([]);
  });

  it('never contains the matched value', () => {
    const text = [fake.openrouter, fake.github, fake.aws, fake.slack, fake.pem].join('\n');
    const json = JSON.stringify(scanSecrets(text, full));
    // expected: only kinds and line numbers are serialised
    for (const v of Object.values(fake)) expect(json).not.toContain(v);
    expect(json).not.toContain(A.slice(0, 12));
  });
});

describe('scanSecrets — high entropy assignment (full mode)', () => {
  it('flags a high-entropy value assigned to a secret-like name', () => {
    expect(ENTROPY_THRESHOLD).toBe(3.5);
    expect(scanSecrets(`client_secret = "${fake.entropy}"`, full)).toEqual([
      { line: 1, kind: 'high_entropy_assignment' },
    ]);
    expect(scanSecrets(`API_KEY: ${fake.entropy}`, full)).toHaveLength(1);
  });

  it('prefix_only ignores the entropy rule but still finds prefixes and PEM', () => {
    // expected: AC-123 runner bundle scan stays quiet on minified code
    expect(scanSecrets(`client_secret = "${fake.entropy}"`, prefix)).toEqual([]);
    expect(scanSecrets(fake.openrouter, prefix)).toHaveLength(1);
    expect(scanSecrets(fake.pem, prefix)).toHaveLength(1);
  });

  it('does not flag low-entropy values, short values, placeholders or secret references', () => {
    expect(scanSecrets('token = "aaaaaaaaaaaaaaaaaaaaaaaaaaaa"', full)).toEqual([]);
    expect(scanSecrets('token = "short1234"', full)).toEqual([]);
    expect(scanSecrets('api_key = "your-api-key-goes-here-123456"', full)).toEqual([]);
    expect(scanSecrets('OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}', full)).toEqual([]);
    expect(scanSecrets('const apiKey = process.env.OPENROUTER_API_KEY;', full)).toEqual([]);
  });

  it('does not flag names without a value assignment', () => {
    expect(scanSecrets('the secret is stored elsewhere', full)).toEqual([]);
  });
});

describe('scanJsonSecrets', () => {
  it('returns field paths, not values', () => {
    const value = {
      summary: 'fine',
      findings: [{ rationale: 'ok' }, { rationale: `leaked ${fake.github} here` }],
      nested: { deep: { key: fake.aws } },
    };
    const res = scanJsonSecrets(value);
    // expected: array indices and dotted keys form the path
    expect(res).toEqual([
      { path: 'findings[1].rationale', kind: 'github_token' },
      { path: 'nested.deep.key', kind: 'aws_access_key' },
    ]);
    const json = JSON.stringify(res);
    expect(json).not.toContain(fake.github);
    expect(json).not.toContain(fake.aws);
  });

  it('handles a root string, primitives and clean values', () => {
    expect(scanJsonSecrets(fake.aws)).toEqual([{ path: '$', kind: 'aws_access_key' }]);
    expect(scanJsonSecrets({ a: 1, b: null, c: true, d: ['x'] })).toEqual([]);
  });

  it('terminates on cyclic input', () => {
    const o: Record<string, unknown> = { a: 'x' };
    o.self = o;
    expect(scanJsonSecrets(o)).toEqual([]);
  });
});
