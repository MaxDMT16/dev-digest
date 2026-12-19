import { zipSync, strToU8 } from 'fflate';
import {
  CI_MAX_PR_FILES,
  CI_PR_TITLE,
  CI_SLUG_RE,
  CiCheckState,
  ciWorkflowPath,
  type CiFile,
  type CiInstallation,
  type CiInstallationList,
  type CiInstallInput,
  type CiInstallResult,
  type CiPreview,
  type CiPreviewInput,
  type GitHubClient,
  type SecretFinding,
  type WorkflowPolicyViolation,
  type YamlError,
} from '@devdigest/shared';
import {
  AppError,
  BranchExistsError,
  ConfigError,
  ConflictError,
  GitHubPermissionError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.js';
import { candidateBranches } from './branch.js';
import { BRANCH_BASE, CI_PR_COMMIT_MESSAGE } from './constants.js';
import {
  agentSlugOf,
  applyMemoryCap,
  assignSkillSlugs,
  buildFileSet,
  capInOrder,
  exportedConfigOf,
  isOutdated,
  type CappedMemory,
} from './generate.js';
import { checkWorkflow } from './policy.js';
import { buildPrBody } from './pr-body.js';
import { scanFiles } from './scan.js';
import {
  SlugTakenRaceError,
  type CiExportStore,
  type CiLogger,
  type ExportAgent,
  type ExportRepo,
  type GetGitHub,
  type InstallationRecord,
  type InstalledConfig,
  type RunnerBundleSource,
  type SluggedSkill,
} from './types.js';
import { WORKFLOW_TEMPLATE_VERSION, renderWorkflow } from './workflow.js';

export interface CiExportDeps {
  store: CiExportStore;
  bundle: RunnerBundleSource;
  github: GetGitHub;
  clock: () => Date;
}

/** 409 with a domain code (`ConflictError` hard-codes `conflict`; server/INSIGHTS.md). */
function domainConflict(code: string, message: string, details: unknown): ConflictError {
  return Object.assign(new ConflictError(message, details), { code });
}

const NOOP_LOGGER: CiLogger = { info() {}, warn() {} };

type SkillConflict = CiPreview['skill_conflicts'][number];

/** Everything computed from the studio state + input; no GitHub involved. */
interface Prepared {
  agent: ExportAgent;
  repo: ExportRepo;
  slug: string;
  bundle: { indexJs: string; packageJson: string; runnerVersion: string };
  existing: InstallationRecord | null;
  skills: SluggedSkill[];
  memory: CappedMemory;
  files: CiFile[];
  secretFindings: SecretFinding[];
  violations: WorkflowPolicyViolation[];
  yamlError: YamlError | null;
  providerSupported: boolean;
  otherAgents: CiPreview['other_agents_in_repo'];
  skillConflicts: SkillConflict[];
  slugTaken: { agent_id: string; agent_name: string } | null;
  config: InstalledConfig;
}

export class CiExportService {
  constructor(private deps: CiExportDeps) {}

  // ---------------------------------------------------------------- preview

  async preview(
    workspaceId: string,
    agentId: string,
    input: CiPreviewInput,
    log: CiLogger = NOOP_LOGGER,
  ): Promise<CiPreview> {
    const p = await this.prepare(workspaceId, agentId, input);
    if (p.slugTaken) throw this.slugTakenError(p.slugTaken);

    let openPrBlocked: CiPreview['open_pr_blocked'] = null;
    let existingPr: CiPreview['existing_pr'] = null;
    const gh = await this.tryGithub();
    if (!gh) openPrBlocked = 'no_token';
    else if (p.files.length > CI_MAX_PR_FILES) openPrBlocked = 'too_many_files';
    if (gh) existingPr = await this.findExistingPr(gh, p.existing, p.repo);

    this.logFindings(log, 'preview', p);
    return {
      agent_slug: p.slug,
      manifest_version: p.agent.version,
      workflow_template_version: WORKFLOW_TEMPLATE_VERSION,
      repo: { id: p.repo.id, full_name: p.repo.fullName },
      files: p.files,
      memory: p.memory,
      secret_findings: p.secretFindings,
      policy_violations: p.violations,
      yaml_error: p.yamlError,
      provider_supported: p.providerSupported,
      open_pr_blocked: openPrBlocked,
      existing_pr: existingPr,
      existing_installation_id: p.existing?.id ?? null,
      other_agents_in_repo: p.otherAgents,
      skill_conflicts: p.skillConflicts,
    };
  }

  // ---------------------------------------------------------------- install (PR)

  async installPr(
    workspaceId: string,
    agentId: string,
    input: CiInstallInput,
    log: CiLogger = NOOP_LOGGER,
  ): Promise<CiInstallResult> {
    const p = await this.prepare(workspaceId, agentId, input);
    this.assertInstallable(p, log);
    if (p.files.length > CI_MAX_PR_FILES) {
      throw new AppError(
        'ci_too_many_files',
        `The export has ${p.files.length} files; a pull request is limited to ${CI_MAX_PR_FILES}. Download the zip instead.`,
        422,
        { count: p.files.length, max: CI_MAX_PR_FILES },
      );
    }

    let gh: GitHubClient;
    try {
      gh = await this.deps.github();
    } catch (err) {
      if (err instanceof ConfigError) {
        throw new AppError('ci_no_token', 'No GitHub token is configured. Add one in Settings, or download the zip.', 422);
      }
      throw err;
    }
    const ref = { owner: p.repo.owner, name: p.repo.name };
    const info = await gh.getRepoInfo(ref);

    if (!input.confirm_new_pr) {
      const existingPr = await this.findExistingPr(gh, p.existing, p.repo);
      if (existingPr) {
        throw domainConflict('ci_open_pr_exists', 'An open DevDigest CI pull request already exists for this agent', {
          pr_url: existingPr.url,
        });
      }
    }

    const paths = p.files.map((f) => f.path);
    let branch: string | null = null;
    for (const name of candidateBranches()) {
      if (await gh.branchExists(ref, name)) continue;
      try {
        const created = await gh.createBranchWithFiles(ref, {
          baseBranch: info.defaultBranch,
          newBranch: name,
          message: CI_PR_COMMIT_MESSAGE,
          files: p.files.map((f) => ({ path: f.path, contents: f.contents })),
        });
        branch = created.branch;
        break;
      } catch (err) {
        if (err instanceof BranchExistsError) continue; // lost a race for this name: try the next
        throw err;
      }
    }
    if (!branch) {
      throw new ConflictError('No free branch name is left for the DevDigest CI pull request', {
        base: BRANCH_BASE,
      });
    }

    let pr: { url: string; number: number };
    try {
      pr = await gh.openPullRequest(ref, {
        title: CI_PR_TITLE,
        head: branch,
        base: info.defaultBranch,
        body: buildPrBody({ agentName: p.agent.name, slug: p.slug, files: paths }),
      });
    } catch (err) {
      // The branch exists but there is no PR and no installation (AC-51).
      if (err instanceof GitHubPermissionError) {
        throw new AppError(err.code, err.message, err.statusCode, {
          ...(err.details as object),
          branch,
        });
      }
      throw new AppError(
        'ci_pr_open_failed',
        'The branch was created but the pull request could not be opened',
        502,
        { branch, message: err instanceof Error ? err.message.slice(0, 300) : 'unknown error' },
      );
    }

    const record = await this.upsert(p, workspaceId, input, {
      installMode: 'pr',
      state: 'pending',
      githubRepoId: info.id,
      prUrl: pr.url,
      prNumber: pr.number,
      branch,
      activatedAt: null,
    });
    log.info({ files: paths.length, memory_entries: p.memory.entries.length, repo: p.repo.fullName }, 'ci-export: installed via PR');
    const agent = await this.currentConfig(workspaceId, p.agent);
    return {
      installation: this.toDto(record, isOutdated(record.installedConfig, agent)),
      pr_url: pr.url,
      branch,
      files: paths,
    };
  }

  // ---------------------------------------------------------------- zip

  async exportZip(
    workspaceId: string,
    agentId: string,
    input: CiInstallInput,
    log: CiLogger = NOOP_LOGGER,
  ): Promise<{ bytes: Uint8Array; filename: string }> {
    const p = await this.prepare(workspaceId, agentId, input);
    this.assertInstallable(p, log);

    // A zip needs no token; the GitHub repo id is only a bonus for the sync backfill.
    let githubRepoId: number | null = p.existing?.githubRepoId ?? null;
    const gh = await this.tryGithub();
    if (gh) {
      try {
        githubRepoId = (await gh.getRepoInfo({ owner: p.repo.owner, name: p.repo.name })).id;
      } catch {
        /* ignored: the id is backfilled by sync */
      }
    }

    const data: Record<string, Uint8Array> = {};
    for (const f of p.files) data[f.path] = strToU8(f.contents);
    const bytes = zipSync(data);

    // AC-140: a zip install is active immediately.
    await this.upsert(p, workspaceId, input, {
      installMode: 'zip',
      state: 'active',
      githubRepoId,
      prUrl: null,
      prNumber: null,
      branch: null,
      activatedAt: this.deps.clock(),
    });
    log.info({ files: p.files.length, memory_entries: p.memory.entries.length, repo: p.repo.fullName }, 'ci-export: zip exported');
    return { bytes, filename: `devdigest-ci-${p.slug}.zip` };
  }

  // ---------------------------------------------------------------- installations

  async listInstallations(workspaceId: string, agentId: string): Promise<CiInstallationList> {
    const agent = await this.deps.store.getAgent(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    const [skills, rows] = await Promise.all([
      this.deps.store.enabledSkills(agent.id),
      this.deps.store.listAgentInstallations(workspaceId, agentId),
    ]);
    const current = exportedConfigOf(agent, assignSkillSlugs(skills));
    return {
      agent_slug: agentSlugOf(agent.name),
      items: rows.map((r) => this.toDto(r, isOutdated(r.installedConfig, current))),
    };
  }

  /** AC-119, AC-141: deletes the studio row only; no GitHub call, runs are kept. */
  async removeInstallation(workspaceId: string, id: string): Promise<void> {
    const deleted = await this.deps.store.deleteInstallation(workspaceId, id);
    if (!deleted) throw new NotFoundError('Installation not found');
  }

  // ---------------------------------------------------------------- internals

  private async prepare(workspaceId: string, agentId: string, input: CiPreviewInput): Promise<Prepared> {
    const { store } = this.deps;
    const [agent, repo] = await Promise.all([
      store.getAgent(workspaceId, agentId),
      store.getRepo(workspaceId, input.repo_id),
    ]);
    if (!agent) throw new NotFoundError('Agent not found');
    if (!repo) throw new NotFoundError('Repository not found');

    // AC-135 / E4: before any GitHub call or DB write.
    const bundle = await this.deps.bundle.read();

    const repoInstalls = await store.listRepoInstallations(workspaceId, repo.id);
    const existing = repoInstalls.find((r) => r.agentId === agent.id) ?? null;
    if (input.installation_id && existing?.id !== input.installation_id) {
      throw new NotFoundError('Installation not found');
    }
    const others = repoInstalls.filter((r) => r.agentId !== agent.id);

    // A2: the stored slug sticks (also after a rename); otherwise derive it from the name.
    const slug = existing?.agentSlug ?? agentSlugOf(agent.name);
    if (!CI_SLUG_RE.test(slug)) throw new ValidationError('The agent name does not produce a valid slug');
    const holder = others.find((o) => o.agentSlug === slug);
    const slugTaken = holder ? { agent_id: holder.agentId, agent_name: holder.agentName } : null;

    const providerSupported = agent.provider === 'openrouter'; // A1

    const skills = assignSkillSlugs(await store.enabledSkills(agent.id));
    const skillConflicts = this.skillConflicts(others, skills);

    const memory: CappedMemory = input.memory
      ? capInOrder(input.memory)
      : applyMemoryCap(await store.repoMemory(workspaceId, repo.id));

    const workflow =
      input.workflow ??
      renderWorkflow({ slug, agentName: agent.name, triggers: input.triggers, postAs: input.post_as });

    const { files } = buildFileSet({ agent, slug, skills, workflow, memory: memory.entries, bundle });
    const policy = checkWorkflow(workflow);

    return {
      agent,
      repo,
      slug,
      bundle,
      existing,
      skills,
      memory,
      files,
      secretFindings: scanFiles(files),
      violations: policy.violations,
      yamlError: policy.yaml_error,
      providerSupported,
      otherAgents: others.map((o) => ({ agent_id: o.agentId, agent_name: o.agentName, agent_slug: o.agentSlug })),
      skillConflicts,
      slugTaken,
      config: exportedConfigOf(agent, skills),
    };
  }

  /** AC-142: same skill slug, different version, in another agent's installation in the repo. */
  private skillConflicts(others: InstallationRecord[], skills: SluggedSkill[]): SkillConflict[] {
    const out: SkillConflict[] = [];
    for (const o of others) {
      for (const s of skills) {
        const installed = o.installedConfig.skills.find((x) => x.slug === s.slug);
        if (installed && installed.version !== s.version) {
          out.push({
            agent_id: o.agentId,
            agent_name: o.agentName,
            skill_slug: s.slug,
            installed_version: installed.version,
            exported_version: s.version,
          });
        }
      }
    }
    return out;
  }

  /** Install/zip gate: every error here fires before any GitHub write. */
  private assertInstallable(p: Prepared, log: CiLogger): void {
    if (p.slugTaken) throw this.slugTakenError(p.slugTaken);
    if (!p.providerSupported) {
      throw new AppError(
        'ci_provider_unsupported',
        'Only agents that use OpenRouter can be exported to CI',
        422,
        { provider: p.agent.provider },
      );
    }
    if (p.skillConflicts.length > 0) {
      const c = p.skillConflicts[0]!;
      throw domainConflict(
        'ci_skill_version_conflict',
        `Agent "${c.agent_name}" already exports skill ${c.skill_slug} v${c.installed_version} to this repository`,
        c,
      );
    }
    if (p.yamlError) {
      throw new AppError('ci_workflow_invalid_yaml', 'The workflow is not valid YAML', 422, {
        yaml_error: p.yamlError,
      });
    }
    if (p.violations.length > 0) {
      throw new AppError('ci_workflow_policy', 'The workflow violates the CI policy', 422, {
        violations: p.violations,
      });
    }
    if (p.secretFindings.length > 0) {
      this.logFindings(log, 'install', p);
      throw new AppError('ci_secret_findings', 'The export contains credentials', 422, {
        findings: p.secretFindings,
      });
    }
  }

  private slugTakenError(h: { agent_id: string; agent_name: string }): ConflictError {
    return domainConflict('ci_slug_taken', `Another agent (${h.agent_name}) already uses this name in this repository`, h);
  }

  private async upsert(
    p: Prepared,
    workspaceId: string,
    input: CiPreviewInput,
    s: {
      installMode: 'pr' | 'zip';
      state: 'pending' | 'active';
      githubRepoId: number | null;
      prUrl: string | null;
      prNumber: number | null;
      branch: string | null;
      activatedAt: Date | null;
    },
  ): Promise<InstallationRecord> {
    try {
      return await this.deps.store.upsertInstallation({
        workspaceId,
        agentId: p.agent.id,
        repoId: p.repo.id,
        repoFullName: p.repo.fullName,
        agentSlug: p.slug,
        triggers: input.triggers,
        postAs: input.post_as,
        manifestVersion: p.agent.version,
        workflowTemplateVersion: WORKFLOW_TEMPLATE_VERSION,
        runnerVersion: p.bundle.runnerVersion,
        installedConfig: p.config,
        now: this.deps.clock(),
        ...s,
      });
    } catch (err) {
      if (err instanceof SlugTakenRaceError) {
        // Lost the race: name the holder (re-read), as the pre-check would have.
        const holder = (await this.deps.store.listRepoInstallations(workspaceId, p.repo.id)).find(
          (r) => r.agentSlug === p.slug && r.agentId !== p.agent.id,
        );
        throw this.slugTakenError({
          agent_id: holder?.agentId ?? '',
          agent_name: holder?.agentName ?? 'another agent',
        });
      }
      throw err;
    }
  }

  private async currentConfig(workspaceId: string, agent: ExportAgent): Promise<InstalledConfig> {
    const fresh = (await this.deps.store.getAgent(workspaceId, agent.id)) ?? agent;
    return exportedConfigOf(fresh, assignSkillSlugs(await this.deps.store.enabledSkills(agent.id)));
  }

  /** AC-46: a pending installation of this agent whose PR is still open. GitHub errors give null. */
  private async findExistingPr(
    gh: GitHubClient,
    existing: InstallationRecord | null,
    repo: ExportRepo,
  ): Promise<{ url: string; number: number } | null> {
    if (!existing || existing.state !== 'pending' || existing.prNumber === null || !existing.prUrl) return null;
    try {
      const st = await gh.getPullRequestState({ owner: repo.owner, name: repo.name }, existing.prNumber);
      return st.state === 'open' ? { url: existing.prUrl, number: existing.prNumber } : null;
    } catch {
      return null;
    }
  }

  /** The GitHub client, or null when no token is configured. Other errors propagate. */
  private async tryGithub(): Promise<GitHubClient | null> {
    try {
      return await this.deps.github();
    } catch (err) {
      if (err instanceof ConfigError) return null;
      throw err;
    }
  }

  /** Counts, plus file + line + kind of findings. Never contents or values (AC-27). */
  private logFindings(log: CiLogger, op: string, p: Prepared): void {
    log.info(
      {
        op,
        files: p.files.length,
        memory_entries: p.memory.entries.length,
        secret_findings: p.secretFindings.length,
        policy_violations: p.violations.length,
      },
      'ci-export: prepared',
    );
    for (const f of p.secretFindings) log.warn({ file: f.file, line: f.line, kind: f.kind }, 'ci-export: secret finding');
  }

  private toDto(r: InstallationRecord, outdated: boolean): CiInstallation {
    const check = CiCheckState.safeParse(r.checkState);
    return {
      id: r.id,
      agent_id: r.agentId,
      agent_name: r.agentName,
      agent_slug: r.agentSlug,
      repo_id: r.repoId,
      repo_full_name: r.repoFullName,
      github_repo_id: r.githubRepoId,
      target: 'gha',
      triggers: r.triggers as CiInstallation['triggers'],
      post_as: r.postAs,
      manifest_version: r.manifestVersion,
      workflow_template_version: r.workflowTemplateVersion,
      runner_version: r.runnerVersion,
      install_mode: r.installMode ?? 'pr',
      state: r.state,
      pr_url: r.prUrl,
      branch: r.branch,
      workflow_path: ciWorkflowPath(r.agentSlug),
      installed_at: r.installedAt.toISOString(),
      outdated,
      latest_run: r.latestRun ? { outcome: r.latestRun.outcome, ran_at: r.latestRun.ranAt.toISOString() } : null,
      check: {
        state: check.success ? check.data : 'never',
        last_success_at: r.lastSuccessAt?.toISOString() ?? null,
        next_check_at: r.nextCheckAt?.toISOString() ?? null,
      },
    };
  }
}

