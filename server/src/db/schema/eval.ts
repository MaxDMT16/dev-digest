import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  doublePrecision,
  index,
  uniqueIndex,
  unique,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { workspaces } from './core';
import { pullRequests } from './pulls';
import { agents } from './agents';
import { findings } from './reviews';

// ============================================================ Eval / Conformance / Compose

export const evalCases = pgTable(
  'eval_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    sourceFindingId: uuid('source_finding_id').references(() => findings.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    draft: boolean('draft').notNull().default(false),
    inputDiff: text('input_diff').notNull(),
    inputFiles: jsonb('input_files').notNull().default(sql`'[]'::jsonb`),
    prTitle: text('pr_title').notNull().default(''),
    prDescription: text('pr_description').notNull().default(''),
    expectations: jsonb('expectations').notNull().default(sql`'[]'::jsonb`),
    lastResult: jsonb('last_result'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('eval_cases_agent_name_uq').on(t.agentId, t.name),
    unique('eval_cases_source_finding_uq').on(t.sourceFindingId),
    index('eval_cases_agent_idx').on(t.agentId),
  ],
);

export const evalDatasets = pgTable('eval_datasets', {
  agentId: uuid('agent_id')
    .primaryKey()
    .references(() => agents.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const evalRuns = pgTable(
  'eval_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['running', 'completed', 'failed'] }).notNull(),
    configSnapshot: jsonb('config_snapshot').notNull(),
    configVersion: integer('config_version'),
    datasetVersion: integer('dataset_version'),
    provider: text('provider'),
    model: text('model'),
    caseCount: integer('case_count').notNull().default(0),
    finishedCount: integer('finished_count').notNull().default(0),
    passedCount: integer('passed_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    errorCount: integer('error_count').notNull().default(0),
    recall: doublePrecision('recall'),
    precision: doublePrecision('precision'),
    citationAccuracy: doublePrecision('citation_accuracy'),
    invalidCitations: integer('invalid_citations').notNull().default(0),
    unexpectedFindings: integer('unexpected_findings').notNull().default(0),
    costUsd: doublePrecision('cost_usd'),
    costPartial: boolean('cost_partial').notNull().default(false),
    failureReason: text('failure_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
  },
  (t) => [
    uniqueIndex('eval_runs_agent_running_uq').on(t.agentId).where(sql`status = 'running'`),
    index('eval_runs_agent_started_idx').on(t.agentId, t.startedAt.desc()),
    index('eval_runs_workspace_started_idx').on(t.workspaceId, t.startedAt.desc()),
  ],
);

export const evalRunResults = pgTable(
  'eval_run_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => evalRuns.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').references(() => evalCases.id, { onDelete: 'set null' }),
    position: integer('position').notNull(),
    caseSnapshot: jsonb('case_snapshot').notNull(),
    status: text('status', { enum: ['pending', 'pass', 'fail', 'error'] }).notNull(),
    result: jsonb('result'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    unique('eval_run_results_run_position_uq').on(t.runId, t.position),
    index('eval_run_results_case_idx').on(t.caseId),
  ],
);

export const conformanceChecks = pgTable('conformance_checks', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  specId: text('spec_id').notNull(),
  completenessPct: doublePrecision('completeness_pct'),
  items: jsonb('items'),
});

export const composedReviews = pgTable('composed_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  verdict: text('verdict'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  githubReviewId: text('github_review_id'),
});
