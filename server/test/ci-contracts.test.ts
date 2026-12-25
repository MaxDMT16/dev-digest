import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AgentManifest,
  CiResultArtifact,
  CiMemoryEntry,
  CiExportTarget,
  CiInstallInput,
  CiPreview,
  CiInstallation,
  RunTrace,
  CI_SLUG_RE,
  CI_RUNNER_PATH,
  CI_MEMORY_PATH,
  ciWorkflowPath,
  ciManifestPath,
} from '@devdigest/shared';

const manifest = {
  schema_version: 1,
  name: 'Security Reviewer',
  slug: 'security-reviewer',
  provider: 'openrouter',
  model: 'anthropic/claude-sonnet-4.5',
  system_prompt: 'Review.',
  strategy: 'auto',
  ci_fail_on: 'critical',
  manifest_version: 3,
  skills: [{ slug: 'lethal-trifecta', version: 2 }],
};

const artifact = {
  schema_version: 1,
  agent_slug: 'security-reviewer',
  manifest_version: 3,
  workflow_template_version: 1,
  runner_version: '0.1.0+0123456789ab',
  model: 'm',
  skills: [],
  ci_fail_on: 'critical',
  gate_triggered: false,
  repository_id: 42,
  repository: 'o/r',
  pr_number: 7,
  head_sha: 'a'.repeat(40),
  workflow_ref: 'o/r/.github/workflows/devdigest-review-security-reviewer.yml@refs/pull/7/merge',
  workflow_run_id: 99,
  run_attempt: 1,
  verdict: 'comment',
  counts: { CRITICAL: 0, WARNING: 1, SUGGESTION: 0 },
  findings_count: 1,
  findings: [
    { file: 'a.ts', start_line: 1, end_line: 2, severity: 'WARNING', title: 't', category: 'bug' },
  ],
  cost_usd: 0.01,
  tokens_in: 10,
  tokens_out: 5,
  duration_ms: 1200,
};

describe('CI contracts', () => {
  it('AC-12/AC-13: a valid manifest parses and unknown keys are rejected (strict)', () => {
    // expect: valid manifest is accepted
    expect(AgentManifest.safeParse(manifest).success).toBe(true);
    // expect: strict, unknown key rejected
    expect(AgentManifest.safeParse({ ...manifest, extra: 1 }).success).toBe(false);
  });

  it('AC-12: slug that is not a valid slug is rejected', () => {
    // expect: path-traversal slug rejected
    expect(AgentManifest.safeParse({ ...manifest, slug: '../x' }).success).toBe(false);
    expect(CI_SLUG_RE.test('../x')).toBe(false);
    expect(CI_SLUG_RE.test('security-reviewer')).toBe(true);
  });

  it('AC-14: memory entries are strict', () => {
    const ok = { kind: 'convention', content: 'x', confidence: 0.5 };
    // expect: valid entry is accepted
    const kinds = CiMemoryEntry.shape.kind.options as readonly string[];
    expect(CiMemoryEntry.safeParse({ ...ok, kind: kinds[0] }).success).toBe(true);
    // expect: extra key rejected
    expect(CiMemoryEntry.safeParse({ ...ok, kind: kinds[0], id: 'x' }).success).toBe(false);
    // expect: confidence out of range rejected
    expect(CiMemoryEntry.safeParse({ ...ok, kind: kinds[0], confidence: 2 }).success).toBe(false);
  });

  it('AC-8: only the gha target is accepted for install', () => {
    // expect: gha ok, circle rejected
    expect(CiExportTarget.safeParse('gha').success).toBe(true);
    expect(CiExportTarget.safeParse('circle').success).toBe(false);
    const base = { repo_id: '00000000-0000-4000-8000-000000000000', triggers: ['opened'], post_as: 'none', workflow: 'x', memory: [] };
    expect(CiInstallInput.safeParse({ ...base, target: 'gha' }).success).toBe(true);
    expect(CiInstallInput.safeParse({ ...base, target: 'circle' }).success).toBe(false);
  });

  it('AC-108/AC-98: a valid result artifact parses', () => {
    // expect: valid artifact accepted, null cost allowed
    expect(CiResultArtifact.safeParse(artifact).success).toBe(true);
    expect(CiResultArtifact.safeParse({ ...artifact, cost_usd: null, verdict: null }).success).toBe(true);
  });

  it.each([
    ['unknown key', { ...artifact, extra: 1 }],
    ['legacy status key', { ...artifact, status: 'ok' }],
    ['legacy reason key', { ...artifact, reason: 'x' }],
    ['negative cost', { ...artifact, cost_usd: -1 }],
    ['short sha', { ...artifact, head_sha: 'abc123' }],
    ['runner_version without sha suffix', { ...artifact, runner_version: '0.1.0' }],
    ['runner_version with short hash', { ...artifact, runner_version: '0.1.0+abc' }],
    ['bad slug', { ...artifact, agent_slug: '../x' }],
  ])('AC-108/AC-98: artifact rejects %s', (_n, value) => {
    // expect: rejected
    expect(CiResultArtifact.safeParse(value).success).toBe(false);
  });

  it('AC-108: findings are capped at 500', () => {
    const f = artifact.findings[0]!;
    // expect: 500 ok, 501 rejected
    expect(CiResultArtifact.safeParse({ ...artifact, findings: Array(500).fill(f) }).success).toBe(true);
    expect(CiResultArtifact.safeParse({ ...artifact, findings: Array(501).fill(f) }).success).toBe(false);
  });

  it('AC-99/AC-136: per-agent paths, shared runner and memory paths', () => {
    // expect: per-agent workflow and manifest paths
    expect(ciWorkflowPath('security-reviewer')).toBe('.github/workflows/devdigest-review-security-reviewer.yml');
    expect(ciManifestPath('security-reviewer')).toBe('.devdigest/agents/security-reviewer.yaml');
    expect(CI_RUNNER_PATH).toBe('.devdigest/runner/index.js');
    expect(CI_MEMORY_PATH).toBe('.devdigest/memory.jsonl');
  });

  it('A2: preview and installation carry the per-agent fields', () => {
    // expect: schema keys present
    expect(Object.keys(CiPreview.shape)).toEqual(
      expect.arrayContaining(['existing_installation_id', 'other_agents_in_repo']),
    );
    expect(Object.keys(CiInstallation.shape)).toContain('workflow_path');
  });

  it('AC-73: RunTrace accepts a missing or null ci block', () => {
    // expect: ci is optional in the trace schema
    expect(RunTrace.shape.ci.isOptional()).toBe(true);
    expect(RunTrace.shape.ci.safeParse(null).success).toBe(true);
    expect(RunTrace.shape.ci.safeParse(undefined).success).toBe(true);
  });

  it('parity: server ci.ts equals the client copy', (ctx) => {
    const server = resolve(__dirname, '../src/vendor/shared/contracts/ci.ts');
    const client = resolve(__dirname, '../../client/src/vendor/shared/contracts/ci.ts');
    if (!existsSync(client)) {
      ctx.skip(`client copy missing at ${client}`);
      return;
    }
    // expect: byte-identical
    expect(readFileSync(client)).toEqual(readFileSync(server));
  });
});
