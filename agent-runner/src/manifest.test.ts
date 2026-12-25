import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { loadManifest, loadAgentManifest, manifestPathFor } from './manifest.js';
import { RunnerError } from './errors.js';
import { makeWorkspace, manifestYaml, type Workspace } from './testing.js';

/** Pinned v1 manifest (AC-133): written as the studio produced it for schema_version 1. Never edit. */
const PINNED_V1_MANIFEST = `schema_version: 1
name: "Security Reviewer"
slug: "security-reviewer"
provider: "openrouter"
model: "deepseek/deepseek-v4-flash"
system_prompt: "Review this PR for security issues."
strategy: "auto"
ci_fail_on: "critical"
manifest_version: 3
skills:
  - slug: "security-basics"
    version: 2
`;

describe('manifest loading + validation (AC-54, AC-130, AC-133)', () => {
  let ws: Workspace;
  afterEach(() => ws.cleanup());

  it('AC-133: a pinned schema_version 1 manifest keeps parsing', () => {
    ws = makeWorkspace({ manifest: PINNED_V1_MANIFEST });
    const m = loadManifest(ws.dir, 'security-reviewer');
    expect(m.schema_version).toBe(1);
    expect(m.skills).toEqual([{ slug: 'security-basics', version: 2 }]);
    expect(m.ci_fail_on).toBe('critical');
    expect(m.manifest_version).toBe(3);
  });

  it('AC-130: with two manifests present only DEVDIGEST_AGENT\'s own is read', () => {
    ws = makeWorkspace();
    writeFileSync(path.join(ws.dir, 'agents', 'other-agent.yaml'), 'this: [is not a valid manifest');
    const reads: string[] = [];
    const m = loadManifest(ws.dir, 'security-reviewer', {
      readFile: ((p: string, enc: string) => {
        reads.push(p);
        return readFileSync(p, enc as BufferEncoding);
      }) as never,
    });
    expect(m.slug).toBe('security-reviewer');
    expect(reads).toEqual([path.join(ws.dir, 'agents', 'security-reviewer.yaml')]);
  });

  it.each(['../x', '../../etc/passwd', 'a/b', 'UPPER', '', '-lead', 'a.yaml'])(
    'AC-130: slug %j is rejected before any file access',
    (slug) => {
      ws = makeWorkspace();
      expect(() => manifestPathFor(ws.dir, slug)).toThrow(RunnerError);
      expect(() => loadManifest(ws.dir, slug)).toThrow(/DEVDIGEST_AGENT/);
    },
  );

  it('a missing DEVDIGEST_AGENT is a hard failure', () => {
    ws = makeWorkspace();
    expect(() => loadManifest(ws.dir, undefined)).toThrow(/DEVDIGEST_AGENT/);
  });

  it('AC-54: a manifest failing schema validation is a clear error', () => {
    ws = makeWorkspace({ manifest: manifestYaml({ ci_fail_on: 'sometimes' }) });
    expect(() => loadManifest(ws.dir, 'security-reviewer')).toThrow(/failed validation/i);
  });

  it('rejects unknown keys (strict contract) and missing fields', () => {
    ws = makeWorkspace({ manifest: manifestYaml({ surprise: true }) });
    expect(() => loadManifest(ws.dir, 'security-reviewer')).toThrow(RunnerError);
    writeFileSync(path.join(ws.dir, 'agents', 'security-reviewer.yaml'), 'name: "No model"\n');
    expect(() => loadManifest(ws.dir, 'security-reviewer')).toThrow(RunnerError);
  });

  it('a manifest whose own slug differs from DEVDIGEST_AGENT is rejected', () => {
    ws = makeWorkspace({ manifest: manifestYaml({ slug: 'someone-else' }) });
    expect(() => loadManifest(ws.dir, 'security-reviewer')).toThrow(/does not match/);
  });

  it('AC-40: reads only from the given checkout dir; a missing file fails clearly', () => {
    ws = makeWorkspace({ manifest: null });
    expect(() => loadManifest(ws.dir, 'security-reviewer')).toThrow(/Cannot read agent manifest/);
  });

  it('fails clearly on malformed YAML', () => {
    ws = makeWorkspace({ manifest: 'name: "unterminated\n  bad: [1, 2\n' });
    expect(() => loadAgentManifest(path.join(ws.dir, 'agents', 'security-reviewer.yaml'))).toThrow(RunnerError);
    rmSync(ws.dir, { recursive: true, force: true });
  });
});
