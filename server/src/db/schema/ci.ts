import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  jsonb,
  timestamp,
  doublePrecision,
  index,
  unique,
} from 'drizzle-orm/pg-core';
import { workspaces } from './core';
import { repos } from './repos';
import { agents } from './agents';
import { agentRuns } from './runs';

// ============================================================ Export to CI (SPEC-04)

/**
 * One row per (workspace, repo, agent): the studio's record of an exported agent.
 * The workflow path is derived from `agent_slug` and not stored.
 * Constraint names are explicit so the service can tell the two uniques apart.
 */
export const ciInstallations = pgTable(
  'ci_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    /** Full name `owner/name`. */
    repo: text('repo').notNull(),
    githubRepoId: bigint('github_repo_id', { mode: 'number' }),
    agentSlug: text('agent_slug').notNull(),
    targetType: text('target_type', { enum: ['gha', 'circle', 'jenkins', 'cli'] }).notNull(),
    triggers: jsonb('triggers').notNull(),
    postAs: text('post_as', { enum: ['github_review', 'pr_comment', 'none'] }).notNull(),
    manifestVersion: integer('manifest_version').notNull(),
    workflowTemplateVersion: integer('workflow_template_version').notNull(),
    runnerVersion: text('runner_version').notNull(),
    /** Snapshot of the exported config (memory excluded). */
    installedConfig: jsonb('installed_config').notNull(),
    installMode: text('install_mode', { enum: ['pr', 'zip'] }),
    state: text('state', { enum: ['pending', 'active', 'pr_closed'] }).notNull(),
    prUrl: text('pr_url'),
    prNumber: integer('pr_number'),
    branch: text('branch'),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    checkState: text('check_state').notNull().default('never'),
    nextCheckAt: timestamp('next_check_at', { withTimezone: true }),
    installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('ci_installations_ws_repo_agent_uq').on(t.workspaceId, t.repoId, t.agentId),
    unique('ci_installations_ws_repo_slug_uq').on(t.workspaceId, t.repoId, t.agentSlug),
    index('ci_installations_repo_idx').on(t.repoId),
    index('ci_installations_agent_idx').on(t.agentId),
  ],
);

/**
 * One row per accepted artifact (succeeded | gate_failed, linked 1:1 to an agent run)
 * or per notice (rejected, no agent run). Survives removal of its installation.
 */
export const ciRuns = pgTable(
  'ci_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ciInstallationId: uuid('ci_installation_id').references(() => ciInstallations.id, {
      onDelete: 'set null',
    }),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    repoFullName: text('repo_full_name').notNull(),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    agentRunId: uuid('agent_run_id')
      .unique('ci_runs_agent_run_id_uq')
      .references(() => agentRuns.id, { onDelete: 'set null' }),
    githubRunId: bigint('github_run_id', { mode: 'number' }).notNull(),
    runAttempt: integer('run_attempt').notNull(),
    prNumber: integer('pr_number'),
    headSha: text('head_sha'),
    ranAt: timestamp('ran_at', { withTimezone: true }),
    /** succeeded | gate_failed | rejected */
    status: text('status', { enum: ['succeeded', 'gate_failed', 'rejected'] }),
    verdict: text('verdict'),
    rejectReason: text('reject_reason'),
    /** GitHub workflow run conclusion. */
    conclusion: text('conclusion'),
    runnerVersion: text('runner_version'),
    findingsCount: integer('findings_count'),
    counts: jsonb('counts'),
    findings: jsonb('findings'),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms'),
    /** Run URL. */
    githubUrl: text('github_url'),
    jobUrl: text('job_url'),
    source: text('source'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('ci_runs_repo_run_attempt_uq').on(t.repoId, t.githubRunId, t.runAttempt),
    index('ci_runs_ws_ran_at_idx').on(t.workspaceId, t.ranAt.desc()),
    index('ci_runs_installation_idx').on(t.ciInstallationId),
    index('ci_runs_agent_idx').on(t.agentId),
  ],
);
