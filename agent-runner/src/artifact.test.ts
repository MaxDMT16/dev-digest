import { describe, it, expect } from 'vitest';
import { CiResultArtifact } from '@devdigest/shared';
import { AgentManifest } from '@devdigest/shared';
import { parse as parseYaml } from 'yaml';
import { buildResultArtifact, assertArtifactHasNoCredentials, CredentialError } from './artifact.js';
import { resolvePrContext } from './context.js';
import { makeWorkspace, manifestYaml, finding, HEAD_SHA } from './testing.js';
import { RunnerError } from './errors.js';

function inputs() {
  const ws = makeWorkspace();
  const ctx = resolvePrContext(ws.env);
  ws.cleanup();
  const manifest = AgentManifest.parse(parseYaml(manifestYaml({ skills: [{ slug: 'security-basics', version: 2 }] })));
  return {
    manifest,
    ctx,
    runnerVersion: '1.0.0+0123456789ab',
    findings: [finding(), finding({ id: 'w', severity: 'WARNING', category: 'bug', title: 'warn' })],
    event: 'REQUEST_CHANGES' as const,
    gateTriggered: true,
    costUsd: 0.0123 as number | null,
    tokensIn: 100 as number | null,
    tokensOut: 50 as number | null,
    durationMs: 1234,
  };
}

describe('buildResultArtifact (AC-98, AC-108)', () => {
  it('builds an artifact with findings, counts, versions and run identity that re-parses', () => {
    const a = buildResultArtifact(inputs());
    expect(CiResultArtifact.parse(JSON.parse(JSON.stringify(a)))).toEqual(a);
    expect(a).toMatchObject({
      schema_version: 1,
      agent_slug: 'security-reviewer',
      manifest_version: 3,
      workflow_template_version: 2,
      runner_version: '1.0.0+0123456789ab',
      skills: [{ slug: 'security-basics', version: 2 }],
      gate_triggered: true,
      repository_id: 1001,
      repository: 'acme/widgets',
      pr_number: 42,
      head_sha: HEAD_SHA,
      workflow_run_id: 9001,
      run_attempt: 1,
      verdict: 'request_changes',
      counts: { CRITICAL: 1, WARNING: 1, SUGGESTION: 0 },
      findings_count: 2,
    });
    expect(a.findings[0]).toEqual({
      file: 'src/config.ts',
      start_line: 10,
      end_line: 10,
      severity: 'CRITICAL',
      title: 'Hardcoded Stripe secret key',
      category: 'security',
    });
  });

  it('parses with cost_usd null when the cost is unknown', () => {
    const a = buildResultArtifact({ ...inputs(), costUsd: null, tokensIn: null, tokensOut: null });
    expect(a.cost_usd).toBeNull();
    expect(CiResultArtifact.safeParse(a).success).toBe(true);
  });

  it('an invalid artifact is never built: names fields, not values', () => {
    const bad = { ...inputs(), runnerVersion: 'not-a-version-VALUE' };
    expect(() => buildResultArtifact(bad)).toThrow(RunnerError);
    expect(() => buildResultArtifact(bad)).toThrow(/runner_version/);
    expect(() => buildResultArtifact(bad)).not.toThrow(/not-a-version-VALUE/);
  });

  it('caps over-long titles instead of failing the run', () => {
    const a = buildResultArtifact({ ...inputs(), findings: [finding({ title: 'x'.repeat(1000) })] });
    expect(a.findings[0]!.title).toHaveLength(300);
  });
});

describe('assertArtifactHasNoCredentials (AC-109)', () => {
  const key = `sk-${'a1B2c3D4e5'.repeat(3)}`;

  it('passes a clean artifact', () => {
    expect(() => assertArtifactHasNoCredentials(buildResultArtifact(inputs()))).not.toThrow();
  });

  it('throws a CredentialError naming the field path and kind, never the value', () => {
    const a = buildResultArtifact({ ...inputs(), findings: [finding({ title: `leaked ${key}` })] });
    let err: unknown;
    try {
      assertArtifactHasNoCredentials(a);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CredentialError);
    const msg = (err as Error).message;
    expect(msg).toContain('findings[0].title');
    expect(msg).toContain('api_key_prefix');
    expect(msg).not.toContain(key);
  });
});
