import 'dotenv/config';
import { createDb, type Db } from './client.js';
import * as t from './schema.js';
import { eq, and, isNull, asc } from 'drizzle-orm';
import {
  GENERAL_REVIEWER_PROMPT,
  SECURITY_REVIEWER_PROMPT,
  PERFORMANCE_REVIEWER_PROMPT,
  TEST_QUALITY_REVIEWER_PROMPT,
  API_CONTRACT_REVIEWER_PROMPT,
} from './seed-prompts.js';
import { SEED_SKILLS } from './seed-skills.js';
import { SEED_CONVENTION_SCAN, SEED_CONVENTIONS } from './seed-conventions.js';
import {
  SEED_INDEX_STATE,
  SEED_SYMBOLS,
  SEED_REFERENCES,
  SEED_FILE_FACTS,
  SEED_FILE_RANK,
} from './seed-repo-intel.js';
import { SEED_BRIEF } from './seed-brief.js';
import { SEED_EVAL_CASES } from './seed-evals.js';
import {
  SEED_CI_ACCEPTED,
  SEED_CI_HEAD_SHA,
  SEED_CI_INSTALLATION,
  SEED_CI_NOTICES,
  SEED_CI_PR_NUMBER,
  buildSeedInstalledConfig,
  ciSnapshotStale,
  seedCiTrace,
} from './seed-ci.js';
import {
  SEED_PERF_OFFSET_MS,
  SEED_SECURITY_DURATION_MS,
  SEED_PERF_RUN,
  SEED_PERF_REVIEW,
  SEED_PERF_FINDING,
  securitySeedTrace,
  performanceSeedTrace,
} from './seed-multi-agent.js';
import { PrBriefRecord } from '@devdigest/shared';
import { INDEXER_VERSION } from '../modules/repo-intel/constants.js';

/** Default provider/model for the built-in reviewer agents. */
const DEFAULT_PROVIDER = 'openrouter' as const;
const DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';

/**
 * Seed the starter's demo data. Idempotent: re-running upserts the default
 * workspace/user and the demo fixtures.
 *
 * Seeds: default workspace + system user + membership, default settings,
 * demo repo (acme/payments-api), PR #482 with files/commits, a sample review
 * with a few findings, and the five built-in agents (General + Security +
 * Performance + Test Quality + API Contract), all on the default openrouter/deepseek-v4-flash
 * provider+model.
 *
 * Also seeds twelve demo skills, each linked to one or more agents (a skill's
 * `links` array names every agent it is linked to); the Security Reviewer's
 * links are unchanged (3 of 12 enabled — see the skills loop below).
 *
 * Also seeds one convention scan + three pending convention candidates for
 * `acme/payments-api` (hand-written fixtures — the demo repo has
 * `clonePath: null`, so there's no real clone to extract from). This step
 * deliberately does NOT insert or link any skill/agent-skill row: it must
 * never change the skills count above (flow 08 asserts "3 of 12 enabled").
 * Also seeds a hand-written repo-intel index (symbols, references with
 * `declFile`, file facts/ranks, index state) for the same repo so the PR #482
 * Blast Radius block has data (see ./seed-repo-intel.ts); it is idempotent.
 * Also seeds one stored PR brief (`pr_brief`) for PR #482 (./seed-brief.ts),
 * inserted outside `if (!pr)` with `onConflictDoNothing` on `pr_id`; its
 * `head_sha` is read from the PR row. Touches no other table.
 * Also seeds one multi-agent run for PR #482 (./seed-multi-agent.ts): links the Security run
 * to a `multi_agent_runs` row and adds a Performance Reviewer run, review, finding and traces
 * for both runs, in one transaction, outside `if (!pr)`; skipped once the Security run is linked.
 * Also seeds ten curated eval cases for the Security Reviewer plus its
 * `eval_datasets` row (version 1) (./seed-evals.ts; select-before-insert by
 * `(agent_id, name)`), and links the seeded PR #482 review (`kind='review'`,
 * `model='seed'`) and run (`provider='seed'`) to the Security Reviewer by
 * setting their null `agent_id`. Both run after the agents loop, outside
 * `if (!pr)`, so an EXISTING dev DB needs `pnpm db:seed` to get the link and
 * the cases. Real reviews/runs are never touched; skills, agents and
 * conventions rows are not changed by this step.
 * Also seeds the CI demo (./seed-ci.ts) for `acme/payments-api`: one active zip
 * installation of the Security Reviewer (github_repo_id 1001), two accepted CI
 * runs on PR #482 (attempt 1 gate_failed with 2 CRITICAL findings and $0.03,
 * attempt 2 succeeded with unknown cost; each with an `agent_runs` row of source
 * 'ci', `pr_id` null, plus its trace) and two notices (`credential`, `no_artifact`
 * with conclusion `failure`). Runs outside `if (!pr)`, after the agents loop;
 * idempotent: the installation is select-before-insert on `(workspace, repo,
 * agent)` and each run on its unique `(repo, github run id, attempt)`. Never
 * touches skills. Existing dev DBs need `pnpm db:seed` to get it.
 * Later milestones populate the remaining tables (memory, eval, …) once
 * their features are built — they start empty here.
 */

export const DEFAULT_WORKSPACE_NAME = 'default';
export const SYSTEM_USER_EMAIL = 'you@local';

export async function seed(db: Db): Promise<{ workspaceId: string; userId: string }> {
  // ---- workspace + user (no-auth defaults) ----
  let [ws] = await db
    .select()
    .from(t.workspaces)
    .where(eq(t.workspaces.name, DEFAULT_WORKSPACE_NAME));
  if (!ws) {
    [ws] = await db
      .insert(t.workspaces)
      .values({ name: DEFAULT_WORKSPACE_NAME })
      .returning();
  }
  const workspaceId = ws!.id;

  let [user] = await db.select().from(t.users).where(eq(t.users.email, SYSTEM_USER_EMAIL));
  if (!user) {
    [user] = await db
      .insert(t.users)
      .values({ email: SYSTEM_USER_EMAIL, name: 'You' })
      .returning();
  }
  const userId = user!.id;

  await db
    .insert(t.workspaceMembers)
    .values({ workspaceId, userId, role: 'owner' })
    .onConflictDoNothing();

  // ---- default settings ----
  const defaultSettings: Record<string, unknown> = {
    polling_interval_min: 5,
    theme: 'dark',
    density: 'regular',
    sync_to_folder: true,
  };
  for (const [key, value] of Object.entries(defaultSettings)) {
    await db
      .insert(t.settings)
      .values({ workspaceId, userId, key, value })
      .onConflictDoNothing();
  }

  // ---- demo repo (acme/payments-api) ----
  let [repo] = await db
    .select()
    .from(t.repos)
    .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.fullName, 'acme/payments-api')));
  if (!repo) {
    [repo] = await db
      .insert(t.repos)
      .values({
        workspaceId,
        owner: 'acme',
        name: 'payments-api',
        fullName: 'acme/payments-api',
        defaultBranch: 'main',
        clonePath: null,
        createdBy: userId,
      })
      .returning();
  }
  const repoId = repo!.id;

  // ---- PR #482 (rate limiting) ----
  let [pr] = await db
    .select()
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 482)));
  if (!pr) {
    [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 482,
        title: 'Add rate limiting to public API endpoints',
        author: 'marisa.koch',
        branch: 'feat/rate-limit-public',
        base: 'main',
        headSha: 'a1b2c3d4e5f6',
        additions: 247,
        deletions: 38,
        filesCount: 9,
        status: 'needs_review',
        body: 'Add rate limiting to public API endpoints to prevent abuse from unauthenticated clients.',
      })
      .returning();

    // pr_files (subset)
    await db.insert(t.prFiles).values([
      { prId: pr!.id, path: 'src/middleware/ratelimit.ts', additions: 84, deletions: 0 },
      { prId: pr!.id, path: 'src/api/public/webhooks.ts', additions: 31, deletions: 6 },
      {
        prId: pr!.id,
        path: 'src/config.ts',
        additions: 4,
        deletions: 0,
        // New line 12 is the first added line. Placeholder value on purpose (not a real key).
        patch: [
          '@@ -8,5 +8,9 @@',
          ' export const config = {',
          '   port: Number(process.env.PORT ?? 3000),',
          '   redisUrl: process.env.REDIS_URL,',
          "   logLevel: process.env.LOG_LEVEL ?? 'info',",
          "+  stripeKey: process.env.STRIPE_KEY ?? 'PLACEHOLDER_NOT_A_REAL_KEY',",
          '+  rateLimit: {',
          '+    max: Number(process.env.RATE_LIMIT_MAX ?? 100),',
          '+  },',
          ' };',
        ].join('\n'),
      },
      { prId: pr!.id, path: 'src/api/users.ts', additions: 7, deletions: 2 },
      { prId: pr!.id, path: 'test/middleware/ratelimit.test.ts', additions: 62, deletions: 0 },
      { prId: pr!.id, path: 'src/middleware/index.ts', additions: 3, deletions: 1 },
      { prId: pr!.id, path: 'package.json', additions: 2, deletions: 0 },
      { prId: pr!.id, path: 'docs/rate-limiting.md', additions: 18, deletions: 0 },
      { prId: pr!.id, path: 'package-lock.json', additions: 36, deletions: 29 },
    ]);

    // pr_commits
    await db.insert(t.prCommits).values({
      prId: pr!.id,
      sha: 'a1b2c3d4e5f6',
      message: 'Add token-bucket rate limiter',
      author: 'marisa.koch',
    });

    // a finished run with cost so the PR list/UI show usage before any live run
    const [seedRun] = await db
      .insert(t.agentRuns)
      .values({
        workspaceId,
        agentId: null,
        prId: pr!.id,
        status: 'done',
        provider: 'seed',
        model: 'seed',
        tokensIn: 8213,
        tokensOut: 1302,
        costUsd: 0.014,
        score: 61,
        findingsCount: 2,
        grounding: '2/2 passed',
      })
      .returning();

    // a sample review + findings so the PR shows results before the first run
    const [review] = await db
      .insert(t.reviews)
      .values({
        workspaceId,
        prId: pr!.id,
        kind: 'review',
        verdict: 'request_changes',
        summary:
          'Solid middleware approach, but a Stripe secret key is committed in plaintext and the user-list endpoint introduces an N+1 query under the new limiter.',
        score: 61,
        model: 'seed',
        runId: seedRun!.id,
      })
      .returning();

    await db.insert(t.findings).values([
      {
        reviewId: review!.id,
        file: 'src/config.ts',
        startLine: 12,
        endLine: 12,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hardcoded Stripe secret key in commit',
        rationale: 'Line 12 contains a literal `sk_live_` Stripe secret key.',
        suggestion: 'Move to env var and rotate the key immediately.',
        confidence: 0.98,
      },
      {
        reviewId: review!.id,
        file: 'src/api/users.ts',
        startLine: 45,
        endLine: 52,
        severity: 'WARNING',
        category: 'perf',
        title: 'N+1 query in user list endpoint',
        rationale: 'Loop issues one query per user → N+1.',
        suggestion: 'Use a single IN query and group in memory.',
        confidence: 0.86,
      },
    ]);
  }

  // ---- PR #482 intent (outside `if (!pr)` so existing dev DBs get it) ----
  await db
    .insert(t.prIntent)
    .values({
      prId: pr!.id,
      intent:
        'Add rate limiting to public API endpoints to prevent abuse from unauthenticated clients.',
      inScope: [
        'Add middleware for rate limiting',
        'Apply to /api/public/* routes',
        'Return 429 with Retry-After header',
      ],
      outOfScope: [
        'Authentication changes',
        'Adding new endpoints',
        'Logging / observability for the limiter',
      ],
      riskAreas: ['Auth surface touched', 'New dependency: ioredis', 'Adds Redis round-trip per request'],
      confidence: 'high',
      sources: [
        { kind: 'title', ref: 'title', status: 'used' },
        { kind: 'body', ref: 'body', status: 'used' },
      ],
      model: 'deepseek/deepseek-v4-flash',
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
      headSha: null,
    })
    .onConflictDoNothing({ target: t.prIntent.prId });

  // ---- PR #482 stored brief (outside `if (!pr)` so existing dev DBs get it).
  // head_sha comes from the row, so the seeded brief is never stale.
  await db
    .insert(t.prBrief)
    .values({
      prId: pr!.id,
      json: PrBriefRecord.parse({ ...SEED_BRIEF, head_sha: pr!.headSha }),
    })
    .onConflictDoNothing({ target: t.prBrief.prId });

  // ---- repo-intel index for the Blast Radius demo (outside `if (!pr)`; idempotent) ----
  await db
    .insert(t.repoIndexState)
    .values({
      repoId,
      lastIndexedSha: SEED_INDEX_STATE.lastIndexedSha,
      indexerVersion: INDEXER_VERSION,
      status: SEED_INDEX_STATE.status,
      filesIndexed: SEED_SYMBOLS.length,
      filesSkipped: 0,
      stats: SEED_INDEX_STATE.stats,
    })
    .onConflictDoNothing({ target: t.repoIndexState.repoId });
  await db
    .insert(t.symbols)
    .values(SEED_SYMBOLS.map((s) => ({ repoId, ...s })))
    .onConflictDoNothing();
  // `references` has no unique key: only insert when the repo has none yet.
  const [existingRef] = await db
    .select({ id: t.references.id })
    .from(t.references)
    .where(eq(t.references.repoId, repoId))
    .limit(1);
  if (!existingRef) {
    await db.insert(t.references).values(SEED_REFERENCES.map((r) => ({ repoId, ...r })));
  }
  await db
    .insert(t.fileFacts)
    .values(SEED_FILE_FACTS.map((f) => ({ repoId, ...f })))
    .onConflictDoNothing();
  await db
    .insert(t.fileRank)
    .values(
      SEED_FILE_RANK.map((r) => ({
        repoId,
        filePath: r.filePath,
        pagerank: r.rank,
        hotness: 0,
        rank: r.rank,
        percentile: r.percentile,
      })),
    )
    .onConflictDoNothing();

  // ---- built-in agents (the five starter presets) ----
  // Prompt bodies live in ./seed-prompts.ts (mirrored in docs/agent-prompts/*.md).
  const seedAgents: Array<typeof t.agents.$inferInsert> = [
    {
      workspaceId,
      name: 'General Reviewer',
      description: 'Reviews a PR diff for bugs, correctness, and clarity.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: GENERAL_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Security Reviewer',
      description: 'Flags secrets, injection, SSRF and the lethal trifecta before merge.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: SECURITY_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Performance Reviewer',
      description: 'Catches N+1 queries, missing indexes, and hot-path allocations.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: PERFORMANCE_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Test Quality Reviewer',
      description: 'Flags untested branches, missed corner cases, over-mocking and fake tests.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: TEST_QUALITY_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'API Contract Reviewer',
      description: 'backend changes only',
      provider: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
      systemPrompt: API_CONTRACT_REVIEWER_PROMPT,
      strategy: 'single-pass',
      ciFailOn: 'critical',
      repoIntel: true,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
  ];
  for (const a of seedAgents) {
    const [existing] = await db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, a.name)));
    if (!existing) await db.insert(t.agents).values(a);
  }

  // ---- Security Reviewer: eval cases + demo PR link (after the agents loop,
  // outside `if (!pr)` so existing dev DBs get them on `pnpm db:seed`) ----
  const [securityAgent] = await db
    .select()
    .from(t.agents)
    .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'Security Reviewer')));
  if (!securityAgent) {
    throw new Error('seed: Security Reviewer agent not found; cannot seed eval cases');
  }
  let insertedEvalCases = 0;
  for (const c of SEED_EVAL_CASES) {
    const [existing] = await db
      .select({ id: t.evalCases.id })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.agentId, securityAgent.id), eq(t.evalCases.name, c.name)));
    if (existing) continue;
    await db.insert(t.evalCases).values({
      workspaceId,
      agentId: securityAgent.id,
      name: c.name,
      draft: false,
      inputDiff: c.diff,
      inputFiles: [],
      prTitle: c.prTitle,
      prDescription: c.prDescription,
      expectations: c.expectations,
    });
    insertedEvalCases++;
  }
  if (insertedEvalCases > 0) {
    await db
      .insert(t.evalDatasets)
      .values({ agentId: securityAgent.id, workspaceId, version: 1 })
      .onConflictDoNothing({ target: t.evalDatasets.agentId });
  }

  // Demo PR link: only the seed review/run of PR #482 and only while unlinked.
  await db
    .update(t.reviews)
    .set({ agentId: securityAgent.id })
    .where(
      and(
        eq(t.reviews.prId, pr!.id),
        eq(t.reviews.kind, 'review'),
        eq(t.reviews.model, 'seed'),
        isNull(t.reviews.agentId),
      ),
    );
  await db
    .update(t.agentRuns)
    .set({ agentId: securityAgent.id })
    .where(
      and(
        eq(t.agentRuns.prId, pr!.id),
        eq(t.agentRuns.provider, 'seed'),
        isNull(t.agentRuns.agentId),
      ),
    );

  // ---- Multi-agent demo run for PR #482 (outside `if (!pr)`, after the Security link above).
  // Idempotency key: the seeded Security run already has a multi_agent_run_id. Never overwrites rows. ----
  const [perfAgent] = await db
    .select()
    .from(t.agents)
    .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, 'Performance Reviewer')));
  const [secRun] = await db
    .select()
    .from(t.agentRuns)
    .where(
      and(
        eq(t.agentRuns.prId, pr!.id),
        eq(t.agentRuns.provider, 'seed'),
        eq(t.agentRuns.agentId, securityAgent.id),
      ),
    );
  const [secReview] = await db
    .select()
    .from(t.reviews)
    .where(
      and(
        eq(t.reviews.prId, pr!.id),
        eq(t.reviews.kind, 'review'),
        eq(t.reviews.model, 'seed'),
        eq(t.reviews.agentId, securityAgent.id),
      ),
    );
  if (!perfAgent) {
    console.warn('seed: Performance Reviewer not found; skipping the multi-agent demo run');
  } else if (secRun && secReview && !secRun.multiAgentRunId) {
    await db.transaction(async (tx) => {
      await tx
        .update(t.agentRuns)
        .set({ durationMs: SEED_SECURITY_DURATION_MS })
        .where(and(eq(t.agentRuns.id, secRun.id), isNull(t.agentRuns.durationMs)));
      const earlier = new Date(secRun.ranAt.getTime() - SEED_PERF_OFFSET_MS);
      const [multi] = await tx
        .insert(t.multiAgentRuns)
        .values({ workspaceId, prId: pr!.id, ranAt: earlier })
        .returning();
      await tx
        .update(t.agentRuns)
        .set({ multiAgentRunId: multi!.id })
        .where(eq(t.agentRuns.id, secRun.id));
      const [perfRun] = await tx
        .insert(t.agentRuns)
        .values({
          workspaceId,
          agentId: perfAgent.id,
          prId: pr!.id,
          status: 'done',
          provider: 'seed',
          model: 'seed',
          ranAt: earlier,
          ...SEED_PERF_RUN,
          multiAgentRunId: multi!.id,
        })
        .returning();
      // The review is created just BEFORE the Security review so the Security run stays the
      // newest one on the PR (the runs list is ordered by review created_at; flow 04 opens it).
      const [perfReview] = await tx
        .insert(t.reviews)
        .values({
          workspaceId,
          prId: pr!.id,
          kind: 'review',
          agentId: perfAgent.id,
          runId: perfRun!.id,
          verdict: SEED_PERF_REVIEW.verdict,
          summary: SEED_PERF_REVIEW.summary,
          score: SEED_PERF_REVIEW.score,
          model: 'seed',
          createdAt: new Date(secReview.createdAt.getTime() - SEED_PERF_OFFSET_MS),
        })
        .returning();
      await tx.insert(t.findings).values({ reviewId: perfReview!.id, ...SEED_PERF_FINDING });
      await tx
        .insert(t.runTraces)
        .values([
          { runId: secRun.id, trace: securitySeedTrace(pr!.number) },
          { runId: perfRun!.id, trace: performanceSeedTrace(pr!.number) },
        ])
        .onConflictDoNothing();
    });
  }

  // ---- demo skills (idempotent by name) + per-skill agent links ----
  const linkedAgentNames = new Set<string>();
  for (const sk of SEED_SKILLS) {
    for (const link of sk.links) linkedAgentNames.add(link.agent);
  }
  const agentIdByName = new Map<string, string>();
  for (const name of linkedAgentNames) {
    const [agent] = await db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, name)));
    if (agent) agentIdByName.set(name, agent.id);
  }

  for (const sk of SEED_SKILLS) {
    let [skill] = await db
      .select()
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.name, sk.name)));
    if (!skill) {
      [skill] = await db
        .insert(t.skills)
        .values({
          workspaceId,
          name: sk.name,
          description: sk.description,
          type: sk.type,
          source: sk.source,
          body: sk.body,
          enabled: sk.enabled,
          version: 1,
        })
        .returning();
      await db.insert(t.skillVersions).values({
        skillId: skill!.id,
        version: 1,
        body: sk.body,
        description: sk.description,
        message: null,
      });
    }
    if (!skill) continue;
    for (const link of sk.links) {
      const agentId = agentIdByName.get(link.agent);
      if (!agentId) {
        throw new Error(
          `seed: skill "${sk.name}" links to unknown agent "${link.agent}" — no seeded agent with that name`,
        );
      }
      await db
        .insert(t.agentSkills)
        .values({
          agentId,
          skillId: skill.id,
          order: link.order,
          enabled: link.enabled,
        })
        .onConflictDoNothing();
    }
  }

  // ---- CI demo: Security Reviewer export on PR #482 (outside `if (!pr)`; idempotent) ----
  let [ciInstall] = await db
    .select()
    .from(t.ciInstallations)
    .where(
      and(
        eq(t.ciInstallations.workspaceId, workspaceId),
        eq(t.ciInstallations.repoId, repoId),
        eq(t.ciInstallations.agentId, securityAgent.id),
      ),
    );
  // Same rule as the export: enabled on the link AND globally, in `agent_skills.order`.
  const ciSkillRows = await db
    .select({ skill: t.skills })
    .from(t.agentSkills)
    .innerJoin(t.skills, eq(t.agentSkills.skillId, t.skills.id))
    .where(
      and(
        eq(t.agentSkills.agentId, securityAgent.id),
        eq(t.agentSkills.enabled, true),
        eq(t.skills.enabled, true),
      ),
    )
    .orderBy(asc(t.agentSkills.order));
  const ciInstalledConfig = buildSeedInstalledConfig(
    {
      id: securityAgent.id,
      name: securityAgent.name,
      provider: securityAgent.provider,
      model: securityAgent.model,
      systemPrompt: securityAgent.systemPrompt,
      strategy: securityAgent.strategy,
      ciFailOn: securityAgent.ciFailOn,
      version: securityAgent.version,
    },
    ciSkillRows.map(({ skill }) => ({
      id: skill.id,
      name: skill.name,
      type: skill.type,
      version: skill.version,
      description: skill.description,
      body: skill.body,
    })),
  );
  if (ciInstall && ciSnapshotStale(ciInstall.installedConfig, ciInstalledConfig)) {
    // Heal older seeds (no prompt hash, or written before the skills were linked): the demo install
    // must match the current agent so it is not "outdated". Only the snapshot is rewritten.
    await db
      .update(t.ciInstallations)
      .set({ installedConfig: ciInstalledConfig })
      .where(eq(t.ciInstallations.id, ciInstall.id));
  }
  if (!ciInstall) {
    [ciInstall] = await db
      .insert(t.ciInstallations)
      .values({
        workspaceId,
        agentId: securityAgent.id,
        repoId,
        repo: 'acme/payments-api',
        githubRepoId: SEED_CI_INSTALLATION.githubRepoId,
        agentSlug: SEED_CI_INSTALLATION.agentSlug,
        targetType: 'gha',
        triggers: [...SEED_CI_INSTALLATION.triggers],
        postAs: 'github_review',
        manifestVersion: SEED_CI_INSTALLATION.manifestVersion,
        workflowTemplateVersion: SEED_CI_INSTALLATION.workflowTemplateVersion,
        runnerVersion: SEED_CI_INSTALLATION.runnerVersion,
        installedConfig: ciInstalledConfig,
        installMode: 'zip',
        state: 'active',
        activatedAt: SEED_CI_INSTALLATION.activatedAt,
        installedAt: SEED_CI_INSTALLATION.activatedAt,
      })
      .returning();
  }
  const ciRunExists = async (githubRunId: number, runAttempt: number) => {
    const [row] = await db
      .select({ id: t.ciRuns.id })
      .from(t.ciRuns)
      .where(
        and(
          eq(t.ciRuns.repoId, repoId),
          eq(t.ciRuns.githubRunId, githubRunId),
          eq(t.ciRuns.runAttempt, runAttempt),
        ),
      );
    return !!row;
  };
  for (const r of SEED_CI_ACCEPTED) {
    if (await ciRunExists(r.githubRunId, r.runAttempt)) continue;
    await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(t.agentRuns)
        .values({
          workspaceId,
          agentId: securityAgent.id,
          prId: null, // CI runs stay out of the PR's local run history and cost totals
          ranAt: r.ranAt,
          provider: 'openrouter',
          model: securityAgent.model,
          durationMs: r.durationMs,
          tokensIn: r.tokensIn,
          tokensOut: r.tokensOut,
          costUsd: r.costUsd,
          status: 'done',
          source: 'ci',
          findingsCount: r.findings.length,
          grounding: 'ci',
          blockers: r.counts.CRITICAL,
        })
        .returning({ id: t.agentRuns.id });
      await tx.insert(t.runTraces).values({
        runId: run!.id,
        trace: seedCiTrace(r, ciInstall!.id, securityAgent.model),
      });
      await tx.insert(t.ciRuns).values({
        workspaceId,
        ciInstallationId: ciInstall!.id,
        repoId,
        repoFullName: 'acme/payments-api',
        agentId: securityAgent.id,
        agentRunId: run!.id,
        githubRunId: r.githubRunId,
        runAttempt: r.runAttempt,
        prNumber: SEED_CI_PR_NUMBER,
        headSha: SEED_CI_HEAD_SHA,
        ranAt: r.ranAt,
        status: r.status,
        verdict: r.verdict,
        runnerVersion: SEED_CI_INSTALLATION.runnerVersion,
        findingsCount: r.findings.length,
        counts: r.counts,
        findings: r.findings,
        costUsd: r.costUsd,
        durationMs: r.durationMs,
        githubUrl: r.runUrl,
        jobUrl: r.jobUrl,
        source: 'ci',
      });
    });
  }
  for (const n of SEED_CI_NOTICES) {
    await db
      .insert(t.ciRuns)
      .values({
        workspaceId,
        ciInstallationId: ciInstall!.id,
        repoId,
        repoFullName: 'acme/payments-api',
        agentId: securityAgent.id,
        githubRunId: n.githubRunId,
        runAttempt: n.runAttempt,
        prNumber: SEED_CI_PR_NUMBER,
        headSha: SEED_CI_HEAD_SHA,
        ranAt: n.ranAt,
        status: 'rejected',
        rejectReason: n.reason,
        conclusion: n.conclusion,
        githubUrl: n.runUrl,
        source: 'ci',
      })
      .onConflictDoNothing({
        target: [t.ciRuns.repoId, t.ciRuns.githubRunId, t.ciRuns.runAttempt],
      });
  }

  // ---- demo conventions (acme/payments-api): one scan + three pending
  // candidates, idempotent by (workspaceId, repoId, rule). Deliberately does
  // not touch t.skills / t.skillVersions / t.agentSkills — flow 08's skill
  // count must stay unchanged.
  let [conventionScan] = await db
    .select()
    .from(t.conventionScans)
    .where(and(eq(t.conventionScans.workspaceId, workspaceId), eq(t.conventionScans.repoId, repoId)))
    .orderBy(t.conventionScans.createdAt);
  if (!conventionScan) {
    [conventionScan] = await db
      .insert(t.conventionScans)
      .values({
        workspaceId,
        repoId,
        sampleFileCount: SEED_CONVENTION_SCAN.sampleFileCount,
        sourceSha: SEED_CONVENTION_SCAN.sourceSha,
        model: SEED_CONVENTION_SCAN.model,
      })
      .returning();
  }
  const scanId = conventionScan!.id;

  for (const c of SEED_CONVENTIONS) {
    const [existing] = await db
      .select()
      .from(t.conventions)
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.repoId, repoId), eq(t.conventions.rule, c.rule)));
    if (!existing) {
      await db.insert(t.conventions).values({
        workspaceId,
        repoId,
        scanId,
        rule: c.rule,
        category: c.category,
        evidencePath: c.evidencePath,
        evidenceStartLine: c.evidenceStartLine,
        evidenceEndLine: c.evidenceEndLine,
        evidenceSnippet: c.evidenceSnippet,
        confidence: c.confidence,
        status: 'pending',
      });
    }
  }

  return { workspaceId, userId };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  const handle = createDb(url);
  seed(handle.db)
    .then(async (r) => {
      console.log('✓ seeded', r);
      await handle.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('✗ seed failed:', err);
      await handle.close();
      process.exit(1);
    });
}
