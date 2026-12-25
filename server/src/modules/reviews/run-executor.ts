import type { Container } from '../../platform/container.js';
import type {
  PrIntentRecord,
  Provider,
  ProjectContextSkipReason,
  Review,
  RunTrace,
  UnifiedDiff,
} from '@devdigest/shared';
import {
  reviewPullRequest,
  countBlockers,
  renderProjectContextSection,
  modelCallFromEvent,
  type ModelCallUsage,
  type PromptIntent,
} from '@devdigest/reviewer-core';
import { RunLogger } from '../../platform/run-logger.js';
import * as schema from '../../db/schema.js';
import type { ReviewRepository, FindingRow, PullRow, ReviewRow } from './repository.js';
import type { ReviewAgent } from './multi-run-types.js';
import { REVIEW_STRATEGY } from './constants.js';
import { taskLine } from './helpers.js';
import { loadDiff } from './diff-loader.js';
import { formatCostPlain } from './format-cost.js';
import { formatSkillBlock } from '../skills/helpers.js';
import { groundingRejectedTrace, modelCallsTrace, promptBlockTokens } from './trace-additions.js';

/** Thrown by a run when the user cancels it mid-flight (between map files). */
export class RunCancelledError extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'RunCancelledError';
  }
}

/** Minimal structured logger (pino-compatible: (obj, msg)) for runtime logs. */
export type Logger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

// A reduced "Review per file" — same schema as Review (the model returns a small
// Review per file; we merge findings + take the worst verdict / mean score).
export type RunOutcome = {
  review: ReviewRow;
  findings: FindingRow[];
  grounding: string;
  raw: Review;
  tokensIn: number;
  tokensOut: number;
  /** USD cost; null = unknown. */
  costUsd: number | null;
};

/** Read-only port for the stored PR intent (the run never derives it). */
export interface StoredIntentReader {
  get(prId: string): Promise<PrIntentRecord | null>;
}

/** Attached project documents resolved for one run (see modules/project-context). */
export interface RunProjectContext {
  docs: { path: string; content: string; tokens: number; truncated: boolean }[];
  skipped: { path: string; reason: ProjectContextSkipReason }[];
}

const EMPTY_PROJECT_CONTEXT: RunProjectContext = { docs: [], skipped: [] };

/** Read-only port: documents attached to an agent and its skills, read from the clone. */
export interface ProjectContextReader {
  resolveForRun(input: {
    agentId: string;
    skillIds: string[];
    clonePath: string | null;
  }): Promise<RunProjectContext>;
}

/**
 * Owns the background execution of queued agent runs (extracted from
 * ReviewService; behaviour unchanged). Loads the diff and reads the stored PR
 * intent (never derives it) once, then map-reduces each agent, streaming events over the runBus and persisting each
 * review. Per-agent failures are isolated.
 */
export class ReviewRunExecutor {
  constructor(
    private container: Container,
    private repo: ReviewRepository,
    private agents: Container['agentsRepo'],
    private intent?: StoredIntentReader,
    private projectContext?: ProjectContextReader,
  ) {}

  /**
   * Background execution of the queued agent runs (NOT awaited by the route).
   * Loads the diff and reads the stored intent once, then map-reduces each agent, streaming events
   * over the runBus and persisting each review. Per-agent failures are isolated.
   */
  async executeRuns(
    workspaceId: string,
    pull: PullRow,
    repo: typeof schema.repos.$inferSelect,
    jobs: { agent: ReviewAgent; runId: string }[],
    logger?: Logger,
    opts: { parallel?: boolean } = {},
  ): Promise<void> {
    // ONE logger fanned out over every queued run: shared pre-work (diff +
    // stored-intent read) is streamed into each target agent's Live Log and persisted into
    // each run's trace. Per-agent work below narrows it to a single run.
    const runLog = new RunLogger(
      this.container.runBus,
      jobs.map((j) => j.runId),
      logger,
      { prId: pull.id },
    );

    // Pre-work failure (e.g. diff load) fails EVERY queued run. The error was
    // already emitted via runLog (fanned out → in each run's buffer); here we
    // mark the rows failed and persist the buffered log so it survives a reload.
    const failAll = async (msg: string) => {
      for (const { runId, agent } of jobs) {
        await this.repo
          .completeAgentRun(runId, {
            status: 'failed',
            durationMs: 0,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: null,
            findingsCount: 0,
            grounding: '0/0 passed',
            error: msg,
          })
          .catch(() => undefined);
        await this.repo
          .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed', 0, [], undefined, []))
          .catch(() => undefined);
        this.container.runBus.complete(runId);
      }
    };

    let diff: UnifiedDiff;
    try {
      diff = await runLog.step('Loading PR diff', () => loadDiff(this.container, this.repo, workspaceId, pull, repo), {
        kind: 'tool',
      });
    } catch (err) {
      runLog.error(`Failed to load PR diff: ${(err as Error).message}`);
      await failAll(`Failed to load PR diff: ${(err as Error).message}`);
      return;
    }
    runLog.info(`Diff ready — ${diff.files.length} changed file(s); starting ${jobs.length} agent run(s)`);

    // Stored PR intent: read-only. Derivation happens via the intent routes, never
    // inline here, so a run adds no LLM call. A read error never fails the run.
    const intent = await this.loadStoredIntent(pull.id, runLog, logger);

    const runJob = async ({ agent, runId }: { agent: ReviewAgent; runId: string }): Promise<void> => {
      const agentStart = Date.now();
      logger?.info(
        { runId, agent: agent.name, provider: agent.provider, model: agent.model, prId: pull.id },
        `review: agent "${agent.name}" started (${agent.provider}/${agent.model})`,
      );
      try {
        const outcome = await this.runOneAgent(workspaceId, pull, repo, diff, intent, agent, runId, runLog);
        logger?.info(
          {
            runId,
            agent: agent.name,
            findings: outcome.findings.length,
            grounding: outcome.grounding,
            tokensIn: outcome.tokensIn,
            tokensOut: outcome.tokensOut,
            costUsd: outcome.costUsd,
            durationMs: Date.now() - agentStart,
          },
          `review: agent "${agent.name}" done — ${outcome.findings.length} finding(s)`,
        );
      } catch (err) {
        // runOneAgent already persisted the failure/cancel (status + error +
        // trace) and completed the bus; here we only log at the run level.
        const cancelled = err instanceof RunCancelledError;
        logger?.[cancelled ? 'info' : 'error'](
          { runId, agent: agent.name, err: (err as Error).message, durationMs: Date.now() - agentStart },
          `review: agent "${agent.name}" ${cancelled ? 'cancelled' : 'failed'}`,
        );
      }
    };

    // Parallel (multi-agent run): runJob never rejects (it logs per-agent failures),
    // allSettled is a belt-and-braces guard. Default stays sequential.
    if (opts.parallel) {
      await Promise.allSettled(jobs.map((j) => runJob(j)));
    } else {
      for (const j of jobs) await runJob(j);
    }
  }

  /** Execute a single agent's review against a PR, streaming progress. */
  private async runOneAgent(
    workspaceId: string,
    pull: PullRow,
    repo: typeof schema.repos.$inferSelect,
    diff: UnifiedDiff,
    intent: PromptIntent | undefined,
    agent: ReviewAgent,
    runId: string,
    parentLog: RunLogger,
  ): Promise<RunOutcome> {
    const start = Date.now();
    // Narrow the fanned-out pre-work logger to THIS run; the shared diff/intent-read
    // events are already in this run's buffer, so the persisted trace below
    // (built from the buffer) includes them too.
    const runLog = parentLog.forRun(runId, { agent: agent.name });

    runLog.info(`Starting review with agent "${agent.name}" (${agent.provider}/${agent.model})`);

    // Skill blocks injected into this run's prompt (kept outside `try` so the
    // failure-path trace can still show what was sent).
    let skillBlocks: string[] = [];
    // Attached project documents + whether the prompt was actually assembled
    // (outside `try` for the failure-path trace, same reason as skillBlocks).
    let projectCtx: RunProjectContext = EMPTY_PROJECT_CONTEXT;
    let promptAssembled = false;
    // Completed model calls so far, collected from engine events (outside `try`
    // so a mid-run failure still lists the calls that finished).
    const calls: ModelCallUsage[] = [];

    try {
      // Resolve the agent's LLM provider. (container.llm throws if the provider
      // key is missing — caught below and persisted as a failed run.)
      const llm = await runLog.step(
        `Resolving ${agent.provider} provider`,
        () => this.container.llm(agent.provider as Provider),
        { kind: 'tool' },
      );

      // Per-agent repo-intel toggle (Agent editor). When an agent opts out we
      // skip all enrichment entirely so its prompt is identical to the
      // repo-intel-off baseline — independent of the global REPO_INTEL_ENABLED
      // flag, which still gates the facade internally.
      const repoIntelOn = agent.repoIntel !== false;
      if (!repoIntelOn) runLog.info('Repo intel disabled for this agent — skipping context enrichment');

      // T1.3 — callers-in-prompt. Best-effort: when repo-intel is off the facade
      // returns []; we omit the section and behavior is identical to the
      // pre-T1.3 prompt (acceptance #10).
      const callersDigest = repoIntelOn
        ? await this.buildCallersDigest(pull.repoId, diff, runLog)
        : undefined;

      // T3 — repo skeleton + "changed files are top-5%" framing. Both best-
      // effort: when repo-intel is off / unindexed the facade degrades and the
      // prompt is identical to the pre-T3 shape.
      const repoMap = repoIntelOn ? await this.buildRepoMapDigest(pull.repoId, runLog) : undefined;
      const rankNote = repoIntelOn ? await this.buildRankNote(pull.repoId, diff, runLog) : '';

      const task = taskLine(pull) + rankNote;

      // Skills: enabled on the link AND globally, in `agent_skills.order`. One
      // block per skill; the engine renders them under "## Skills / rules".
      const skills = await this.container.skillsRepo.resolvedForAgent(agent.id);
      skillBlocks = skills.map(formatSkillBlock);
      if (skills.length > 0) {
        runLog.info(`Injecting ${skills.length} skill(s): ${skills.map((s) => s.name).join(', ')}`);
        // Which skill VERSIONS this run used (feeds Stats). Never fails the review.
        await this.container.skillsRepo
          .recordRunSkills(runId, skills)
          .catch((e: Error) => runLog.error(`Could not record run skills: ${e.message}`));
      }

      // Project context: documents attached to the agent and its skills, read
      // from this repo's clone. Best-effort: a failure never fails the run.
      try {
        if (this.projectContext) {
          projectCtx = await this.projectContext.resolveForRun({
            agentId: agent.id,
            skillIds: skills.map((s) => s.id),
            clonePath: repo.clonePath,
          });
        }
      } catch (e) {
        projectCtx = EMPTY_PROJECT_CONTEXT;
        runLog.error(`Could not resolve project context: ${(e as Error).message}`);
      }
      if (projectCtx.docs.length > 0 || projectCtx.skipped.length > 0) {
        // Counts only, never document content.
        runLog.info(
          `Project context: ${projectCtx.docs.length} document(s) attached, ${projectCtx.skipped.length} skipped`,
          {
            runId,
            projectDocsIncluded: projectCtx.docs.length,
            projectDocsSkipped: projectCtx.skipped.length,
          },
        );
      }

      // ---- Engine: assemble → single-pass → grounding -----------------------
      // The pure review pipeline lives in @devdigest/reviewer-core (shared with
      // the CI runner). The service owns only I/O: repo-intel context resolution
      // above, and persistence + observability below.
      promptAssembled = true;
      const outcome = await reviewPullRequest({
        systemPrompt: agent.systemPrompt,
        model: agent.model,
        diff,
        llm,
        // Per-agent review strategy (configured in the Agent editor); falls back
        // to the studio default. single-pass = whole diff in one call.
        strategy: agent.strategy ?? REVIEW_STRATEGY,
        // T1.3 — pass the callers digest only when we built one. assemblePrompt
        // omits the section when this is empty/undefined.
        ...(callersDigest ? { callers: callersDigest } : {}),
        // T3 — repo skeleton, same omit-when-empty contract.
        ...(repoMap ? { repoMap } : {}),
        // Resolved skill blocks (ordered). Omitted when the agent has none.
        ...(skillBlocks.length > 0 ? { skills: skillBlocks } : {}),
        // PR author's description/body — untrusted; assemblePrompt wraps +
        // truncates it. Omitted when the PR has no body.
        ...(pull.body ? { prDescription: pull.body } : {}),
        // Stored PR intent (untrusted; assemblePrompt fences it). Omitted when none.
        ...(intent ? { intent } : {}),
        // Attached project documents (untrusted; fenced per document). Omitted when none.
        ...(projectCtx.docs.length > 0 ? { projectDocs: projectCtx.docs } : {}),
        task,
        sessionId: `${repo.owner}/${repo.name}#${pull.number}:${agent.name}`,
        onEvent: (e) => {
          const c = modelCallFromEvent(e);
          if (c) calls.push(c);
          runLog.event(e.kind, e.msg, e.data);
        },
        checkCancelled: () => {
          if (this.container.runBus.isCancelled(runId)) throw new RunCancelledError();
        },
      });
      const { tokensIn, tokensOut, costUsd, grounding } = outcome;
      runLog.result(
        `Usage: ${tokensIn} in → ${tokensOut} out · ${costUsd === null ? 'cost n/a' : `$${formatCostPlain(costUsd)}`}`,
      );

      // A cancel that arrived while a model call was in flight is only seen by
      // reviewer-core before the NEXT call; re-check here so a cancelled run
      // never persists a review/findings or flips back to 'done'.
      if (this.container.runBus.isCancelled(runId)) throw new RunCancelledError();

      const keptFindings = outcome.review.findings;

      // ---- Persist review + findings ----------------------------------------
      const review = await this.repo.insertReview({
        workspaceId,
        prId: pull.id,
        agentId: agent.id,
        runId,
        kind: 'review',
        verdict: outcome.review.verdict,
        summary: outcome.review.summary,
        score: outcome.review.score,
        model: agent.model,
      });
      const findingRows = await this.repo.insertFindings(review.id, keptFindings);
      runLog.result(`Persisted review ${review.id} with ${findingRows.length} finding(s)`);

      // Mark the commit this review ran against so the PR list can tell
      // reviewed / needs-review (head moved) / stale apart.
      await this.repo.markReviewed(pull.id, pull.headSha);

      const durationMs = Date.now() - start;

      // Deterministic blocker count (severity ≥ the agent's gate) — the signal
      // the timeline colors on, NOT the model's self-reported verdict.
      const blockers = countBlockers(keptFindings, agent.ciFailOn);

      // ---- Observability: agent_runs + ONE run_traces document --------------
      const outcomeCalls = outcome.calls ?? [];
      const nChunks = outcome.chunks.length;
      const measured = outcomeCalls.length === nChunks;
      if (!measured) {
        runLog.info(`Per-call timing unavailable (${outcomeCalls.length} call(s) for ${nChunks} chunk(s)); using an even split`);
      }
      const trace: RunTrace = {
        config: {
          agent: agent.name,
          version: String(agent.version),
          provider: agent.provider,
          model: agent.model,
          pr: pull.number,
          source: 'local',
        },
        stats: {
          duration_ms: durationMs,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          cost_usd: costUsd,
          findings: findingRows.length,
          grounding,
        },
        prompt_assembly: outcome.assembly,
        tool_calls: outcome.chunks.map((c, i) => ({
          tool: 'review_file',
          args: c.label,
          meta: outcome.mode,
          // Measured per call; even split only when the engine gave no matching call list.
          ms: measured
            ? Math.round(outcomeCalls[i]?.ms ?? 0)
            : Math.round(durationMs / Math.max(nChunks, 1)),
        })),
        raw_output: outcome.raw,
        model_calls: modelCallsTrace(outcomeCalls),
        prompt_block_tokens: promptBlockTokens(outcome.assembly),
        grounding_rejected: groundingRejectedTrace(outcome.dropped),
        memory_pulled: [],
        specs_read: projectCtx.docs.map((d) => d.path),
        ...(projectCtx.docs.length > 0 || projectCtx.skipped.length > 0
          ? { project_context: this.projectContextTrace(projectCtx) }
          : {}),
        // Persisted log = the run's FULL event buffer (incl. shared pre-work:
        // diff load + intent read), not just events recorded inside this method.
        log: runLog.logFor(runId),
      };
      runLog.info('Run complete; trace persisted');
      await this.repo.saveRunTrace(runId, trace);
      // Trace first, status last: 'done' must imply the trace is readable.
      await this.repo.completeAgentRun(runId, {
        status: 'done',
        durationMs,
        tokensIn,
        tokensOut,
        costUsd,
        findingsCount: findingRows.length,
        grounding,
        score: outcome.review.score,
        blockers,
        error: null,
      });

      this.container.runBus.complete(runId);

      return {
        review,
        findings: findingRows,
        grounding,
        raw: outcome.review,
        tokensIn,
        tokensOut,
        costUsd,
      };
    } catch (err) {
      // Failure/cancel: persist status + the error text + the log-so-far so the
      // run (and WHY it failed) is visible on the UI after a reload.
      const cancelled = err instanceof RunCancelledError;
      const status = cancelled ? 'cancelled' : 'failed';
      const msg = cancelled ? 'Cancelled by user' : (err as Error).message;
      runLog.error(cancelled ? 'Run cancelled by user' : `Run failed: ${msg}`);
      await this.repo
        .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed', Date.now() - start, skillBlocks, promptAssembled ? projectCtx : undefined, calls),
        )
        .catch(() => undefined);
      await this.repo
        .completeAgentRun(runId, {
          status,
          durationMs: Date.now() - start,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: null,
          findingsCount: 0,
          grounding: '0/0 passed',
          error: msg,
        })
        .catch(() => undefined);
      this.container.runBus.complete(runId);
      throw err;
    }
  }

  /**
   * Read the stored intent for the PR and map it to reviewer-core's PromptIntent.
   * `undefined` when none is stored or the read fails (logged, run continues).
   */
  private async loadStoredIntent(
    prId: string,
    runLog: RunLogger,
    logger?: Logger,
  ): Promise<PromptIntent | undefined> {
    try {
      const rec = await this.intent?.get(prId);
      if (!rec) {
        runLog.info('No stored PR intent — reviewing without it');
        return undefined;
      }
      runLog.info(`PR intent attached (confidence: ${rec.confidence})`);
      return {
        summary: rec.intent,
        inScope: rec.in_scope,
        outOfScope: rec.out_of_scope,
        riskAreas: rec.risk_areas,
        confidence: rec.confidence,
      };
    } catch (err) {
      logger?.warn({ prId, err: (err as Error).message }, 'intent: failed to read stored intent');
      return undefined;
    }
  }

  /**
   * Build a compact "Callers of changed symbols" digest for the prompt.
   *
   * Returns `undefined` when nothing should be added (flag off, no callers
   * found, or repo-intel errors) — `reviewPullRequest` omits the section in
   * that case (acceptance #10: flag off → identical prompt).
   *
   * Compact format: one bullet per caller, grouped by file. Trimmed (limit 10
   * rows per `getCallerSignatures` call) so the section stays under ~600
   * tokens even on heavy PRs.
   */
  private async buildCallersDigest(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return undefined;
    let rows;
    try {
      rows = await this.container.repoIntel.getCallerSignatures(repoId, changedFiles, 10);
    } catch (err) {
      // Never let an enrichment break the run — surface only as a Live Log info.
      runLog.info(`callers digest: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
    if (rows.length === 0) return undefined;

    const byFile = new Map<string, string[]>();
    for (const r of rows) {
      const lines = byFile.get(r.file) ?? [];
      lines.push(`- \`${r.symbol}\` — ${r.signature}`);
      byFile.set(r.file, lines);
    }
    const out: string[] = [];
    for (const [file, lines] of byFile) {
      out.push(`### ${file}`);
      out.push(...lines);
    }
    runLog.info(`callers digest: ${rows.length} caller signature(s) attached`);
    return out.join('\n');
  }

  /**
   * T3 — fetch the cached repo skeleton for the prompt's `## Repo skeleton`
   * slot. Returns `undefined` when repo-intel is off / the repo isn't indexed
   * (the facade degrades), so the prompt stays identical to the pre-T3 shape.
   */
  private async buildRepoMapDigest(
    repoId: string,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    try {
      const map = await this.container.repoIntel.getRepoMap(repoId);
      if (map.degraded || map.text.trim().length === 0) return undefined;
      runLog.info(`repo map: ${map.tokens} token(s) attached (cached=${map.cached})`);
      return map.text;
    } catch (err) {
      runLog.info(`repo map: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * T3 — a one-line "N of M changed files are in the top 5% most-depended-on"
   * note appended to the task framing, so the model prioritises hot core files.
   * Empty string when repo-intel is off / no changed file is hot.
   */
  private async buildRankNote(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return '';
    try {
      const ranks = await this.container.repoIntel.getFileRank(repoId, changedFiles);
      if (ranks.length === 0) return '';
      const hot = ranks.filter((r) => r.percentile >= 95);
      if (hot.length === 0) return '';
      runLog.info(`file rank: ${hot.length}/${changedFiles.length} changed file(s) in top 5%`);
      return `\n\n${hot.length} of ${changedFiles.length} changed file(s) are in the top 5% most-depended-on (high blast risk) — prioritise their correctness.`;
    } catch {
      return '';
    }
  }

  private projectContextTrace(ctx: RunProjectContext): NonNullable<RunTrace['project_context']> {
    return {
      included: ctx.docs.map((d) => ({ path: d.path, tokens: d.tokens, truncated: d.truncated })),
      skipped: ctx.skipped.map((x) => ({ path: x.path, reason: x.reason })),
    };
  }

  /**
   * A minimal RunTrace whose `log` is the run's full SSE buffer — persisted on
   * failure/cancel (and pre-work failures) so the events (and WHY it failed)
   * survive a reload, not just the in-memory stream.
   */
  private traceFromBuffer(
    runId: string,
    pull: PullRow,
    agent: ReviewAgent,
    grounding: string,
    durationMs = 0,
    skillBlocks: string[] = [],
    projectCtx?: RunProjectContext,
    calls: ModelCallUsage[] = [],
  ): RunTrace {
    const attached = projectCtx && (projectCtx.docs.length > 0 || projectCtx.skipped.length > 0);
    return {
      config: {
        agent: agent.name,
        version: String(agent.version),
        provider: agent.provider,
        model: agent.model,
        pr: pull.number,
        source: 'local',
      },
      stats: { duration_ms: durationMs, tokens_in: 0, tokens_out: 0, cost_usd: null, findings: 0, grounding },
      prompt_assembly: {
        system: agent.systemPrompt,
        skills: skillBlocks.length > 0 ? skillBlocks.join('\n\n') : null,
        memory: null,
        specs: projectCtx ? (renderProjectContextSection(projectCtx.docs) ?? null) : null,
        user: '',
      },
      tool_calls: [],
      raw_output: '',
      model_calls: modelCallsTrace(calls),
      memory_pulled: [],
      specs_read: projectCtx ? projectCtx.docs.map((d) => d.path) : [],
      ...(projectCtx && attached ? { project_context: this.projectContextTrace(projectCtx) } : {}),
      log: this.container.runBus.buffer(runId).map((e) => ({ t: e.t, kind: e.kind, msg: e.msg })),
    };
  }
}
