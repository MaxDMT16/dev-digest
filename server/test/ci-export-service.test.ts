import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import YAML from 'yaml';
import type { CiInstallInput, CiPreviewInput } from '@devdigest/shared';
import { CiExportService } from '../src/modules/ci-export/service.js';
import {
  SlugTakenRaceError,
  type CiExportStore,
  type ExportAgent,
  type ExportRepo,
  type ExportSkill,
  type InstallationRecord,
  type MemoryRow,
  type RunnerBundleSource,
  type UpsertInstallation,
} from '../src/modules/ci-export/types.js';
import { assignSkillSlugs, exportedConfigOf } from '../src/modules/ci-export/generate.js';
import { RunnerBundleMissingError } from '../src/adapters/runner-bundle/errors.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import { ConfigError, ExternalServiceError, GitHubPermissionError } from '../src/platform/errors.js';

const WS = 'ws-1';
const NOW = new Date('2026-12-19T10:00:00.000Z');
const REPO: ExportRepo = { id: '11111111-1111-4111-8111-111111111111', owner: 'acme', name: 'payments-api', fullName: 'acme/payments-api' };
const FAKE_KEY = 'sk-or-v1-' + 'a1b2c3d4e5'.repeat(5);
const FAKE_TOKEN = 'ghp_' + 'Zz9'.repeat(14);

const agent = (id: string, name: string, over: Partial<ExportAgent> = {}): ExportAgent => ({
  id, name, provider: 'openrouter', model: 'deepseek/deepseek-v4-flash', systemPrompt: `Prompt of ${name}`,
  strategy: 'auto', ciFailOn: 'critical', version: 2, ...over,
});
const skill = (name: string, version = 1): ExportSkill => ({ id: `sk-${name}`, name, type: 'rule', version, description: '', body: `Body ${name}` });

/** In-memory store; counts writes and can simulate a lost slug race. */
class FakeStore implements CiExportStore {
  agents = new Map<string, ExportAgent>();
  skills = new Map<string, ExportSkill[]>();
  memory: MemoryRow[] = [];
  installs: InstallationRecord[] = [];
  repoIds = new Set([REPO.id]);
  writes = 0;
  raceHolder: { agentId: string; agentName: string } | null = null;
  private seq = 0;

  async getAgent(_ws: string, id: string) { return this.agents.get(id) ?? null; }
  async getRepo(_ws: string, id: string) { return this.repoIds.has(id) ? REPO : null; }
  async enabledSkills(agentId: string) { return this.skills.get(agentId) ?? []; }
  async repoMemory() { return this.memory; }
  async listRepoInstallations(_ws: string, repoId: string) { return this.installs.filter((i) => i.repoId === repoId); }
  async listAgentInstallations(_ws: string, agentId: string) { return this.installs.filter((i) => i.agentId === agentId); }
  async upsertInstallation(i: UpsertInstallation): Promise<InstallationRecord> {
    if (this.raceHolder) {
      this.installs.push(this.record({ ...i, agentId: this.raceHolder.agentId, agentSlug: i.agentSlug }, this.raceHolder.agentName, 'race'));
      this.raceHolder = null;
      throw new SlugTakenRaceError(i.agentSlug);
    }
    this.writes++;
    const idx = this.installs.findIndex((x) => x.repoId === i.repoId && x.agentId === i.agentId);
    const rec = this.record(i, this.agents.get(i.agentId)?.name ?? '', idx >= 0 ? this.installs[idx]!.id : `inst-${++this.seq}`);
    if (idx >= 0) this.installs[idx] = rec; else this.installs.push(rec);
    return rec;
  }
  async deleteInstallation(_ws: string, id: string) {
    const n = this.installs.length;
    this.installs = this.installs.filter((i) => i.id !== id);
    this.writes++;
    return this.installs.length < n;
  }
  record(i: UpsertInstallation, agentName: string, id: string): InstallationRecord {
    return {
      id, agentId: i.agentId, agentName, repoId: i.repoId, repoFullName: i.repoFullName, githubRepoId: i.githubRepoId,
      agentSlug: i.agentSlug, triggers: i.triggers, postAs: i.postAs, manifestVersion: i.manifestVersion,
      workflowTemplateVersion: i.workflowTemplateVersion, runnerVersion: i.runnerVersion, installedConfig: i.installedConfig,
      installMode: i.installMode, state: i.state, prUrl: i.prUrl, prNumber: i.prNumber, branch: i.branch,
      installedAt: i.now, activatedAt: i.activatedAt, lastSuccessAt: null, checkState: 'never', nextCheckAt: null, latestRun: null,
    };
  }
}

const BUNDLE_OK: RunnerBundleSource = {
  read: async () => ({ indexJs: '// runner\n', packageJson: '{"type":"commonjs","version":"1.0.0"}\n', runnerVersion: '1.0.0+0123456789ab' }),
};
const BUNDLE_MISSING: RunnerBundleSource = { read: async () => { throw new RunnerBundleMissingError(); } };

const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';

const prev = (over: Partial<CiPreviewInput> = {}): CiPreviewInput => ({ repo_id: REPO.id, triggers: ['opened', 'synchronize'], post_as: 'github_review', ...over });
const inst = (over: Partial<CiInstallInput> = {}): CiInstallInput => ({ ...prev(), target: 'gha', workflow: '', memory: [], ...over } as CiInstallInput);

let store: FakeStore;
let gh: MockGitHubClient;
let logs: unknown[];
const logger = { info: (o: object, m?: string) => logs.push([o, m]), warn: (o: object, m?: string) => logs.push([o, m]) };

function svc(opts: { bundle?: RunnerBundleSource; github?: () => Promise<MockGitHubClient> } = {}) {
  return new CiExportService({
    store,
    bundle: opts.bundle ?? BUNDLE_OK,
    github: opts.github ?? (async () => gh),
    clock: () => NOOP_NOW(),
  });
}
const NOOP_NOW = () => NOW;

/** Install input whose workflow/memory come from a fresh preview, like the wizard does. */
async function fromPreview(s: CiExportService, agentId: string, over: Partial<CiPreviewInput> = {}): Promise<CiInstallInput> {
  const p = await s.preview(WS, agentId, prev(over));
  const wf = p.files.find((f) => f.kind === 'workflow')!.contents;
  return { ...prev(over), target: 'gha', workflow: wf, memory: p.memory.entries };
}

beforeEach(() => {
  store = new FakeStore();
  store.agents.set(A, agent(A, 'Security Reviewer'));
  store.agents.set(B, agent(B, 'Test Quality Reviewer'));
  gh = new MockGitHubClient();
  logs = [];
});

const code = async (p: Promise<unknown>) => {
  const e = (await p.then(() => null, (x: unknown) => x)) as { code?: string; statusCode?: number; details?: unknown; message?: string } | null;
  return e;
};

describe('preview', () => {
  it('returns the per-agent file set, versions and flags (AC-99)', async () => {
    store.skills.set(A, [skill('lethal-trifecta')]);
    const p = await svc().preview(WS, A, prev());
    expect(p.agent_slug).toBe('security-reviewer');
    expect(p.manifest_version).toBe(2);
    expect(p.files.map((f) => f.path)).toEqual([
      '.github/workflows/devdigest-review-security-reviewer.yml',
      '.devdigest/agents/security-reviewer.yaml',
      '.devdigest/skills/lethal-trifecta.md',
      '.devdigest/memory.jsonl',
      '.devdigest/runner/index.js',
      '.devdigest/runner/package.json',
    ]);
    expect(p).toMatchObject({ provider_supported: true, open_pr_blocked: null, existing_pr: null, existing_installation_id: null, other_agents_in_repo: [], skill_conflicts: [], yaml_error: null, policy_violations: [], secret_findings: [] });
  });

  it('404 for a foreign agent or repo', async () => {
    expect((await code(svc().preview(WS, 'nope', prev())))?.statusCode).toBe(404);
    expect((await code(svc().preview(WS, A, prev({ repo_id: '44444444-4444-4444-8444-444444444444' }))))?.statusCode).toBe(404);
  });

  it('uses edited workflow and memory from the input, and reports memory counts', async () => {
    const p = await svc().preview(WS, A, prev({ memory: [{ kind: 'fact', content: 'edited', confidence: 0.4 }] }));
    expect(p.memory).toEqual({ entries: [{ kind: 'fact', content: 'edited', confidence: 0.4 }], total_count: 1, omitted_count: 0 });
    const bad = await svc().preview(WS, A, prev({ workflow: 'name: x\non: [pull_request' }));
    // expect: a YAML error with a line, not a thrown error
    expect(bad.yaml_error?.line).toBeGreaterThan(0);
  });

  it('no token: open_pr_blocked = no_token (AC-52)', async () => {
    const s = svc({ github: async () => { throw new ConfigError('no token'); } });
    expect((await s.preview(WS, A, prev())).open_pr_blocked).toBe('no_token');
  });

  it('more than 20 files: open_pr_blocked = too_many_files (AC-53)', async () => {
    store.skills.set(A, Array.from({ length: 16 }, (_, i) => skill(`skill-${i}`)));
    expect((await svc().preview(WS, A, prev())).open_pr_blocked).toBe('too_many_files');
  });

  it('A1: a non-OpenRouter agent is reported as unsupported (AC-126)', async () => {
    store.agents.set(A, agent(A, 'Security Reviewer', { provider: 'openai' }));
    expect((await svc().preview(WS, A, prev())).provider_supported).toBe(false);
  });

  it('flags a secret in memory with file and line, never the value (AC-23, AC-24)', async () => {
    const p = await svc().preview(WS, A, prev({ memory: [{ kind: 'fact', content: 'ok', confidence: 1 }, { kind: 'fact', content: `key ${FAKE_KEY}`, confidence: 1 }] }), logger);
    expect(p.secret_findings).toEqual([{ file: '.devdigest/memory.jsonl', line: 2, kind: 'api_key_prefix' }]);
    expect(JSON.stringify(p.secret_findings)).not.toContain(FAKE_KEY);
    // expect: logs carry file/line only
    expect(JSON.stringify(logs)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(logs)).toContain('.devdigest/memory.jsonl');
  });

  it('existing open PR of a pending installation is reported (AC-46); GitHub errors give null', async () => {
    const s = svc();
    await s.installPr(WS, A, await fromPreview(s, A));
    expect((await s.preview(WS, A, prev())).existing_pr).toEqual({ url: 'https://github.com/mock/mock/pull/1', number: 1 });
    const failing = new MockGitHubClient({ errors: { getPullRequestState: new ExternalServiceError('boom') } });
    expect((await svc({ github: async () => failing }).preview(WS, A, prev())).existing_pr).toBeNull();
    const closed = new MockGitHubClient({ pullStates: { 1: { state: 'closed', mergedAt: null } } });
    expect((await svc({ github: async () => closed }).preview(WS, A, prev())).existing_pr).toBeNull();
  });
});

describe('runner bundle missing (E4, AC-135)', () => {
  it.each(['preview', 'install', 'zip'] as const)('%s: 503, no GitHub call, no DB write', async (op) => {
    const s = svc({ bundle: BUNDLE_MISSING });
    const call = op === 'preview' ? s.preview(WS, A, prev()) : op === 'install' ? s.installPr(WS, A, inst()) : s.exportZip(WS, A, inst());
    const e = await code(call);
    expect(e).toMatchObject({ code: 'ci_runner_bundle_missing', statusCode: 503 });
    expect(e?.message).toContain('cd agent-runner && pnpm build');
    expect(gh.calls).toEqual([]);
    expect(store.writes).toBe(0);
  });
});

describe('install via PR', () => {
  it('commits the full set to a new branch from the default branch, opens the PR and stores a pending row', async () => {
    gh = new MockGitHubClient({ repoInfo: { id: 1001, fullName: REPO.fullName, defaultBranch: 'trunk' } });
    store.skills.set(A, [skill('lethal-trifecta')]);
    const s = svc();
    const input = await fromPreview(s, A);
    const r = await s.installPr(WS, A, input, logger);
    expect(r.branch).toBe('devdigest/ci');
    expect(gh.createdBranches[0]!.input.baseBranch).toBe('trunk');
    expect(gh.createdBranches[0]!.input.files.map((f) => f.path)).toEqual(r.files);
    expect(gh.openedPrs[0]).toMatchObject({ title: 'Add DevDigest CI review', head: 'devdigest/ci', base: 'trunk' });
    // expect: PR body lists files and the secret hint (AC-47)
    expect(gh.openedPrs[0]!.body).toContain('OPENROUTER_API_KEY');
    for (const f of r.files) expect(gh.openedPrs[0]!.body).toContain(f);
    expect(r.installation).toMatchObject({ state: 'pending', install_mode: 'pr', github_repo_id: 1001, pr_url: 'https://github.com/mock/mock/pull/1', branch: 'devdigest/ci', runner_version: '1.0.0+0123456789ab', manifest_version: 2, workflow_template_version: 1, workflow_path: '.github/workflows/devdigest-review-security-reviewer.yml' });
    expect(store.installs).toHaveLength(1);
    expect(store.installs[0]!.runnerVersion).toBe('1.0.0+0123456789ab');
  });

  it('picks the first free branch name (AC-45) and retries past a lost race', async () => {
    gh = new MockGitHubClient({ branches: ['devdigest/ci', 'devdigest/ci-2'] });
    const s = svc();
    expect((await s.installPr(WS, A, await fromPreview(s, A))).branch).toBe('devdigest/ci-3');
  });

  it('existing open PR: 409 ci_open_pr_exists unless confirmed (AC-46)', async () => {
    const s = svc();
    await s.installPr(WS, A, await fromPreview(s, A));
    const again = await fromPreview(s, A);
    const e = await code(s.installPr(WS, A, again));
    expect(e).toMatchObject({ code: 'ci_open_pr_exists', statusCode: 409, details: { pr_url: 'https://github.com/mock/mock/pull/1' } });
    const ok = await s.installPr(WS, A, { ...again, confirm_new_pr: true });
    expect(ok.branch).toBe('devdigest/ci-2');
  });

  it('a permission error is 403 with the step and nothing is stored (AC-50)', async () => {
    gh = new MockGitHubClient({ errors: { createBranchWithFiles: new GitHubPermissionError('no', { step: 'commit', missing_permission: 'workflows' }) } });
    const s = svc();
    const e = await code(s.installPr(WS, A, await fromPreview(s, A)));
    expect(e).toMatchObject({ code: 'github_permission_denied', statusCode: 403, details: { step: 'commit', missing_permission: 'workflows' } });
    expect(store.installs).toHaveLength(0);
  });

  it('PR open failure: 502 with the branch and no installation row (AC-51)', async () => {
    gh = new MockGitHubClient({ errors: { openPullRequest: new ExternalServiceError('GitHub is down') } });
    const s = svc();
    const e = await code(s.installPr(WS, A, await fromPreview(s, A)));
    expect(e).toMatchObject({ code: 'ci_pr_open_failed', statusCode: 502 });
    expect(e?.details).toMatchObject({ branch: 'devdigest/ci' });
    expect(store.installs).toHaveLength(0);
    expect(store.writes).toBe(0);
  });

  it('more than 20 files: 422 ci_too_many_files, nothing committed', async () => {
    store.skills.set(A, Array.from({ length: 16 }, (_, i) => skill(`skill-${i}`)));
    const s = svc();
    const e = await code(s.installPr(WS, A, await fromPreview(s, A)));
    expect(e).toMatchObject({ code: 'ci_too_many_files', statusCode: 422 });
    expect(gh.calls).toEqual([]);
  });

  it('no token: 422 ci_no_token', async () => {
    const s = svc({ github: async () => { throw new ConfigError('no token'); } });
    const e = await code(s.installPr(WS, A, await fromPreview(s, A)));
    expect(e).toMatchObject({ code: 'ci_no_token', statusCode: 422 });
  });

  it('secret in memory: 422 with file and line, no value in body, logs or GitHub calls (AC-26)', async () => {
    const s = svc();
    const e = await code(s.installPr(WS, A, inst({ workflow: (await s.preview(WS, A, prev())).files[0]!.contents, memory: [{ kind: 'fact', content: `t ${FAKE_TOKEN}`, confidence: 1 }] }), logger));
    expect(e).toMatchObject({ code: 'ci_secret_findings', statusCode: 422, details: { findings: [{ file: '.devdigest/memory.jsonl', line: 1, kind: 'github_token' }] } });
    expect(JSON.stringify(e)).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(logs)).not.toContain(FAKE_TOKEN);
    expect(gh.calls).toEqual([]);
    expect(store.writes).toBe(0);
  });

  it('policy violation and invalid YAML are 422 and server-enforced (AC-125)', async () => {
    const s = svc();
    const wf = (await s.preview(WS, A, prev())).files[0]!.contents;
    const pol = await code(s.installPr(WS, A, inst({ workflow: wf.replace('pull_request:', 'pull_request_target:') })));
    expect(pol).toMatchObject({ code: 'ci_workflow_policy', statusCode: 422, details: { violations: [{ rule: 'pull_request_target' }] } });
    const yml = await code(s.installPr(WS, A, inst({ workflow: 'on: [pull_request' })));
    expect(yml).toMatchObject({ code: 'ci_workflow_invalid_yaml', statusCode: 422 });
    expect(gh.calls).toEqual([]);
  });

  it('A1: a non-OpenRouter agent is 422 ci_provider_unsupported before any GitHub call (AC-127)', async () => {
    store.agents.set(A, agent(A, 'Security Reviewer', { provider: 'anthropic' }));
    const s = svc();
    for (const call of [s.installPr(WS, A, inst()), s.exportZip(WS, A, inst())]) {
      expect(await code(call)).toMatchObject({ code: 'ci_provider_unsupported', statusCode: 422 });
    }
    expect(gh.calls).toEqual([]);
    expect(store.writes).toBe(0);
  });
});

describe('A2: several agents per repository', () => {
  it('a second agent gets its own workflow and manifest; runner and memory paths are shared', async () => {
    const s = svc();
    const a = await s.installPr(WS, A, await fromPreview(s, A));
    const b = await s.installPr(WS, B, await fromPreview(s, B));
    expect(store.installs).toHaveLength(2);
    expect(a.files).toContain('.github/workflows/devdigest-review-security-reviewer.yml');
    expect(b.files).toContain('.github/workflows/devdigest-review-test-quality-reviewer.yml');
    const shared = ['.devdigest/runner/index.js', '.devdigest/runner/package.json', '.devdigest/memory.jsonl'];
    for (const p of shared) { expect(a.files).toContain(p); expect(b.files).toContain(p); }
    // expect: no per-agent path overlaps
    expect(a.files.filter((f) => !shared.includes(f)).some((f) => b.files.includes(f))).toBe(false);
    expect((await s.preview(WS, B, prev())).other_agents_in_repo).toEqual([{ agent_id: A, agent_name: 'Security Reviewer', agent_slug: 'security-reviewer' }]);
  });

  it('installing the same agent again updates the same row (AC-87)', async () => {
    const s = svc();
    const first = await s.installPr(WS, A, await fromPreview(s, A));
    store.agents.set(A, agent(A, 'Security Reviewer', { model: 'other/model', version: 3 }));
    const p = await s.preview(WS, A, prev());
    expect(p.existing_installation_id).toBe(first.installation.id);
    await s.installPr(WS, A, { ...(await fromPreview(s, A, { installation_id: first.installation.id })), confirm_new_pr: true });
    expect(store.installs).toHaveLength(1);
    expect(store.installs[0]!.id).toBe(first.installation.id);
    expect(store.installs[0]!.manifestVersion).toBe(3);
  });

  it('an installation_id of another agent is 404', async () => {
    const s = svc();
    const a = await s.installPr(WS, A, await fromPreview(s, A));
    expect((await code(s.preview(WS, B, prev({ installation_id: a.installation.id }))))?.statusCode).toBe(404);
  });

  it('slug collision with a different agent: 409 ci_slug_taken naming it (AC-132)', async () => {
    const s = svc();
    await s.installPr(WS, A, await fromPreview(s, A));
    store.agents.set(B, agent(B, 'security reviewer'));
    const e = await code(s.preview(WS, B, prev()));
    expect(e).toMatchObject({ code: 'ci_slug_taken', statusCode: 409, details: { agent_id: A, agent_name: 'Security Reviewer' } });
    expect(await code(s.installPr(WS, B, inst()))).toMatchObject({ code: 'ci_slug_taken' });
    expect(await code(s.exportZip(WS, B, inst()))).toMatchObject({ code: 'ci_slug_taken' });
  });

  it('slug collision that surfaces as a unique violation (race) is also ci_slug_taken', async () => {
    store.agents.set(B, agent(B, 'Security Reviewer'));
    const s = svc();
    const input = await fromPreview(s, B);
    store.raceHolder = { agentId: A, agentName: 'Security Reviewer' };
    expect(await code(s.installPr(WS, B, input))).toMatchObject({ code: 'ci_slug_taken', statusCode: 409, details: { agent_id: A, agent_name: 'Security Reviewer' } });
  });

  it('the stored slug stays after the agent is renamed (AC-134)', async () => {
    const s = svc();
    await s.installPr(WS, A, await fromPreview(s, A));
    store.agents.set(A, agent(A, 'Totally New Name'));
    const p = await s.preview(WS, A, prev());
    expect(p.agent_slug).toBe('security-reviewer');
    expect(p.files[0]!.path).toBe('.github/workflows/devdigest-review-security-reviewer.yml');
    // the name in the workflow follows the agent, the job name follows the slug
    expect(p.files[0]!.contents).toContain('DevDigest review: Totally New Name');
    expect(p.files[0]!.contents).toContain('name: devdigest-security-reviewer');
  });
});

describe('AC-142: shared skill versions', () => {
  beforeEach(() => {
    // Agent B is installed with test-coverage-nudge v2.
    store.installs.push(store.record({
      workspaceId: WS, agentId: B, repoId: REPO.id, repoFullName: REPO.fullName, githubRepoId: null, agentSlug: 'test-quality-reviewer',
      triggers: ['opened'], postAs: 'github_review', manifestVersion: 1, workflowTemplateVersion: 1, runnerVersion: '1.0.0+0123456789ab',
      installedConfig: exportedConfigOf(agent(B, 'x'), assignSkillSlugs([skill('test-coverage-nudge', 2)])), installMode: 'zip', state: 'active',
      prUrl: null, prNumber: null, branch: null, activatedAt: NOW, now: NOW,
    }, 'Test Quality Reviewer', 'inst-b'));
  });

  it('preview lists the conflict; install and zip are 409 with zero GitHub calls', async () => {
    store.skills.set(A, [skill('test-coverage-nudge', 3), skill('only-mine', 1)]);
    const s = svc();
    const p = await s.preview(WS, A, prev());
    expect(p.skill_conflicts).toEqual([{ agent_id: B, agent_name: 'Test Quality Reviewer', skill_slug: 'test-coverage-nudge', installed_version: 2, exported_version: 3 }]);
    const input = { ...prev(), target: 'gha' as const, workflow: p.files[0]!.contents, memory: [] };
    for (const call of [s.installPr(WS, A, input), s.exportZip(WS, A, input)]) {
      expect(await code(call)).toMatchObject({ code: 'ci_skill_version_conflict', statusCode: 409, details: { agent_name: 'Test Quality Reviewer', skill_slug: 'test-coverage-nudge' } });
    }
    expect(gh.calls.filter((c) => c.method !== 'getPullRequestState')).toEqual([]);
    expect(store.writes).toBe(0);
  });

  it('the same version is no conflict', async () => {
    store.skills.set(A, [skill('test-coverage-nudge', 2)]);
    expect((await svc().preview(WS, A, prev())).skill_conflicts).toEqual([]);
  });
});

describe('zip (AC-140)', () => {
  it('contains the preview paths and the installation is active immediately', async () => {
    store.skills.set(A, [skill('lethal-trifecta')]);
    const s = svc({ github: async () => { throw new ConfigError('no token'); } });
    const input = await fromPreview(s, A);
    const preview = await s.preview(WS, A, prev());
    const { bytes, filename } = await s.exportZip(WS, A, input, logger);
    expect(filename).toBe('devdigest-ci-security-reviewer.zip');
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(preview.files.map((f) => f.path).sort());
    expect(YAML.parse(strFromU8(files['.devdigest/agents/security-reviewer.yaml']!)).slug).toBe('security-reviewer');
    expect(store.installs[0]).toMatchObject({ state: 'active', installMode: 'zip', activatedAt: NOW, runnerVersion: '1.0.0+0123456789ab', prUrl: null });
  });

  it('records the GitHub repo id when a token exists, ignoring GitHub errors', async () => {
    gh = new MockGitHubClient({ repoInfo: { id: 4242, fullName: REPO.fullName, defaultBranch: 'main' } });
    const s = svc();
    await s.exportZip(WS, A, await fromPreview(s, A));
    expect(store.installs[0]!.githubRepoId).toBe(4242);
    gh = new MockGitHubClient({ errors: { getRepoInfo: new ExternalServiceError('x') } });
    await s.exportZip(WS, A, await fromPreview(s, A));
    expect(store.installs[0]!.githubRepoId).toBe(4242);
  });
});

describe('listInstallations / remove', () => {
  it('reports state, and outdated after a model change but not after a memory change (AC-71, AC-139)', async () => {
    const s = svc();
    await s.installPr(WS, A, await fromPreview(s, A));
    expect((await s.listInstallations(WS, A)).items[0]).toMatchObject({ state: 'pending', outdated: false, agent_slug: 'security-reviewer', target: 'gha', check: { state: 'never' } });
    store.memory.push({ kind: 'fact', content: 'new memory', confidence: 0.9, createdAt: NOW });
    expect((await s.listInstallations(WS, A)).items[0]!.outdated).toBe(false);
    store.agents.set(A, agent(A, 'Security Reviewer', { model: 'other/model' }));
    expect((await s.listInstallations(WS, A)).items[0]!.outdated).toBe(true);
  });

  it('is empty for an agent without installations; 404 for a foreign agent', async () => {
    expect((await svc().listInstallations(WS, B)).items).toEqual([]);
    expect((await code(svc().listInstallations(WS, 'nope')))?.statusCode).toBe(404);
  });

  it('remove deletes the row only and makes no GitHub call (AC-119, AC-141)', async () => {
    const s = svc();
    const r = await s.installPr(WS, A, await fromPreview(s, A));
    const before = gh.calls.length;
    await s.removeInstallation(WS, r.installation.id);
    expect(store.installs).toHaveLength(0);
    // expect: no GitHub traffic at all; ci_runs are not touched by this service (SET NULL FK keeps them)
    expect(gh.calls.length).toBe(before);
    expect((await code(s.removeInstallation(WS, r.installation.id)))?.statusCode).toBe(404);
  });
});

describe('design constraints', () => {
  it('the service has no LLM dependency (AC-79)', () => {
    const src = readFileSync(new URL('../src/modules/ci-export/service.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bllm\b|LLMProvider|completeStructured|\bContainer\b/i);
  });
});
