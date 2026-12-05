import { describe, expect, it } from 'vitest';
import { ToolError } from '../src/domain/errors.js';
import { resolveAgent, resolvePull, resolveRepo } from '../src/domain/resolve.js';
import { makeAgent, makePull, makeRepo } from './helpers/builders.js';

function thrown(fn: () => unknown): ToolError {
  try {
    fn();
  } catch (e) {
    if (e instanceof ToolError) return e;
    throw e;
  }
  throw new Error('expected throw');
}

describe('resolveRepo', () => {
  const repos = [makeRepo({ id: 'r1', fullName: 'Acme/Payments' }), makeRepo({ id: 'r2', fullName: 'acme/payments' })];
  it('prefers the exact-case match', () => {
    expect(resolveRepo(repos, 'acme/payments').id).toBe('r2');
    expect(resolveRepo(repos, 'Acme/Payments').id).toBe('r1');
  });
  it('matches case-insensitively', () => {
    expect(resolveRepo([repos[0]!], 'ACME/payments').id).toBe('r1');
  });
  it('lists known repos when missing', () => {
    const e = thrown(() => resolveRepo(repos, 'x/y'));
    expect(e.code).toBe('repo_not_found');
    expect(e.message).toContain('Acme/Payments, acme/payments');
  });
});

describe('resolvePull', () => {
  it('finds by number', () => {
    expect(resolvePull([makePull({ id: 'p1', number: 1 }), makePull({ id: 'p2', number: 2 })], 'a/b', 2).id).toBe('p2');
  });
  it('throws pr_not_found', () => {
    const e = thrown(() => resolvePull([], 'a/b', 9));
    expect(e.code).toBe('pr_not_found');
    expect(e.message).toContain('#9');
  });
});

describe('resolveAgent', () => {
  const agents = [
    makeAgent({ id: 'a1', name: 'Security Reviewer' }),
    makeAgent({ id: 'a2', name: 'Test Quality' }),
    makeAgent({ id: 'a3', name: 'dup' }),
    makeAgent({ id: 'a4', name: 'Dup' }),
  ];
  it('matches by id', () => expect(resolveAgent(agents, 'a2').name).toBe('Test Quality'));
  it('matches by case-insensitive name', () => expect(resolveAgent(agents, 'security reviewer').id).toBe('a1'));
  it('is ambiguous when several names match, listing ids', () => {
    const e = thrown(() => resolveAgent(agents, 'DUP'));
    expect(e.code).toBe('agent_ambiguous');
    expect(e.message).toContain('a3 (dup), a4 (Dup)');
  });
  it('id wins over a name collision', () => expect(resolveAgent(agents, 'a3').id).toBe('a3'));
  it('lists available names when missing', () => {
    const e = thrown(() => resolveAgent(agents, 'nope'));
    expect(e.code).toBe('agent_not_found');
    expect(e.message).toContain('Security Reviewer, Test Quality, dup, Dup');
  });
});
