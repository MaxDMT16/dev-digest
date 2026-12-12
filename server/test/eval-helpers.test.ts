/**
 * Pure eval helpers (modules/eval/helpers.ts): draft from a finding (AC-3, AC-4,
 * AC-5, AC-10, AC-87), diff header, task line and error classification.
 */
import { describe, it, expect } from 'vitest';
import { ConfigError, ExternalServiceError } from '../src/platform/errors.js';
import { MAX_CASE_NAME_CHARS } from '../src/modules/eval/constants.js';
import { capReason, classifyCaseError, draftFromFinding, evalTaskLine, withDiffHeader } from '../src/modules/eval/helpers.js';

const base = (over: Record<string, unknown> = {}) => ({
  finding: {
    id: 'f1',
    file: 'src/a.ts',
    startLine: 4,
    endLine: 6,
    severity: 'CRITICAL' as const,
    category: 'security' as const,
    title: 'SQL injection',
    acceptedAt: null as Date | null,
    dismissedAt: null as Date | null,
    ...over,
  },
  patch: '@@ -1,2 +1,3 @@\n a\n+b' as string | null,
  pr: { title: 'PR title', body: 'PR body' as string | null },
});
const T1 = new Date('2026-12-01T00:00:00Z');
const T2 = new Date('2026-12-02T00:00:00Z');

describe('draftFromFinding', () => {
  it('accepted -> must_find, not a draft (AC-3)', () => {
    const d = draftFromFinding(base({ acceptedAt: T1 }));
    // Expected: confirmed must_find with the finding location.
    expect(d?.draft).toBe(false);
    expect(d?.expectations).toEqual([
      { kind: 'must_find', file: 'src/a.ts', start_line: 4, end_line: 6, severity: 'CRITICAL', category: 'security', title: 'SQL injection' },
    ]);
    expect(d?.source_finding_id).toBe('f1');
    expect(d?.missing_patch).toBe(false);
  });

  it('dismissed -> must_not_flag and draft: true (AC-4)', () => {
    const d = draftFromFinding(base({ dismissedAt: T1 }));
    // Expected: must_not_flag drafts need confirmation.
    expect(d?.expectations[0]?.kind).toBe('must_not_flag');
    expect(d?.draft).toBe(true);
  });

  it('the later mark wins when both are set (AC-87)', () => {
    // Expected: accepted later => must_find; dismissed later => must_not_flag.
    expect(draftFromFinding(base({ acceptedAt: T2, dismissedAt: T1 }))?.expectations[0]?.kind).toBe('must_find');
    expect(draftFromFinding(base({ acceptedAt: T1, dismissedAt: T2 }))?.expectations[0]?.kind).toBe('must_not_flag');
  });

  it('equal accepted and dismissed timestamps resolve to must_not_flag draft (AC-87)', () => {
    const d = draftFromFinding(base({ acceptedAt: T1, dismissedAt: T1 }));
    // Expected: a tie is not "accepted later", so the conservative must_not_flag wins.
    expect(d?.expectations[0]?.kind).toBe('must_not_flag');
    // Expected: must_not_flag drafts always need confirmation.
    expect(d?.draft).toBe(true);
  });

  it('compares a Date and an equivalent ISO string by instant (AC-87)', () => {
    const iso1 = T1.toISOString();
    const iso2 = T2.toISOString();
    // Expected: accepted (ISO string) later than dismissed (Date) => must_find.
    expect(draftFromFinding(base({ acceptedAt: iso2, dismissedAt: T1 }))?.expectations[0]?.kind).toBe('must_find');
    // Expected: dismissed (ISO string) later than accepted (Date) => must_not_flag.
    expect(draftFromFinding(base({ acceptedAt: T1, dismissedAt: iso2 }))?.expectations[0]?.kind).toBe('must_not_flag');
    // Expected: Date and its equivalent ISO string are a tie => must_not_flag draft.
    const tie = draftFromFinding(base({ acceptedAt: T1, dismissedAt: iso1 }));
    expect(tie?.expectations[0]?.kind).toBe('must_not_flag');
    expect(tie?.draft).toBe(true);
  });

  it('returns null when neither mark is set', () => {
    // Expected: caller maps this to eval_finding_not_judged.
    expect(draftFromFinding(base())).toBeNull();
  });

  it('builds inputs with a diff header, empty files and PR text (AC-5)', () => {
    const d = draftFromFinding(base({ acceptedAt: T1 }));
    // Expected: header rebuilt for the @@-first patch.
    expect(d?.inputs).toEqual({
      diff: 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n a\n+b',
      files: [],
      pr_title: 'PR title',
      pr_description: 'PR body',
    });
  });

  it('uses an empty diff and missing_patch for a null patch (AC-10), and "" for a null body', () => {
    const input = { ...base({ acceptedAt: T1 }), patch: null, pr: { title: 'T', body: null } };
    const d = draftFromFinding(input);
    // Expected: no diff, flagged missing, empty description.
    expect(d?.inputs.diff).toBe('');
    expect(d?.missing_patch).toBe(true);
    expect(d?.inputs.pr_description).toBe('');
  });

  it('caps the name and keeps end_line >= start_line', () => {
    const d = draftFromFinding(base({ acceptedAt: T1, title: 'x'.repeat(500), endLine: 1 }));
    // Expected: name capped; expectation range valid for the contract refine.
    expect(d?.name).toHaveLength(MAX_CASE_NAME_CHARS);
    expect(d?.expectations[0]?.end_line).toBe(4);
  });
});

describe('withDiffHeader', () => {
  it('returns an empty string for a null patch', () => {
    expect(withDiffHeader('a.ts', null)).toBe('');
  });
});

describe('evalTaskLine', () => {
  it('embeds the title, capped at 200 chars, and keeps the never-withhold wording', () => {
    const line = evalTaskLine('y'.repeat(300));
    // Expected: 200 y's and no 201st.
    expect(line).toContain('y'.repeat(200));
    expect(line).not.toContain('y'.repeat(201));
    expect(line).toContain('zero findings is a valid result');
    expect(line).toContain('Never withhold');
  });
});

describe('classifyCaseError', () => {
  const SENTINEL = Symbol('timeout');
  it('maps the timeout sentinel', () => {
    expect(classifyCaseError(SENTINEL, SENTINEL)).toBe('timeout');
  });
  it('maps ConfigError', () => {
    expect(classifyCaseError(new ConfigError('no key'), SENTINEL)).toBe('config_error: no key');
  });
  it('maps schema validation failures from any error class', () => {
    expect(classifyCaseError(new ExternalServiceError('Schema validation failed'), SENTINEL)).toBe('invalid_output');
    expect(classifyCaseError(new Error('response failed schema validation'), SENTINEL)).toBe('invalid_output');
  });
  it('maps anything else to provider_error capped at 300 chars', () => {
    const r = classifyCaseError(new Error('z'.repeat(1000)), SENTINEL);
    // Expected: prefix + 300 chars.
    expect(r).toBe(`provider_error: ${'z'.repeat(300)}`);
    expect(classifyCaseError('boom', SENTINEL)).toBe('provider_error: boom');
  });
});

describe('capReason', () => {
  it('cuts to the limit', () => {
    expect(capReason('abcdef', 3)).toBe('abc');
  });
});
