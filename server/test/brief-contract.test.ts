import { describe, expect, it } from 'vitest';
import {
  BriefInputReason,
  BriefModelOutput,
  PrBriefRecord,
  PrBriefResponse,
} from '@devdigest/shared';

const record = {
  summary: 'Adds a config loader.',
  risks: [
    {
      kind: 'behavior',
      title: 'Default changed',
      explanation: 'The default timeout moved.',
      severity: 'high',
      file_refs: ['src/config.ts:12-15'],
    },
  ],
  review_focus: [{ file: 'src/config.ts', line: 12, reason: 'New default' }],
  inputs: [{ input: 'blast_radius', status: 'missing', reason: 'flag_off' }],
  head_sha: 'abc123',
  model: 'gpt-test',
  tokens_in: 100,
  tokens_out: 50,
  cost_usd: 0.01,
  generated_at: '2026-12-06T00:00:00.000Z',
};

describe('brief contract', () => {
  it('parses a valid record', () => {
    expect(PrBriefRecord.safeParse(record).success).toBe(true);
  });

  it('parses cost_usd null', () => {
    expect(PrBriefRecord.safeParse({ ...record, cost_usd: null }).success).toBe(true);
  });

  it('rejects an unknown BriefInputReason', () => {
    expect(BriefInputReason.safeParse('nope').success).toBe(false);
  });

  it('rejects model output without review_focus', () => {
    const { review_focus: _omit, ...rest } = record;
    expect(BriefModelOutput.safeParse(rest).success).toBe(false);
  });

  it('parses an empty response', () => {
    expect(PrBriefResponse.safeParse({ brief: null, stale: false }).success).toBe(true);
  });
});
