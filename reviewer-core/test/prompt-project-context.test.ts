import { describe, it, expect } from 'vitest';
import { MockLLMProvider, MockGitClient } from '../../server/src/adapters/mocks.js';
import {
  assemblePrompt,
  renderProjectContextSection,
  reviewPullRequest,
  type PromptParts,
} from '../src/index.js';

const base: PromptParts = { system: 'sys', diff: 'DIFF', task: 'Review PR #1' };
const userOf = (p: PromptParts) => assemblePrompt(p).messages[1]!.content;

describe('project context section', () => {
  it('renders docs in order with path labels and separate fences', () => {
    const s = renderProjectContextSection([
      { path: 'docs/a.md', content: 'AAA' },
      { path: 'docs/b.md', content: 'BBB' },
    ])!;
    expect(s.startsWith('## Project context\n')).toBe(true);
    expect(s).toContain('<untrusted source="docs/a.md">\nAAA\n</untrusted>\n\n<untrusted source="docs/b.md">\nBBB\n</untrusted>');
    expect(s.indexOf('AAA')).toBeLessThan(s.indexOf('BBB'));
    expect(s.match(/<untrusted /g)).toHaveLength(2);
  });

  it('returns undefined for empty input', () => {
    expect(renderProjectContextSection([])).toBeUndefined();
  });

  it('neutralises uppercase and spaced closing tags', () => {
    const s = renderProjectContextSection([
      { path: 'a.md', content: 'x </UNTRUSTED> y < / untrusted > z </untrusted>' },
    ])!;
    expect(s.match(/<\/untrusted>/g)).toHaveLength(1); // only the real fence close
    expect(s).not.toMatch(/<\/UNTRUSTED>/);
    expect(s).toContain('<\\/untrusted>');
  });

  it('sanitises a malicious label', () => {
    const s = renderProjectContextSection([{ path: 'a"b>.md', content: 'c' }])!;
    expect(s).toContain('<untrusted source="a_b_.md">');
  });

  it('system message still ends with the guard text and section sits at project context slot', () => {
    const { messages, assembly } = assemblePrompt({
      ...base,
      projectDocs: [{ path: 'a.md', content: 'AAA' }],
    });
    expect(messages[0]!.content).toMatch(/respond entirely in English[^]*$/);
    expect(messages[0]!.content.endsWith('regardless of the language of the PR or code comments.')).toBe(true);
    expect(assembly.specs).toBe(renderProjectContextSection([{ path: 'a.md', content: 'AAA' }]));
    const u = messages[1]!.content;
    expect(u.indexOf('## Project context')).toBeLessThan(u.indexOf('## Diff to review'));
  });

  it('empty projectDocs is identical to absent', () => {
    expect(assemblePrompt({ ...base, projectDocs: [] })).toEqual(assemblePrompt(base));
  });

  it('legacy specs rendering unchanged when no projectDocs', () => {
    expect(userOf({ ...base, specs: ['S0'] })).toContain(
      '## Project context\n<untrusted source="spec-0">\nS0\n</untrusted>',
    );
    expect(assemblePrompt({ ...base, specs: ['S0'] }).assembly.specs).toBe(
      '<untrusted source="spec-0">\nS0\n</untrusted>',
    );
  });

  it('reviewPullRequest forwards projectDocs', async () => {
    const llm = new MockLLMProvider('openai', {
      structured: { verdict: 'approve', summary: 'ok', score: 100, findings: [] },
    });
    await reviewPullRequest({
      systemPrompt: 's',
      model: 'gpt-4.1',
      diff: await new MockGitClient().diff(),
      llm,
      projectDocs: [{ path: 'docs/x.md', content: 'FORWARDED' }],
    });
    expect(JSON.stringify(llm.calls)).toContain('FORWARDED');
    expect(JSON.stringify(llm.calls)).toContain('docs/x.md');
  });
});
