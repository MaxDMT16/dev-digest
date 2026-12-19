import { describe, it, expect, afterEach } from 'vitest';
import { resolvePrContext } from './context.js';
import { RunnerError } from './errors.js';
import { makeWorkspace, HEAD_SHA, type Workspace } from './testing.js';

describe('resolvePrContext', () => {
  let ws: Workspace;
  afterEach(() => ws.cleanup());

  it('resolves PR, head sha and run identity from the event payload + env', () => {
    ws = makeWorkspace();
    const ctx = resolvePrContext(ws.env);
    expect(ctx).toMatchObject({
      owner: 'acme',
      repo: 'widgets',
      prNumber: 42,
      headSha: HEAD_SHA,
      repositoryId: 1001,
      workflowRunId: 9001,
      runAttempt: 1,
      workflowTemplateVersion: 2,
    });
    expect(ctx.workflowRef).toContain('devdigest-review-security-reviewer.yml');
  });

  it.each([
    'GITHUB_REPOSITORY_ID',
    'GITHUB_RUN_ID',
    'GITHUB_RUN_ATTEMPT',
    'GITHUB_WORKFLOW_REF',
    'DEVDIGEST_WORKFLOW_TEMPLATE_VERSION',
  ])('a missing %s is a hard failure that names the variable only', (name) => {
    ws = makeWorkspace();
    const env = { ...ws.env, [name]: undefined };
    expect(() => resolvePrContext(env)).toThrow(RunnerError);
    expect(() => resolvePrContext(env)).toThrow(new RegExp(name));
  });

  it('a non-numeric run id is rejected without echoing its value', () => {
    ws = makeWorkspace();
    const env = { ...ws.env, GITHUB_RUN_ID: 'not-a-number-xyz' };
    expect(() => resolvePrContext(env)).toThrow(/GITHUB_RUN_ID/);
    expect(() => resolvePrContext(env)).not.toThrow(/not-a-number-xyz/);
  });

  it('a payload without a valid head sha is a hard failure', () => {
    ws = makeWorkspace();
    expect(() => resolvePrContext({ ...ws.env, GITHUB_EVENT_PATH: undefined, PR_NUMBER: '42' })).toThrow(/head\.sha/);
  });
});
