import { z } from 'zod';
import { MAX_SUMMARY_CHARS } from '../constants.js';
import { waitForRun } from '../app/wait.js';
import { errors } from '../domain/errors.js';
import {
  collectFindings,
  countBySeverity,
  fitToBudget,
  projectFinding,
  truncate,
} from '../domain/format.js';
import { resolveAgent, resolvePull, resolveRepo } from '../domain/resolve.js';
import {
  ProjectedFindingSchema,
  SeverityCountsSchema,
  VerdictSchema,
  type ReviewRecord,
} from '../domain/types.js';
import { agentArg, limitArg, minSeverityArg, prArg, repoArg, waitSecondsArg } from './args.js';
import { defineTool, fail, succeed, type ToolContext, type ToolOutcome } from './types.js';

export const runAgentOnPrInput = z.strictObject({
  repo: repoArg,
  pr: prArg,
  agent: agentArg,
  wait_seconds: waitSecondsArg,
  min_severity: minSeverityArg,
  limit: limitArg,
});

export const runAgentOnPrOutput = z.object({
  status: z.enum(['done', 'running', 'cancelled']),
  repo: z.string(),
  pr: z.number().int(),
  agent: z.string(),
  agent_enabled: z.boolean(),
  run_id: z.string(),
  reused_run: z.boolean(),
  verdict: VerdictSchema.optional(),
  score: z.number().optional(),
  summary: z.string().optional(),
  counts: SeverityCountsSchema.optional(),
  total: z.number().int().optional(),
  returned: z.number().int().optional(),
  findings: z.array(ProjectedFindingSchema).optional(),
  truncated: z.boolean().optional(),
  next: z.string().optional(),
});

/** Finds the review produced by `runId`; retries the fetch once (spec: one extra fetch). */
async function findReview(prId: string, runId: string, ctx: ToolContext): Promise<ReviewRecord | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reviews = await ctx.api.listReviews(prId, ctx.signal);
    const match = reviews.find((r) => r.runId === runId);
    if (match) return match;
  }
  return null;
}

/** Progress notifications must never break the poll loop. */
function safeProgress(ctx: ToolContext, progress: number, total: number, message: string): void {
  if (!ctx.reportProgress) return;
  try {
    void Promise.resolve(ctx.reportProgress(progress, total, message)).catch(() => undefined);
  } catch {
    // ignore: progress is best-effort
  }
}

export const runAgentOnPr = defineTool({
  name: 'run_agent_on_pr',
  description:
    'Run one DevDigest reviewer agent on a GitHub pull request and return the finished review: verdict, summary, severity counts and findings (file, line, title, message). Use when the user asks to review or re-review a PR with a specific agent. Do NOT use it to read an existing review — call get_findings instead (instant, free). Side effects: starts a paid LLM run that usually takes 30 s to a few minutes; this tool waits for it and reports progress. Limit: 10 starts per minute. If the same agent is already running on this PR, it attaches to that run instead of starting a new one. If the wait exceeds wait_seconds it returns status "running" with run_id — then call get_findings(repo, pr, run_id). The repo must already be added in DevDigest.',
  inputSchema: runAgentOnPrInput,
  outputSchema: runAgentOnPrOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  async handler(args, ctx): Promise<ToolOutcome> {
    const { api, signal } = ctx;
    const repo = resolveRepo(await api.listRepos(signal), args.repo);
    const pull = resolvePull(await api.listPulls(repo.id, signal), repo.fullName, args.pr);
    const agent = resolveAgent(await api.listAgents(signal), args.agent);

    const active = (await api.listActiveRuns(pull.id, signal)).find((r) => r.agentId === agent.id);
    let runId: string;
    let reused: boolean;
    if (active) {
      runId = active.runId;
      reused = true;
    } else {
      const started = await api.startReview(pull.id, agent.id, signal);
      const first = started[0];
      if (!first) throw errors.contractMismatch('POST /pulls/:id/review');
      runId = first.runId;
      reused = false;
    }

    const base = {
      repo: repo.fullName,
      pr: pull.number,
      agent: agent.name,
      agent_enabled: agent.enabled,
      run_id: runId,
      reused_run: reused,
    };
    const stillRunning = (): ToolOutcome =>
      succeed({
        status: 'running',
        ...base,
        next: `Review still running: call get_findings(repo='${repo.fullName}', pr=${pull.number}, run_id='${runId}') later to collect it.`,
      });

    if (args.wait_seconds <= 0) return stillRunning();

    const waited = await waitForRun(
      { api, clock: ctx.clock, signal },
      {
        prId: pull.id,
        runId,
        waitSeconds: args.wait_seconds,
        pollMs: ctx.pollMs,
        onProgress: (elapsed, total) =>
          safeProgress(ctx, elapsed, total, `review by '${agent.name}' running, ${elapsed}s`),
      },
    );
    if (waited.state === 'running') return stillRunning();

    const { run } = waited;
    if (run.status === 'failed') return fail(errors.runFailed(runId, agent.name, run.error));
    if (run.status === 'cancelled') {
      return succeed({
        status: 'cancelled',
        ...base,
        next: 'The run was cancelled in DevDigest. Call run_agent_on_pr again to start a new review.',
      });
    }
    if (run.status !== 'done') throw errors.contractMismatch('GET /pulls/:id/runs');

    const review = await findReview(pull.id, runId, ctx);
    if (!review) throw errors.contractMismatch('GET /pulls/:id/reviews');

    const filtered = collectFindings([review], { minSeverity: args.min_severity, includeDismissed: false });
    const total = filtered.length;
    const counts = countBySeverity(filtered.map((s) => s.finding));
    const projected = filtered.slice(0, args.limit).map((s) => projectFinding(s.finding));
    const { output } = fitToBudget(
      projected,
      (shown, meta) => ({
        status: 'done' as const,
        ...base,
        ...(review.verdict !== null ? { verdict: review.verdict } : {}),
        ...(review.score !== null ? { score: review.score } : {}),
        summary: truncate(review.summary ?? '', MAX_SUMMARY_CHARS),
        counts,
        total,
        returned: shown.length,
        findings: [...shown],
        truncated: meta.truncated,
        ...(meta.next !== undefined ? { next: meta.next } : {}),
      }),
      { total },
    );
    return succeed(output);
  },
});
