import { afterEach, describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { checkWorkflow } from '../src/modules/ci-export/policy.js';
import {
  CHECKOUT_SHA,
  FORK_GUARD_IF,
  UPLOAD_ARTIFACT_SHA,
  WORKFLOW_TEMPLATE_VERSION,
  renderWorkflow,
} from '../src/modules/ci-export/workflow.js';

const gen = (over: Partial<Parameters<typeof renderWorkflow>[0]> = {}) =>
  renderWorkflow({ slug: 'security-reviewer', agentName: 'Security Reviewer', triggers: ['opened', 'synchronize'], postAs: 'github_review', ...over });

type Step = { name?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> };
const parsed = (text: string) => YAML.parse(text) as {
  name: string;
  on: Record<string, { types: string[] }>;
  permissions: Record<string, string>;
  jobs: { review: { name: string; if: string; steps: Step[] } };
};
const rules = (text: string) => checkWorkflow(text).violations.map((v) => v.rule);

describe('generated workflow (AC-35 to AC-41)', () => {
  const wf = parsed(gen());

  it('triggers only on pull_request with the chosen types', () => {
    expect(Object.keys(wf.on)).toEqual(['pull_request']);
    expect(wf.on.pull_request!.types).toEqual(['opened', 'synchronize']);
    expect(parsed(gen({ triggers: ['reopened'] })).on.pull_request!.types).toEqual(['reopened']);
  });

  it('has exactly the two permissions', () => {
    expect(wf.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
  });

  it('pins both actions to 40-hex SHAs and does not persist credentials', () => {
    const [checkout, , upload] = wf.jobs.review.steps;
    expect(checkout!.uses).toBe(`actions/checkout@${CHECKOUT_SHA}`);
    expect(upload!.uses).toBe(`actions/upload-artifact@${UPLOAD_ARTIFACT_SHA}`);
    expect(CHECKOUT_SHA).toMatch(/^[0-9a-f]{40}$/);
    expect(UPLOAD_ARTIFACT_SHA).toMatch(/^[0-9a-f]{40}$/);
    expect(checkout!.with!['persist-credentials']).toBe(false);
    // expect: checks out the BASE sha, never the PR head
    expect(checkout!.with!.ref).toBe('${{ github.event.pull_request.base.sha }}');
  });

  it('the run script has no expression at all', () => {
    const run = wf.jobs.review.steps[1]!.run!;
    expect(run).not.toContain('${{');
    expect(run).toContain('node .devdigest/runner/index.js');
  });

  it('carries the fork guard, and the step env sets the agent, post-as and template version (E1-E3)', () => {
    expect(wf.jobs.review.if).toBe(FORK_GUARD_IF);
    const env = wf.jobs.review.steps[1]!.env!;
    expect(env.DEVDIGEST_AGENT).toBe('security-reviewer');
    expect(env.DEVDIGEST_POST_AS).toBe('github_review');
    expect(env.DEVDIGEST_WORKFLOW_TEMPLATE_VERSION).toBe(String(WORKFLOW_TEMPLATE_VERSION));
  });

  it('uploads with if: always() and ignores a missing file (AC-107)', () => {
    const upload = wf.jobs.review.steps[2]!;
    expect(upload.if).toBe('always()');
    expect(upload.with!['if-no-files-found']).toBe('ignore');
  });

  it('is distinguishable per agent: name contains the agent, job is devdigest-<slug> (A2)', () => {
    expect(wf.name).toBe('DevDigest review: Security Reviewer');
    expect(wf.jobs.review.name).toBe('devdigest-security-reviewer');
  });

  it('passes its own policy check', () => {
    expect(checkWorkflow(gen())).toEqual({ yaml_error: null, violations: [] });
  });

  it('escapes hostile agent names and still passes the policy check', () => {
    for (const name of ['Rev: "quoted" #x', 'two\nlines: y', "it's {braces} [x]", 'a${{ secrets.X }}b', 'x'.repeat(200), '\u0000\u0007ctl']) {
      const text = gen({ agentName: name });
      const w = parsed(text);
      expect(checkWorkflow(text)).toEqual({ yaml_error: null, violations: [] });
      // expect: the name is a single bounded scalar and cannot start an expression
      expect(w.name.startsWith('DevDigest review: ')).toBe(true);
      expect(w.name.length).toBeLessThanOrEqual('DevDigest review: '.length + 80);
      expect(w.name).not.toContain('${{');
      expect(w.name).not.toMatch(/[\n\r\u0000-\u001f]/);
      expect(w.jobs.review.steps[1]!.run).not.toContain(name.slice(0, 5));
    }
  });
});

describe('install guard script (E1-E3)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  const runScript = (files: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-guard-'));
    dirs.push(dir);
    for (const f of files) {
      mkdirSync(join(dir, f.split('/').slice(0, -1).join('/')), { recursive: true });
      writeFileSync(join(dir, f), f.endsWith('index.js') ? 'console.log("RUNNER RAN");\n' : 'x');
    }
    const script = parsed(gen()).jobs.review.steps[1]!.run!;
    const r = spawnSync('bash', ['-c', script], { cwd: dir, env: { ...process.env, DEVDIGEST_AGENT: 'security-reviewer' }, encoding: 'utf8' });
    return { out: r.stdout, code: r.status };
  };

  it.each([
    ['runner missing', ['.devdigest/agents/security-reviewer.yaml']],
    ['own manifest missing (another agent has one)', ['.devdigest/runner/index.js', '.devdigest/agents/other.yaml']],
    ['nothing present', []],
  ])('exits 0 and says not installed when %s', (_n, files) => {
    const { out, code } = runScript(files);
    expect(code).toBe(0);
    expect(out).toContain('DevDigest is not installed on the base branch yet');
    expect(out).not.toContain('RUNNER RAN');
  });

  it('runs the runner when both files exist', () => {
    const { out, code } = runScript(['.devdigest/runner/index.js', '.devdigest/agents/security-reviewer.yaml']);
    expect(code).toBe(0);
    expect(out).toContain('RUNNER RAN');
  });
});

describe('policy check (D9, AC-125)', () => {
  const base = gen();
  const line = (text: string, rule: string) => checkWorkflow(text).violations.find((v) => v.rule === rule)?.line;
  const lineOfText = (text: string, needle: string) => text.split('\n').findIndex((l) => l.includes(needle)) + 1;

  it('flags pull_request_target with its line', () => {
    const t = base.replace('pull_request:', 'pull_request_target:');
    expect(rules(t)).toContain('pull_request_target');
    expect(line(t, 'pull_request_target')).toBe(lineOfText(t, 'pull_request_target'));
  });

  it('flags any other trigger as extra_trigger', () => {
    const t = base.replace('on:\n', 'on:\n  push:\n    branches: [main]\n');
    expect(rules(t)).toEqual(['extra_trigger']);
    expect(line(t, 'extra_trigger')).toBe(lineOfText(t, 'push:'));
  });

  it('flags missing, widened and job-level permissions', () => {
    expect(rules(base.replace(/permissions:\n {2}contents: read\n {2}pull-requests: write\n/, ''))).toContain('permissions');
    const widened = base.replace('contents: read', 'contents: write');
    expect(rules(widened)).toEqual(['permissions']);
    expect(line(widened, 'permissions')).toBe(lineOfText(widened, 'contents: write'));
    expect(rules(base.replace('    runs-on:', '    permissions:\n      contents: read\n    runs-on:'))).toEqual(['permissions']);
    // none is always allowed
    expect(rules(base.replace('contents: read', 'contents: none'))).toEqual([]);
  });

  it('flags unpinned and third-party actions', () => {
    const tag = base.replace(`actions/checkout@${CHECKOUT_SHA}`, 'actions/checkout@v4');
    expect(rules(tag)).toEqual(['unpinned_action']);
    expect(line(tag, 'unpinned_action')).toBe(lineOfText(tag, 'actions/checkout@v4'));
    const third = base.replace(`actions/upload-artifact@${UPLOAD_ARTIFACT_SHA}`, `evil/thing@${UPLOAD_ARTIFACT_SHA}`);
    expect(rules(third)).toEqual(['third_party_action']);
    expect(rules(base.replace('    runs-on:', '    uses: ./.github/workflows/x.yml\n    runs-on:'))).toContain('third_party_action');
  });

  it('flags an expression inside run', () => {
    const t = base.replace('node .devdigest/runner/index.js', 'echo ${{ github.event.pull_request.title }}');
    expect(rules(t)).toEqual(['expression_in_run']);
    expect(line(t, 'expression_in_run')).toBeGreaterThan(0);
  });

  it('flags fork_guard when the if: is removed or altered', () => {
    const removed = base.replace(/ {4}if: github\.event.*\n/, '');
    expect(rules(removed)).toEqual(['fork_guard']);
    const altered = base.replace('== github.repository', '!= github.repository');
    expect(rules(altered)).toEqual(['fork_guard']);
    expect(line(altered, 'fork_guard')).toBe(lineOfText(altered, '!= github.repository'));
    // whitespace-normalised equality is fine
    expect(rules(base.replace('full_name == github', 'full_name   ==   github'))).toEqual([]);
  });

  it('flags fork_guard on an extra job that has no guard', () => {
    // Expected: every job needs the guard, not only `review`.
    const extra = `${base}  extra:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n`;
    expect(rules(extra)).toEqual(['fork_guard']);
    const guarded = `${extra.replace('    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi', `    if: ${FORK_GUARD_IF}\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi`)}`;
    expect(rules(guarded)).toEqual([]);
  });

  it('flags a checkout that leaves the PR base commit or overrides the repository', () => {
    // Expected: checking out the (untrusted) head or another repo next to the secrets is refused.
    const head = base.replace('ref: ${{ github.event.pull_request.base.sha }}', 'ref: ${{ github.event.pull_request.head.sha }}');
    expect(rules(head)).toEqual(['fork_guard']);
    expect(line(head, 'fork_guard')).toBe(lineOfText(head, 'ref: ${{ github.event.pull_request.head.sha }}'));
    // Missing `with`/`ref` defaults to the PR merge ref (head code), and key case must not matter.
    const noRef = base.replace('          ref: ${{ github.event.pull_request.base.sha }}\n', '');
    expect(rules(noRef)).toEqual(['fork_guard']);
    const noWith = base.replace(/ {8}with:\n {10}ref: .*\n {10}persist-credentials: false\n/, '');
    expect(rules(noWith)).toEqual(['fork_guard']);
    const cased = base.replace('ref: ${{ github.event.pull_request.base.sha }}', 'Ref: ${{ github.event.pull_request.head.sha }}');
    expect(rules(cased)).toEqual(['fork_guard']);
    const repo = base.replace('          persist-credentials: false', '          repository: evil/repo\n          persist-credentials: false');
    expect(rules(repo)).toEqual(['fork_guard']);
  });

  it('reports a YAML error with its line and no violations', () => {
    const r = checkWorkflow('name: x\non: [pull_request\njobs: {');
    expect(r.yaml_error).not.toBeNull();
    expect(r.yaml_error!.line).toBeGreaterThan(0);
    expect(r.yaml_error!.message.length).toBeLessThanOrEqual(300);
    expect(r.violations).toEqual([]);
  });
});

describe('policy check: YAML indirection fails closed (AC-124, AC-125)', () => {
  const base = gen();
  const refused = (text: string) => {
    const r = checkWorkflow(text);
    expect(r.yaml_error?.message).toMatch(/anchors, aliases and merge keys/);
    expect(r.yaml_error!.line).toBeGreaterThan(0);
    expect(r.violations).toEqual([]);
    return r;
  };

  it('refuses an alias used as a run value (expression smuggled through an anchor)', () => {
    const t = base.replace(
      'node .devdigest/runner/index.js',
      '*t',
    ).replace('jobs:', 'x-env: &t "${{ github.event.pull_request.title }}"\njobs:');
    refused(t);
  });

  it('refuses steps given as an alias (unpinned third-party action hidden)', () => {
    const t =
      'name: x\non: pull_request\npermissions:\n  contents: read\n  pull-requests: write\n' +
      'defs: &s\n  - uses: evil/thing@v1\njobs:\n  review:\n    runs-on: ubuntu-latest\n    steps: *s\n';
    refused(t);
  });

  it('refuses an anchor combined with a merge key', () => {
    const t = base.replace('jobs:', 'common: &c\n  runs-on: ubuntu-latest\njobs:').replace('    runs-on: ubuntu-latest', '    <<: *c');
    refused(t);
  });

  it('flags a non-scalar run, a non-scalar uses and non-sequence steps without anchors', () => {
    const head = 'name: x\non: pull_request\npermissions:\n  contents: read\n  pull-requests: write\njobs:\n  review:\n';
    expect(rules(head + '    steps: {a: b}\n')).toContain('third_party_action');
    expect(rules(head + '    steps:\n      - run: [echo, hi]\n')).toContain('expression_in_run');
    expect(rules(head + '    steps:\n      - uses: {a: b}\n')).toContain('third_party_action');
  });

  it('keeps the generated workflow clean', () => {
    const r = checkWorkflow(base);
    expect(r.yaml_error).toBeNull();
    expect(r.violations).toEqual([]);
  });
});

// Covers (appended, SPEC-04 gap tests): AC-37 the OpenRouter key reference exists only in the review
// step's env (never job-level, top-level, another step, or as a literal); AC-39 / AC-59 (workflow side)
// agent-controlled text never lands inside a `run:` block.
describe('secret reference placement (AC-37)', () => {
  const KEY_REF = '${{ secrets.OPENROUTER_API_KEY }}';
  type Doc = { env?: unknown; jobs: { review: { env?: unknown; steps: Step[] } } };
  const doc = (text: string) => YAML.parse(text) as Doc;

  it('references the key only in the review step env, and holds no key literal', () => {
    const text = gen();
    const d = doc(text);
    const [checkout, review, upload] = d.jobs.review.steps;

    // The review step passes the key through the secrets context.
    expect(review!.env!.OPENROUTER_API_KEY).toBe(KEY_REF);

    // The other steps carry no env that mentions the key.
    expect(JSON.stringify([checkout, upload])).not.toContain('OPENROUTER_API_KEY');

    // There is no top-level env block at all.
    expect(d.env).toBeUndefined();

    // There is no job-level env block at all.
    expect(d.jobs.review.env).toBeUndefined();

    // The secret reference occurs exactly once in the whole file.
    expect(text.split(KEY_REF).length - 1).toBe(1);

    // No literal OpenRouter key shape (sk-or-...) is embedded.
    expect(text).not.toMatch(/sk-or-v1-|sk-[A-Za-z0-9_-]{20,}/);
  });

  it('keeps the key out of run blocks, including for hostile agent names', () => {
    for (const name of ['${{ secrets.OPENROUTER_API_KEY }}', 'x\n      run: echo ${{ secrets.OPENROUTER_API_KEY }}', 'PR title $(curl evil)', '`id`; rm -rf /']) {
      const text = gen({ agentName: name });
      const d = doc(text);
      const runs = d.jobs.review.steps.map((s) => s.run).filter((r): r is string => typeof r === 'string');

      // Only the review step has a run block.
      expect(runs).toHaveLength(1);

      // The run block has no expression and no key name (the key is read from the step env by the runner).
      expect(runs[0]).not.toMatch(/\$\{\{|OPENROUTER_API_KEY/);

      // Agent-controlled text never reaches the shell script.
      expect(runs[0]).not.toContain('curl evil');

      // The key reference still occurs only once, so the name cannot add a second use.
      expect(text.split('${{ secrets.OPENROUTER_API_KEY }}').length - 1).toBe(1);

      // The result still passes the policy check.
      expect(checkWorkflow(text)).toEqual({ yaml_error: null, violations: [] });
    }
  });
});
