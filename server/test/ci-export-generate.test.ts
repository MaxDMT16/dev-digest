import { describe, it, expect } from 'vitest';
import YAML from 'yaml';
import { AgentManifest, CI_MAX_MEMORY_BYTES, CI_MAX_MEMORY_ENTRIES } from '@devdigest/shared';
import {
  agentSlugOf,
  applyMemoryCap,
  assignSkillSlugs,
  buildFileSet,
  buildManifest,
  buildMemoryFile,
  exportedConfigOf,
  isOutdated,
} from '../src/modules/ci-export/generate.js';
import { candidateBranches } from '../src/modules/ci-export/branch.js';
import { buildPrBody } from '../src/modules/ci-export/pr-body.js';
import { scanFiles } from '../src/modules/ci-export/scan.js';
import { renderWorkflow } from '../src/modules/ci-export/workflow.js';
import type { ExportAgent, ExportSkill, MemoryRow } from '../src/modules/ci-export/types.js';

const AGENT: ExportAgent = {
  id: 'a1',
  name: 'Security Reviewer',
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4-flash',
  systemPrompt: 'You review code for security issues.',
  strategy: 'auto',
  ciFailOn: 'critical',
  version: 3,
};

const skill = (name: string, version = 1): ExportSkill => ({
  id: `id-${name}-${version}`,
  name,
  type: 'rule',
  version,
  description: 'd',
  body: `Body of ${name}`,
});

const BUNDLE = { indexJs: '// runner bundle\n', packageJson: '{"type":"commonjs","version":"1.0.0"}\n' };

const mem = (content: string, confidence: number | null, day: number): MemoryRow => ({
  kind: 'fact',
  content,
  confidence,
  createdAt: new Date(Date.UTC(2026, 0, day)),
});

describe('manifest (AC-12, AC-13)', () => {
  it('has exactly the documented fields, in order, and parses with the runner schema', () => {
    const skills = assignSkillSlugs([skill('test-coverage-nudge', 2), skill('lethal-trifecta')]);
    const { object, file } = buildManifest(AGENT, 'security-reviewer', skills);
    // expect: key order is the file order the runner reads
    expect(Object.keys(object)).toEqual([
      'schema_version', 'name', 'slug', 'provider', 'model', 'system_prompt',
      'strategy', 'ci_fail_on', 'manifest_version', 'skills',
    ]);
    expect(AgentManifest.safeParse(YAML.parse(file.contents)).success).toBe(true);
    expect(file.path).toBe('.devdigest/agents/security-reviewer.yaml');
    expect(object.manifest_version).toBe(3);
    // expect: skills keep the agent_skills order with their versions
    expect(object.skills).toEqual([
      { slug: 'test-coverage-nudge', version: 2 },
      { slug: 'lethal-trifecta', version: 1 },
    ]);
  });

  it('agentSlugOf stays within the CI slug limit and has a fallback', () => {
    expect(agentSlugOf('Security Reviewer')).toBe('security-reviewer');
    expect(agentSlugOf('!!!')).toBe('agent');
    expect(agentSlugOf('x'.repeat(100)).length).toBeLessThanOrEqual(63);
  });
});

describe('skills', () => {
  it('suffixes slug collisions among the agent skills with -2, -3', () => {
    const s = assignSkillSlugs([skill('Style Guide'), skill('style-guide'), skill('STYLE guide')]);
    // expect: first keeps the base slug, the rest are numbered
    expect(s.map((x) => x.slug)).toEqual(['style-guide', 'style-guide-2', 'style-guide-3']);
  });
});

describe('memory (AC-14, AC-122)', () => {
  it('writes JSONL with exactly kind, content, confidence', () => {
    const f = buildMemoryFile([{ kind: 'fact', content: 'a "q"\nb', confidence: 0.9 }]);
    const lines = f.contents.trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    // expect: three keys only, in this order
    expect(Object.keys(JSON.parse(lines[0]!))).toEqual(['kind', 'content', 'confidence']);
    expect(f.path).toBe('.devdigest/memory.jsonl');
  });

  it('an empty memory is an empty file', () => {
    expect(buildMemoryFile([]).contents).toBe('');
  });

  it('keeps the highest confidence, then newest, and reports what was omitted', () => {
    const rows: MemoryRow[] = [];
    for (let i = 0; i < CI_MAX_MEMORY_ENTRIES + 20; i++) rows.push(mem(`m${i}`, i < 20 ? 0.1 : 0.9, 1 + (i % 28)));
    const cap = applyMemoryCap(rows);
    // expect: 500 kept, 20 dropped, and the dropped ones are the 0.1-confidence rows
    expect(cap.entries).toHaveLength(CI_MAX_MEMORY_ENTRIES);
    expect(cap.total_count).toBe(CI_MAX_MEMORY_ENTRIES + 20);
    expect(cap.omitted_count).toBe(20);
    expect(cap.entries.every((e) => e.confidence === 0.9)).toBe(true);
  });

  it('breaks confidence ties by created_at desc', () => {
    const cap = applyMemoryCap([mem('old', 0.5, 1), mem('new', 0.5, 9)]);
    expect(cap.entries.map((e) => e.content)).toEqual(['new', 'old']);
  });

  it('caps by serialized size too', () => {
    const big = 'x'.repeat(3900);
    const rows = Array.from({ length: 100 }, (_, i) => mem(`${i}${big}`, 0.5, 1 + (i % 28)));
    const cap = applyMemoryCap(rows);
    const bytes = buildMemoryFile(cap.entries).contents.length;
    // expect: under the byte cap with entries omitted
    expect(bytes).toBeLessThanOrEqual(CI_MAX_MEMORY_BYTES);
    expect(cap.omitted_count).toBeGreaterThan(0);
  });

  it('null confidence gets a neutral value and empty content is dropped', () => {
    const cap = applyMemoryCap([mem('ok', null, 1), mem('', 0.9, 1)]);
    expect(cap.entries).toEqual([{ kind: 'fact', content: 'ok', confidence: 0.5 }]);
  });
});

describe('file set (AC-99)', () => {
  const workflow = renderWorkflow({ slug: 'security-reviewer', agentName: AGENT.name, triggers: ['opened'], postAs: 'github_review' });

  it('lists exactly the per-agent and shared paths', () => {
    const skills = assignSkillSlugs([skill('lethal-trifecta')]);
    const { files } = buildFileSet({ agent: AGENT, slug: 'security-reviewer', skills, workflow, memory: [], bundle: BUNDLE });
    // expect: workflow + manifest + skill + memory + runner pair
    expect(files.map((f) => f.path)).toEqual([
      '.github/workflows/devdigest-review-security-reviewer.yml',
      '.devdigest/agents/security-reviewer.yaml',
      '.devdigest/skills/lethal-trifecta.md',
      '.devdigest/memory.jsonl',
      '.devdigest/runner/index.js',
      '.devdigest/runner/package.json',
    ]);
    expect(files.filter((f) => f.editable).map((f) => f.kind)).toEqual(['workflow']);
  });

  it('has no skill files when the agent has no skills', () => {
    const { files } = buildFileSet({ agent: AGENT, slug: 'security-reviewer', skills: [], workflow, memory: [], bundle: BUNDLE });
    expect(files.some((f) => f.kind === 'skill')).toBe(false);
    expect(files).toHaveLength(5);
  });

  it('the runner files come from the injected bundle', () => {
    const { files } = buildFileSet({ agent: AGENT, slug: 'security-reviewer', skills: [], workflow, memory: [], bundle: BUNDLE });
    expect(files.find((f) => f.path === '.devdigest/runner/index.js')?.contents).toBe(BUNDLE.indexJs);
    expect(files.find((f) => f.path === '.devdigest/runner/package.json')?.contents).toBe(BUNDLE.packageJson);
  });

  it('generated files contain no provider key or GitHub token held by the secrets store (AC-22)', () => {
    const fakeKey = 'sk-or-v1-' + 'a1b2c3d4e5'.repeat(5);
    const fakeToken = 'ghp_' + 'Zz9'.repeat(14);
    const { files } = buildFileSet({
      agent: AGENT, slug: 'security-reviewer', skills: assignSkillSlugs([skill('lethal-trifecta')]),
      workflow, memory: [{ kind: 'fact', content: 'use the review bot', confidence: 0.7 }], bundle: BUNDLE,
    });
    const all = files.map((f) => f.contents).join('\n');
    expect(all).not.toContain(fakeKey);
    expect(all).not.toContain(fakeToken);
    // expect: and the scanner agrees
    expect(scanFiles(files)).toEqual([]);
  });
});

describe('scan (AC-23, AC-24, AC-123)', () => {
  const key = 'sk-or-v1-' + 'a1b2c3d4e5'.repeat(5);

  it('reports file, line and kind, never the value', () => {
    const findings = scanFiles([
      { path: '.devdigest/memory.jsonl', kind: 'memory', contents: `ok\n{"content":"${key}"}\n`, editable: false, skill_name: null },
    ]);
    expect(findings).toEqual([{ file: '.devdigest/memory.jsonl', line: 2, kind: 'api_key_prefix' }]);
    expect(JSON.stringify(findings)).not.toContain(key);
  });

  it('uses prefix-only mode for both runner files', () => {
    const entropy = 'const token = "Zx9Qp3Lm7Vb2Nc8Ka5Tr1Yh4Wd6";\n';
    const runner = (path: string) => ({ path, kind: 'runner' as const, contents: entropy, editable: false, skill_name: null });
    // expect: the entropy heuristic does not apply to the minified runner...
    expect(scanFiles([runner('.devdigest/runner/index.js'), runner('.devdigest/runner/package.json')])).toEqual([]);
    // ...but does to a normal file
    expect(scanFiles([{ ...runner('x.md'), kind: 'skill' }]).map((f) => f.kind)).toEqual(['high_entropy_assignment']);
    // a plain prefix is still caught in the runner
    expect(scanFiles([{ ...runner('.devdigest/runner/index.js'), contents: `x = "${key}"` }])).toHaveLength(1);
  });
});

describe('outdated (AC-71)', () => {
  const base = assignSkillSlugs([skill('a', 1)]);
  const snap = exportedConfigOf(AGENT, base);

  it('is true after a model change and false when only memory changed', () => {
    expect(isOutdated(snap, exportedConfigOf({ ...AGENT, model: 'other/model' }, base))).toBe(true);
    // expect: memory is not part of the snapshot, so an identical config is not outdated
    expect(isOutdated(snap, exportedConfigOf(AGENT, base))).toBe(false);
  });

  it('is true when a skill version or the prompt changes', () => {
    expect(isOutdated(snap, exportedConfigOf(AGENT, assignSkillSlugs([skill('a', 2)])))).toBe(true);
    expect(isOutdated(snap, exportedConfigOf({ ...AGENT, systemPrompt: 'new' }, base))).toBe(true);
  });

  it('stores a hash of the prompt, not the prompt', () => {
    expect(JSON.stringify(snap)).not.toContain(AGENT.systemPrompt);
  });
});

describe('branch names and PR body (AC-45, AC-47)', () => {
  it('offers devdigest/ci then -2 up to -50', () => {
    const names = candidateBranches();
    expect(names[0]).toBe('devdigest/ci');
    expect(names[1]).toBe('devdigest/ci-2');
    expect(names.at(-1)).toBe('devdigest/ci-50');
    expect(names).toHaveLength(50);
  });

  it('lists the files and the OPENROUTER_API_KEY hint', () => {
    const body = buildPrBody({ agentName: 'Sec `Rev`\nx', slug: 's', files: ['a.yml', 'b.yaml'] });
    expect(body).toContain('OPENROUTER_API_KEY');
    expect(body).toContain('`a.yml`');
    expect(body).toContain('`b.yaml`');
    expect(body).not.toContain('`Rev`');
  });
});
