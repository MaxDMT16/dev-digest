import { describe, it, expect } from 'vitest';
import {
  EvalExpectation,
  EvalExpectations,
  EvalCaseInputsBody,
  EvalCaseCreateBody,
  EvalRunDetail,
  EvalRunComparison,
  type EvalRunSummary,
} from '@devdigest/shared';

const inputs = { diff: '@@ -1 +1 @@\n-a\n+b', files: [], pr_title: '', pr_description: '' };

const summary: EvalRunSummary = {
  id: 'r1',
  agent_id: 'a1',
  status: 'completed',
  started_at: '2026-12-12T10:00:00Z',
  finished_at: '2026-12-12T10:01:00Z',
  duration_ms: 60000,
  config_version: 3,
  dataset_version: 2,
  provider: 'openrouter',
  model: 'm',
  case_count: 1,
  finished_count: 1,
  passed_count: 1,
  failed_count: 0,
  error_count: 0,
  metrics: { recall: 1, precision: null, citation_accuracy: 0.5, invalid_citations: 0, unexpected_findings: 0 },
  cost_usd: null,
  cost_partial: true,
  failure_reason: null,
};

const config = {
  config_version: 3,
  provider: 'openrouter' as const,
  model: 'm',
  system_prompt: 'p',
  skills: [{ id: 's1', name: 'sk', version: 2 }],
};

describe('eval contracts', () => {
  it('EvalExpectation accepts with and without optional fields, and []', () => {
    // expected: minimal and full expectations parse, empty list is valid
    expect(EvalExpectation.safeParse({ kind: 'must_find', file: 'a.ts', start_line: 1 }).success).toBe(true);
    expect(
      EvalExpectation.safeParse({
        kind: 'must_not_flag',
        file: 'a.ts',
        start_line: 2,
        end_line: 2,
        severity: 'WARNING',
        category: 'security',
        title: 't',
      }).success,
    ).toBe(true);
    expect(EvalExpectations.safeParse([]).success).toBe(true);
  });

  it('EvalExpectation rejects bad lines and unknown kind', () => {
    // expected: start_line 0, end < start and unknown kind all fail
    expect(EvalExpectation.safeParse({ kind: 'must_find', file: 'a.ts', start_line: 0 }).success).toBe(false);
    expect(
      EvalExpectation.safeParse({ kind: 'must_find', file: 'a.ts', start_line: 5, end_line: 4 }).success,
    ).toBe(false);
    expect(EvalExpectation.safeParse({ kind: 'maybe', file: 'a.ts', start_line: 1 }).success).toBe(false);
  });

  it('EvalCaseInputsBody rejects an empty or blank diff', () => {
    // expected: '' and whitespace-only diffs fail, a real diff passes
    expect(EvalCaseInputsBody.safeParse({ ...inputs, diff: '' }).success).toBe(false);
    expect(EvalCaseInputsBody.safeParse({ ...inputs, diff: '   ' }).success).toBe(false);
    expect(EvalCaseInputsBody.safeParse(inputs).success).toBe(true);
  });

  it('EvalCaseCreateBody trims the name and bounds its length', () => {
    // expected: name is trimmed; empty and 201-char names fail
    const ok = EvalCaseCreateBody.parse({ name: '  case  ', inputs, expectations: [] });
    expect(ok.name).toBe('case');
    expect(EvalCaseCreateBody.safeParse({ name: '   ', inputs, expectations: [] }).success).toBe(false);
    expect(EvalCaseCreateBody.safeParse({ name: 'x'.repeat(201), inputs, expectations: [] }).success).toBe(false);
    expect(EvalCaseCreateBody.safeParse({ name: 'x'.repeat(200), inputs, expectations: [] }).success).toBe(true);
  });

  it('EvalRunDetail parses a full sample', () => {
    // expected: run summary plus config and per-case results parse
    const detail = {
      ...summary,
      config,
      results: [
        {
          position: 0,
          case_id: null,
          case_name: 'c',
          status: 'pass',
          result: {
            status: 'pass',
            error_reason: null,
            expected_count: 1,
            got_count: 1,
            counts: {
              must_find_total: 1,
              must_find_matched: 1,
              true_positives: 1,
              must_not_flag_hits: 0,
              unexpected_findings: 0,
              findings_returned: 1,
              findings_grounded: 1,
              invalid_citations: 0,
            },
            findings: [
              { file: 'a.ts', start_line: 1, end_line: 1, severity: 'warning', category: 'bug', title: 't', kept: true, grounded: true },
            ],
            duration_ms: 10,
            cost_usd: null,
            ran_at: '2026-12-12T10:00:30Z',
            run_id: 'r1',
          },
        },
      ],
    };
    expect(EvalRunDetail.safeParse(detail).success).toBe(true);
  });

  it('EvalRunComparison parses with skill_drift including current_version null', () => {
    // expected: D15 drift entry for a deleted skill parses
    const cmp = {
      old: { run: summary, config },
      new: { run: summary, config },
      deltas: { recall: 0, precision: null, citation_accuracy: 0.1, cost_usd: null },
      provider_changed: false,
      model_changed: false,
      skill_changes: null,
      dataset_mismatch: false,
      promote: {
        run_id: 'r1',
        config_version: 3,
        is_current_config: false,
        skills_recorded: true,
        skill_drift: [
          { id: 's1', name: 'sk', run_version: 2, current_version: 3 },
          { id: 's2', name: 'gone', run_version: 1, current_version: null },
        ],
      },
    };
    expect(EvalRunComparison.safeParse(cmp).success).toBe(true);
  });
});
