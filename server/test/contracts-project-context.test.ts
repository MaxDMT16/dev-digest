import { describe, expect, it } from 'vitest';
import {
  ProjectContextTrace,
  ProjectDocContent,
  RunTrace,
  SetContextAttachmentsBody,
} from '@devdigest/shared';

const baseTrace = {
  config: { agent: 'a', model: 'm' },
  stats: { duration_ms: 0, tokens_in: 0, tokens_out: 0, findings: 0, grounding: '' },
  prompt_assembly: { system: '', user: '' },
  tool_calls: [],
  raw_output: '',
  memory_pulled: [],
  specs_read: [],
  log: [],
};

describe('project-context contracts', () => {
  it('RunTrace without project_context parses; with it parses', () => {
    const without = RunTrace.safeParse(baseTrace);
    const withPc = RunTrace.safeParse({
      ...baseTrace,
      project_context: {
        included: [{ path: 'docs/a.md', tokens: 3, truncated: false }],
        skipped: [{ path: 'docs/b.md', reason: 'missing' }],
      },
    });
    expect(without.success).toBe(true);
    expect(withPc.success).toBe(true);
    expect(withPc.success && withPc.data.project_context?.included).toHaveLength(1);
  });

  it('rejects an unknown skip reason', () => {
    const r = ProjectContextTrace.safeParse({
      included: [],
      skipped: [{ path: 'a.md', reason: 'nope' }],
    });
    expect(r.success).toBe(false);
  });

  it('ProjectDocContent discriminates on status', () => {
    expect(ProjectDocContent.safeParse({ status: 'ok', path: 'a', content: 'x', size_bytes: 1 }).success).toBe(true);
    expect(ProjectDocContent.safeParse({ status: 'too_large', path: 'a', size_bytes: 9 }).success).toBe(true);
    expect(ProjectDocContent.safeParse({ status: 'missing', path: 'a' }).success).toBe(true);
    expect(ProjectDocContent.safeParse({ status: 'ok', path: 'a' }).success).toBe(false);
    expect(ProjectDocContent.safeParse({ status: 'weird', path: 'a' }).success).toBe(false);
  });

  it('SetContextAttachmentsBody enforces limits', () => {
    expect(SetContextAttachmentsBody.safeParse({ paths: ['a.md'] }).success).toBe(true);
    expect(SetContextAttachmentsBody.safeParse({ paths: Array.from({ length: 101 }, (_, i) => `${i}.md`) }).success).toBe(false);
    expect(SetContextAttachmentsBody.safeParse({ paths: ['x'.repeat(513)] }).success).toBe(false);
    expect(SetContextAttachmentsBody.safeParse({ paths: [''] }).success).toBe(false);
  });
});
