import { describe, it, expect } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { CI_MAX_ARTIFACT_BYTES, CI_RESULT_FILE, ciWorkflowPath, type CiResultArtifact } from '@devdigest/shared';
import { validateArtifact } from '../src/modules/ci-runs/validate.js';
import { readResultFile } from '../src/modules/ci-runs/unzip.js';

const SLUG = 'security-reviewer';
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PATH = ciWorkflowPath(SLUG);

function artifact(over: Partial<CiResultArtifact> = {}): CiResultArtifact {
  return {
    schema_version: 1,
    agent_slug: SLUG,
    manifest_version: 1,
    workflow_template_version: 1,
    runner_version: '1.0.0+3f9c2a71b0de',
    model: 'deepseek/deepseek-v4-flash',
    skills: [],
    ci_fail_on: 'critical',
    gate_triggered: false,
    repository_id: 1001,
    repository: 'acme/payments-api',
    pr_number: 482,
    head_sha: SHA,
    workflow_ref: `acme/payments-api/${PATH}@refs/pull/482/merge`,
    workflow_run_id: 55,
    run_attempt: 1,
    verdict: 'approve',
    counts: { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 },
    findings_count: 0,
    findings: [],
    cost_usd: null,
    tokens_in: null,
    tokens_out: null,
    duration_ms: 1000,
    ...over,
  };
}

const run = { id: 55, runAttempt: 1, headSha: SHA, path: PATH, prNumbers: [482] };
const installation = { agentSlug: SLUG, githubRepoId: 1001 };
const check = (a: unknown, over: { run?: Partial<typeof run>; installation?: Partial<typeof installation>; size?: number } = {}) => {
  const rawJson = typeof a === 'string' ? a : JSON.stringify(a);
  return validateArtifact({
    rawJson,
    sizeBytes: over.size ?? rawJson.length,
    run: { ...run, ...over.run },
    installation: { ...installation, ...over.installation },
  });
};

describe('validateArtifact', () => {
  it('accepts a matching artifact', () => {
    // Expected: ok with the parsed artifact.
    const r = check(artifact());
    expect(r.ok).toBe(true);
  });

  it('too_large: size above the cap wins over everything else (AC-110)', () => {
    // Expected: size is checked first, even for an unparsable body.
    expect(check('not json', { size: CI_MAX_ARTIFACT_BYTES + 1 })).toEqual({ ok: false, reason: 'too_large' });
  });

  it('credential: a key in the artifact rejects it before parsing, and the reason carries no value (AC-24)', () => {
    // Expected: reason is the bare word, the result never contains the matched value.
    const fakeKey = 'sk-or-v1-' + 'a1b2c3d4e5f6a7b8c9d0e1f2';
    const r = check(artifact({ findings_count: 0, model: fakeKey }));
    expect(r).toEqual({ ok: false, reason: 'credential' });
    expect(JSON.stringify(r)).not.toContain(fakeKey);
  });

  it('schema: invalid JSON, unknown key and negative cost', () => {
    // Expected: each is `schema`.
    expect(check('{oops')).toEqual({ ok: false, reason: 'schema' });
    expect(check({ ...artifact(), extra: 1 })).toEqual({ ok: false, reason: 'schema' });
    expect(check(artifact({ cost_usd: -1 }))).toEqual({ ok: false, reason: 'schema' });
  });

  it('workflow_mismatch: a run of another agent workflow in the same repo (A2)', () => {
    // Expected: run.path differs from this agent's workflow file.
    const other = ciWorkflowPath('test-quality-reviewer');
    expect(check(artifact(), { run: { path: other } })).toEqual({ ok: false, reason: 'workflow_mismatch' });
    // Expected: workflow_ref naming another workflow is rejected too.
    expect(check(artifact({ workflow_ref: `acme/payments-api/${other}@refs/heads/main` }))).toEqual({
      ok: false,
      reason: 'workflow_mismatch',
    });
  });

  it('workflow_mismatch: artifact of another run id or attempt', () => {
    // Expected: the artifact must describe the attempt it was downloaded from.
    expect(check(artifact({ workflow_run_id: 99 }))).toEqual({ ok: false, reason: 'workflow_mismatch' });
    expect(check(artifact({ run_attempt: 2 }))).toEqual({ ok: false, reason: 'workflow_mismatch' });
  });

  it('repository_mismatch: other GitHub repository id, or unknown installation repo id', () => {
    // Expected: both reject.
    expect(check(artifact({ repository_id: 7 }))).toEqual({ ok: false, reason: 'repository_mismatch' });
    expect(check(artifact(), { installation: { githubRepoId: null } })).toEqual({
      ok: false,
      reason: 'repository_mismatch',
    });
  });

  it('commit_mismatch: head sha differs from the run', () => {
    // Expected: reject.
    expect(check(artifact({ head_sha: 'b'.repeat(40) }))).toEqual({ ok: false, reason: 'commit_mismatch' });
  });

  it('workflow_mismatch: the artifact claims a PR the run was not triggered for', () => {
    // Expected: reject, so a same-repo contributor cannot attribute a result to another PR.
    expect(check(artifact({ pr_number: 999 }))).toEqual({ ok: false, reason: 'workflow_mismatch' });
  });

  it('accepts any artifact PR when the run carries no PR numbers (e.g. push-triggered)', () => {
    // Expected: ok, there is nothing to compare against.
    expect(check(artifact({ pr_number: 999 }), { run: { prNumbers: [] } }).ok).toBe(true);
  });

  it('agent_mismatch: slug differs from the installation', () => {
    // Expected: reject (the workflow path matches, only the slug field is wrong).
    expect(check(artifact({ agent_slug: 'someone-else' }))).toEqual({ ok: false, reason: 'agent_mismatch' });
  });
});

describe('readResultFile', () => {
  it('reads the result file from a zip', () => {
    // Expected: the JSON text comes back.
    const zip = zipSync({ [CI_RESULT_FILE]: strToU8('{"a":1}') });
    expect(readResultFile(zip)).toEqual({ ok: true, rawJson: '{"a":1}', sizeBytes: 7 });
  });

  it('rejects an oversized entry from its header without inflating it (zip bomb)', () => {
    // Expected: too_large; 6 MB of zeros compress to a few KB.
    const zip = zipSync({ [CI_RESULT_FILE]: new Uint8Array(6 * 1024 * 1024) });
    expect(zip.byteLength).toBeLessThan(100_000);
    expect(readResultFile(zip)).toEqual({ ok: false, reason: 'too_large' });
  });

  it('ignores other file names and reports a missing result as schema', () => {
    // Expected: only devdigest-result.json is ever selected.
    const zip = zipSync({ 'other.json': strToU8('{}') });
    expect(readResultFile(zip)).toEqual({ ok: false, reason: 'schema' });
    expect(readResultFile(new Uint8Array([1, 2, 3]))).toEqual({ ok: false, reason: 'schema' });
  });
});
