import { describe, it, expect } from 'vitest';
import { parseUnifiedDiff } from '@devdigest/reviewer-core';
import { buildPayload, assertPayloadHasNoCredentials, publish } from './post.js';
import { CredentialError } from './artifact.js';
import { FIXTURE_DIFF_RAW, finding, makeFetchRecorder, reviewWith } from './testing.js';

const diff = parseUnifiedDiff(FIXTURE_DIFF_RAW);
const ctx = { owner: 'acme', repo: 'widgets', prNumber: 42 };
const warningOnly = reviewWith([finding({ severity: 'WARNING', category: 'bug' })]);

describe('buildPayload event (AC-62)', () => {
  it('REQUEST_CHANGES when the gate threshold is reached, COMMENT when only lower severities exist', () => {
    expect(buildPayload(warningOnly, { failOn: 'warning', diff, title: 'T' }).event).toBe('REQUEST_CHANGES');
    expect(buildPayload(warningOnly, { failOn: 'critical', diff, title: 'T' }).event).toBe('COMMENT');
    expect(buildPayload(warningOnly, { failOn: 'never', diff, title: 'T' }).event).toBe('COMMENT');
  });

  it('ignores the model verdict', () => {
    const r = reviewWith([finding()], 'approve');
    expect(buildPayload(r, { failOn: 'critical', diff, title: 'T' }).event).toBe('REQUEST_CHANGES');
  });
});

describe('publish (AC-62, AC-63, AC-64)', () => {
  const payload = buildPayload(warningOnly, { failOn: 'warning', diff, title: 'T' });

  it('github_review posts one review with the event', async () => {
    const { fetchImpl, calls } = makeFetchRecorder();
    await publish('github_review', ctx, 'tok', payload, fetchImpl);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/pulls/42/reviews');
    expect(JSON.parse(calls[0]!.body!).event).toBe('REQUEST_CHANGES');
  });

  it('downgrades APPROVE to COMMENT (the Actions token cannot approve)', async () => {
    const { fetchImpl, calls } = makeFetchRecorder();
    const approve = buildPayload(reviewWith([]), { failOn: 'critical', diff, title: 'T' });
    expect(approve.event).toBe('APPROVE');
    await publish('github_review', ctx, 'tok', approve, fetchImpl);
    expect(JSON.parse(calls[0]!.body!).event).toBe('COMMENT');
  });

  it('retries body-only when GitHub answers 422 to inline comments', async () => {
    const calls: { body: string }[] = [];
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      calls.push({ body: init!.body as string });
      return new Response('{}', { status: calls.length === 1 ? 422 : 200 });
    }) as unknown as typeof fetch;
    await publish('github_review', ctx, 'tok', payload, fetchImpl);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1]!.body).comments).toBeUndefined();
  });

  it('pr_comment posts an issue comment with the body', async () => {
    const { fetchImpl, calls } = makeFetchRecorder();
    await publish('pr_comment', ctx, 'tok', payload, fetchImpl);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/issues/42/comments');
    expect(JSON.parse(calls[0]!.body!).body).toBe(payload.body);
  });

  it('none makes zero GitHub calls', async () => {
    const { fetchImpl, calls } = makeFetchRecorder();
    await publish('none', ctx, 'tok', payload, fetchImpl);
    expect(calls).toHaveLength(0);
  });

  it('a GitHub error surfaces as a failure', async () => {
    const { fetchImpl } = makeFetchRecorder(500);
    await expect(publish('pr_comment', ctx, 'tok', payload, fetchImpl)).rejects.toThrow(/500/);
  });
});

describe('assertPayloadHasNoCredentials (AC-96)', () => {
  const key = `sk-${'Zy9Xw8Vu7T'.repeat(3)}`;

  it('passes a clean payload', () => {
    expect(() => assertPayloadHasNoCredentials(buildPayload(warningOnly, { failOn: 'warning', diff, title: 'T' }))).not.toThrow();
  });

  it('flags a credential in the body or an inline comment with positions and kinds only', () => {
    const r = reviewWith([finding({ rationale: `the key is ${key}` })]);
    const payload = buildPayload(r, { failOn: 'critical', diff, title: 'T' });
    let err: unknown;
    try {
      assertPayloadHasNoCredentials(payload);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CredentialError);
    expect((err as Error).message).toMatch(/body:\d+ \(api_key_prefix\)/);
    expect((err as Error).message).not.toContain(key);
  });
});
