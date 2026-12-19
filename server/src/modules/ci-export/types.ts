import type { CiCheckState, GitHubClient, MemoryKind, Provider } from '@devdigest/shared';

/** Lazy, secret-backed GitHub port: may throw `ConfigError` when no token is stored. */
export type GetGitHub = () => Promise<GitHubClient>;

/** The built runner (E4). Structurally satisfied by `FsRunnerBundleSource`. */
export interface RunnerBundleSource {
  /** Throws a 503 `ci_runner_bundle_missing` AppError when the build is absent. */
  read(): Promise<{ indexJs: string; packageJson: string; runnerVersion: string }>;
}

export interface CiLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
}

export interface ExportAgent {
  id: string;
  name: string;
  provider: Provider;
  model: string;
  systemPrompt: string;
  strategy: 'auto' | 'single-pass' | 'map-reduce';
  ciFailOn: 'never' | 'critical' | 'warning' | 'any';
  /** Agent configuration version (manifest_version). */
  version: number;
}

/** Enabled skill (on the link AND globally), in `agent_skills.order`. */
export interface ExportSkill {
  id: string;
  name: string;
  type: string;
  version: number;
  description: string;
  body: string;
}

/** A skill with its (collision-resolved) file slug. */
export interface SluggedSkill extends ExportSkill {
  slug: string;
}

export interface ExportRepo {
  id: string;
  owner: string;
  name: string;
  fullName: string;
}

export interface MemoryRow {
  kind: MemoryKind;
  content: string;
  confidence: number | null;
  createdAt: Date;
}

/** Snapshot of the exported config (memory excluded, AC-71). */
export interface InstalledConfig {
  provider: Provider;
  model: string;
  system_prompt_sha256: string;
  strategy: ExportAgent['strategy'];
  ci_fail_on: ExportAgent['ciFailOn'];
  skills: { id: string; slug: string; version: number }[];
}

export interface InstallationRecord {
  id: string;
  agentId: string;
  agentName: string;
  repoId: string;
  repoFullName: string;
  githubRepoId: number | null;
  agentSlug: string;
  triggers: string[];
  postAs: 'github_review' | 'pr_comment' | 'none';
  manifestVersion: number;
  workflowTemplateVersion: number;
  runnerVersion: string;
  installedConfig: InstalledConfig;
  installMode: 'pr' | 'zip' | null;
  state: 'pending' | 'active' | 'pr_closed';
  prUrl: string | null;
  prNumber: number | null;
  branch: string | null;
  installedAt: Date;
  activatedAt: Date | null;
  lastSuccessAt: Date | null;
  checkState: CiCheckState | string;
  nextCheckAt: Date | null;
  /** Latest accepted run (status != rejected). */
  latestRun: { outcome: 'succeeded' | 'gate_failed'; ranAt: Date } | null;
}

export interface UpsertInstallation {
  workspaceId: string;
  agentId: string;
  repoId: string;
  repoFullName: string;
  githubRepoId: number | null;
  agentSlug: string;
  triggers: string[];
  postAs: InstallationRecord['postAs'];
  manifestVersion: number;
  workflowTemplateVersion: number;
  runnerVersion: string;
  installedConfig: InstalledConfig;
  installMode: 'pr' | 'zip';
  state: 'pending' | 'active';
  prUrl: string | null;
  prNumber: number | null;
  branch: string | null;
  activatedAt: Date | null;
  now: Date;
}

/** Thrown by the store when the (workspace, repo, agent_slug) unique constraint fires (race). */
export class SlugTakenRaceError extends Error {
  constructor(public readonly slug: string) {
    super(`agent slug ${slug} is already used in this repository`);
    this.name = 'SlugTakenRaceError';
  }
}

export interface CiExportStore {
  getAgent(workspaceId: string, agentId: string): Promise<ExportAgent | null>;
  getRepo(workspaceId: string, repoId: string): Promise<ExportRepo | null>;
  enabledSkills(agentId: string): Promise<ExportSkill[]>;
  /** Repo-scoped studio memory. */
  repoMemory(workspaceId: string, repoId: string): Promise<MemoryRow[]>;
  /** Every installation in the repo (all agents), without run data. */
  listRepoInstallations(workspaceId: string, repoId: string): Promise<InstallationRecord[]>;
  listAgentInstallations(workspaceId: string, agentId: string): Promise<InstallationRecord[]>;
  upsertInstallation(input: UpsertInstallation): Promise<InstallationRecord>;
  /** Deletes the studio row only; `ci_runs` survive (ON DELETE SET NULL). */
  deleteInstallation(workspaceId: string, id: string): Promise<boolean>;
}
