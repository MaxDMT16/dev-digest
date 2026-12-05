import { describe, it, expect } from 'vitest';
import {
  Review,
  Finding,
  Intent,
  BlastRadius,
  Risks,
  PrHistory,
  SmartDiff,
  Conformance,
  Onboarding,
  EvalRun,
  MemoryItem,
  RunTrace,
  Settings,
  Repo,
  PrDetail,
  ConventionStatus,
  ConventionCategory,
  ConventionCandidate,
  ConventionScan,
  ConventionsList,
  UpdateConventionBody,
  BulkUpdateConventionsBody,
  CreateSkillBody,
  IntentSource,
  PrIntentRecord,
  PrIntentResponse,
  DeriveIntentBody,
  FEATURE_MODELS,
} from '@devdigest/shared';

/**
 * Contract tests — parse/round-trip the fixtures from data.jsx/data2.jsx
 * so feature agents can rely on the schemas matching the prototype data.
 */
describe('AI contracts parse fixtures', () => {
  it('Review + Finding (data.jsx VERDICT/FINDINGS)', () => {
    const review = Review.parse({
      verdict: 'request_changes',
      summary: 'Two blockers before merge.',
      score: 61,
      findings: [
        {
          id: 'f1',
          severity: 'CRITICAL',
          category: 'security',
          title: 'Hardcoded Stripe secret key in commit',
          file: 'src/config.ts',
          start_line: 12,
          end_line: 12,
          rationale: 'Line 12 contains a literal `sk_live_` Stripe key.',
          suggestion: 'Move to env and rotate.',
          confidence: 0.98,
          kind: 'secret_leak',
        },
      ],
    });
    expect(review.findings).toHaveLength(1);
    expect(review.score).toBe(61);
  });

  it('lethal-trifecta Finding variant', () => {
    const f = Finding.parse({
      id: 'f2',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Lethal trifecta',
      file: 'src/api/public/webhooks.ts',
      start_line: 61,
      end_line: 74,
      rationale: 'all three legs present',
      confidence: 0.79,
      kind: 'lethal_trifecta',
      trifecta_components: ['private_data_access', 'untrusted_input', 'exfil_path'],
      evidence: [{ component: 'untrusted_input', file: 'src/api/public/webhooks.ts', line: 61 }],
    });
    expect(f.trifecta_components).toContain('exfil_path');
  });

  it('BlastRadius: new optional fields', () => {
    const old = { changed_symbols: [], downstream: [], summary: 's' };
    expect(() => BlastRadius.parse(old)).not.toThrow();
    const full = BlastRadius.parse({
      ...old,
      downstream: [
        {
          symbol: 'a',
          callers: [],
          endpoints_affected: [],
          crons_affected: [],
          file: 'a.ts',
          kind: 'function',
          callers_total: 7,
        },
      ],
      degraded: true,
      reason: 'index_partial',
      ref_sha: 'abc123',
    });
    expect(full.reason).toBe('index_partial');
    expect(full.downstream[0]?.callers_total).toBe(7);
    expect(BlastRadius.parse({ ...old, reason: null, ref_sha: null }).reason).toBeNull();
    expect(() => BlastRadius.parse({ ...old, reason: 'bogus' })).toThrow();
  });

  it('Intent / BlastRadius / Risks / PrHistory', () => {
    expect(() =>
      Intent.parse({ intent: 'x', in_scope: ['a'], out_of_scope: ['b'] }),
    ).not.toThrow();
    expect(() =>
      BlastRadius.parse({
        changed_symbols: [{ name: 'rateLimit', file: 'a.ts', kind: 'function' }],
        downstream: [
          {
            symbol: 'rateLimit',
            callers: [{ name: 'publicRouter', file: 'b.ts', line: 23 }],
            endpoints_affected: ['GET /x'],
            crons_affected: ['c'],
          },
        ],
        summary: 's',
      }),
    ).not.toThrow();
    expect(() =>
      Risks.parse({
        risks: [{ kind: 'security', title: 't', explanation: 'e', severity: 'high', file_refs: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      PrHistory.parse({
        history: [
          {
            pr_number: 401,
            title: 't',
            merged_at: '2026-03-18',
            author: 'a',
            files_overlap: [],
            notes: 'n',
          },
        ],
      }),
    ).not.toThrow();
  });

  it('SmartDiff (data.jsx DIFF)', () => {
    const d = SmartDiff.parse({
      groups: [
        {
          role: 'core',
          files: [{ path: 'a.ts', additions: 84, deletions: 0, finding_lines: [28, 52] }],
        },
      ],
      split_suggestion: { too_big: false, total_lines: 285, proposed_splits: [] },
    });
    expect(d.groups[0]!.role).toBe('core');
  });

  it('SmartDiff accepts all five roles', () => {
    const roles = ['core', 'tests', 'wiring', 'docs', 'boilerplate'] as const;
    const d = SmartDiff.parse({
      groups: roles.map((role) => ({ role, files: [] })),
      split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
    });
    expect(d.groups.map((g) => g.role)).toEqual([...roles]);
    expect(() =>
      SmartDiff.parse({
        groups: [{ role: 'other', files: [] }],
        split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
      }),
    ).toThrow();
  });

  it('Conformance / Onboarding / EvalRun / MemoryItem', () => {
    expect(() =>
      Conformance.parse({
        spec_id: 's1',
        spec_title: 'Spec',
        items: [{ requirement: 'r', status: 'implemented' }],
        completeness_pct: 80,
      }),
    ).not.toThrow();
    expect(() =>
      Onboarding.parse({
        sections: [{ kind: 'architecture', title: 'T', body: 'b', links: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      EvalRun.parse({
        recall: 0.82,
        precision: 0.91,
        citation_accuracy: 0.95,
        traces_passed: 17,
        traces_total: 20,
        duration_ms: 12000,
        cost_usd: 0.23,
        per_trace: [{ name: 't01', pass: true, expected: 'x', actual: 'x' }],
      }),
    ).not.toThrow();
    expect(() =>
      MemoryItem.parse({
        content: 'c',
        scope: 'team',
        kind: 'decision',
        confidence: 0.92,
        sources: [{ pr: 401, context: 'ctx' }],
      }),
    ).not.toThrow();
  });

  it('RunTrace (data2.jsx TRACE single-document)', () => {
    const trace = RunTrace.parse({
      config: { agent: 'Security Reviewer', version: 'v7', model: 'gpt-4.1', pr: 482, source: 'local' },
      stats: { duration_ms: 8200, tokens_in: 14820, tokens_out: 1240, cost_usd: 0.0137421, findings: 3, grounding: '3/3 passed' },
      prompt_assembly: { system: 's', user: 'u' },
      tool_calls: [{ tool: 'read_file', args: "'src/config.ts'", meta: '1,240 bytes', ms: 120 }],
      raw_output: '{}',
      memory_pulled: [{ pr: 288, text: 'verified via stripe-signature' }],
      specs_read: ['specs/security-baseline.md'],
      log: [{ t: '00.00', kind: 'info', msg: 'started' }],
    });
    expect(trace.tool_calls).toHaveLength(1);
  });
});

describe('platform DTOs', () => {
  it('Settings defaults + passthrough', () => {
    const s = Settings.parse({ extra_key: 'x' });
    expect(s.theme).toBe('dark');
    expect((s as Record<string, unknown>).extra_key).toBe('x');
  });

  it('Repo + PrDetail', () => {
    expect(() =>
      Repo.parse({
        id: 'r1',
        workspace_id: 'w1',
        owner: 'acme',
        name: 'payments-api',
        full_name: 'acme/payments-api',
        default_branch: 'main',
        clone_path: null,
        last_polled_at: null,
        created_by: null,
      }),
    ).not.toThrow();
    expect(() =>
      PrDetail.parse({
        number: 482,
        title: 't',
        author: 'a',
        branch: 'b',
        base: 'main',
        head_sha: 'sha',
        additions: 1,
        deletions: 0,
        files_count: 1,
        status: 'open',
        files: [],
        commits: [],
      }),
    ).not.toThrow();
  });
});

describe('Conventions contracts', () => {
  it('ConventionStatus accepts the three statuses, rejects anything else', () => {
    expect(ConventionStatus.parse('pending')).toBe('pending');
    expect(ConventionStatus.parse('accepted')).toBe('accepted');
    expect(ConventionStatus.parse('rejected')).toBe('rejected');
    expect(() => ConventionStatus.parse('done')).toThrow();
  });

  it('ConventionCategory accepts the closed enum, rejects anything else', () => {
    for (const c of [
      'naming',
      'error-handling',
      'structure',
      'async',
      'typing',
      'imports',
      'data-access',
      'other',
    ]) {
      expect(() => ConventionCategory.parse(c)).not.toThrow();
    }
    expect(() => ConventionCategory.parse('bogus')).toThrow();
  });

  it('ConventionCandidate parses the full verified-evidence shape', () => {
    const c = ConventionCandidate.parse({
      id: 'c1',
      rule: 'Use kebab-case for file names',
      category: 'naming',
      evidence_path: 'src/modules/skills/routes.ts',
      evidence_start_line: 10,
      evidence_end_line: 14,
      evidence_snippet: 'export const skillsRoutes = ...',
      confidence: 0.82,
      status: 'pending',
    });
    expect(c.status).toBe('pending');
    expect(() =>
      ConventionCandidate.parse({
        id: 'c2',
        rule: 'r',
        category: 'naming',
        evidence_path: 'f.ts',
        evidence_start_line: 1,
        evidence_end_line: 2,
        evidence_snippet: 's',
        confidence: 1.5, // out of range
        status: 'pending',
      }),
    ).toThrow();
  });

  it('ConventionScan parses, source_sha nullable', () => {
    expect(() =>
      ConventionScan.parse({
        id: 's1',
        sample_file_count: 12,
        source_sha: null,
        model: 'gpt-5.4',
        created_at: '2026-11-28T00:00:00Z',
      }),
    ).not.toThrow();
  });

  it('ConventionsList: scan null means never scanned', () => {
    expect(() => ConventionsList.parse({ scan: null, candidates: [] })).not.toThrow();
  });

  it('UpdateConventionBody rejects an empty body, accepts rule-only or status-only', () => {
    expect(() => UpdateConventionBody.parse({})).toThrow();
    expect(() => UpdateConventionBody.parse({ rule: 'New rule text' })).not.toThrow();
    expect(() => UpdateConventionBody.parse({ status: 'accepted' })).not.toThrow();
  });

  it('BulkUpdateConventionsBody requires 1..100 uuids', () => {
    expect(() => BulkUpdateConventionsBody.parse({ ids: [], status: 'rejected' })).toThrow();
    expect(() =>
      BulkUpdateConventionsBody.parse({
        ids: ['3fa85f64-5717-4562-b3fc-2c963f66afa6'],
        status: 'rejected',
      }),
    ).not.toThrow();
    expect(() =>
      BulkUpdateConventionsBody.parse({
        ids: Array.from({ length: 101 }, () => '3fa85f64-5717-4562-b3fc-2c963f66afa6'),
        status: 'rejected',
      }),
    ).toThrow();
  });

  it('CreateSkillBody works with and without the new optional source/evidence_files fields', () => {
    const base = {
      name: 'my-skill',
      description: 'd',
      type: 'convention' as const,
      body: 'b',
    };
    expect(() => CreateSkillBody.parse(base)).not.toThrow();
    expect(() =>
      CreateSkillBody.parse({
        ...base,
        source: 'extracted',
        evidence_files: ['src/a.ts', 'src/b.ts'],
      }),
    ).not.toThrow();
    const parsed = CreateSkillBody.parse(base);
    expect(parsed.source).toBeUndefined();
    expect(parsed.evidence_files).toBeUndefined();
  });
});

describe('intent layer contracts', () => {
  const record = {
    intent: 'Add retry',
    in_scope: ['retry'],
    out_of_scope: [],
    risk_areas: ['auth'],
    pr_id: 'pr1',
    confidence: 'medium',
    sources: [{ kind: 'title', ref: 'PR title', status: 'used' }],
    model: null,
    tokens_in: null,
    tokens_out: null,
    cost_usd: null,
    head_sha: null,
    derived_at: '2026-11-29T00:00:00Z',
  };

  it('Intent defaults risk_areas to []', () => {
    expect(Intent.parse({ intent: 'x', in_scope: [], out_of_scope: [] }).risk_areas).toEqual([]);
  });

  it('PrIntentRecord parses valid and rejects bad confidence', () => {
    expect(PrIntentRecord.parse(record).confidence).toBe('medium');
    expect(PrIntentRecord.safeParse({ ...record, confidence: 'certain' }).success).toBe(false);
  });

  it('IntentSource rejects overlong ref and unknown kind', () => {
    expect(IntentSource.safeParse({ kind: 'doc', ref: 'x'.repeat(301), status: 'used' }).success).toBe(false);
    expect(IntentSource.safeParse({ kind: 'bogus', ref: 'x', status: 'used' }).success).toBe(false);
  });

  it('PrIntentResponse accepts null and a record', () => {
    expect(PrIntentResponse.parse({ intent: null }).intent).toBeNull();
    expect(PrIntentResponse.parse({ intent: record }).intent?.pr_id).toBe('pr1');
    expect(PrIntentResponse.safeParse({ intent: { ...record, confidence: 'x' } }).success).toBe(false);
  });

  it('DeriveIntentBody accepts empty and force, rejects non-boolean', () => {
    expect(DeriveIntentBody.parse({})).toEqual({});
    expect(DeriveIntentBody.parse({ force: true }).force).toBe(true);
    expect(DeriveIntentBody.safeParse({ force: 'yes' }).success).toBe(false);
  });

  it('review_intent registry default', () => {
    const d = FEATURE_MODELS.find((f) => f.id === 'review_intent');
    expect(d?.label).toBe('Intent');
    expect(d?.defaultProvider).toBe('openrouter');
    expect(d?.defaultModel).toBe('deepseek/deepseek-v4-flash');
  });

  it('PrHistory: old literal parses; degraded/reason are optional; unknown reason fails', () => {
    expect(PrHistory.parse({ history: [] })).toEqual({ history: [] });
    const ok = PrHistory.parse({ history: [], degraded: true, reason: 'no_token' });
    expect(ok.degraded).toBe(true);
    expect(ok.reason).toBe('no_token');
    expect(PrHistory.parse({ history: [], reason: null }).reason).toBeNull();
    for (const reason of ['no_token', 'github_error', 'rate_limited', 'no_files']) {
      expect(PrHistory.safeParse({ history: [], degraded: true, reason }).success).toBe(true);
    }
    expect(PrHistory.safeParse({ history: [], degraded: true, reason: 'boom' }).success).toBe(false);
  });
});
