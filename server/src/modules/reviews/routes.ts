import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AgentEstimates,
  LatestMultiAgentRun,
  MultiAgentRunDetail,
  MultiAgentRunList,
  RunRequest,
  StartMultiAgentRunBody,
  StartMultiAgentRunResponse,
} from '@devdigest/shared';
import type { RunEvent } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { ReviewService } from './service.js';
import { MultiRunService } from './multi-run-service.js';
import { ReviewRunLauncher } from './run-launcher.js';
import { ReviewRepository } from './repository.js';
import { ReviewRunExecutor } from './run-executor.js';
import { MultiRunRepository } from './repository/multi-run.repo.js';
import { REVIEW_START_RATE_LIMIT } from './constants.js';

/**
 * reviews module.
 *   POST   /pulls/:id/review  {agentId} | {all:true}  → run review(s); returns runs
 *   POST   /pulls/:id/multi-agent-runs  {agent_ids}    → start a parallel multi-agent run (2..5 agents)
 *   GET    /multi-agent-runs                           → 10 newest multi-agent runs
 *   GET    /multi-agent-runs/:id                       → one run with findings + location groups
 *   GET    /pulls/:id/multi-agent-runs/latest          → latest multi-agent run of a PR
 *   GET    /pulls/:id/agent-estimates                  → per-agent last local run (time/cost hint)
 *   GET    /runs/:id/events                            → SSE stream of RunEvent (replay-first)
 *   GET    /runs/:id/trace                             → the single-document RunTrace
 *   GET    /pulls/:id/reviews                          → persisted reviews + findings for a PR
 *   POST   /findings/:id/(accept|dismiss)              → finding actions
 */
const FINDING_ACTIONS = ['accept', 'dismiss'] as const;
export default async function reviewsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = new ReviewService(container);
  const reviewRepo = new ReviewRepository(container.db);
  const multiRuns = new MultiRunService({
    store: new MultiRunRepository(container.db),
    launcher: new ReviewRunLauncher({
      repo: reviewRepo,
      agents: container.agentsRepo,
      executor: new ReviewRunExecutor(
        container,
        reviewRepo,
        container.agentsRepo,
        { get: (prId) => container.intentRepo.get(prId) },
        { resolveForRun: (input) => container.projectContext.resolveForRun(input) },
      ),
      runBus: container.runBus,
    }),
    now: () => new Date(),
  });

  // ---- Run a review (manual trigger) -------------------------------
  // Tight per-route limit: each call can fan out to expensive LLM runs.
  // Body stays a tolerant manual parse (both fields optional; empty body is OK).
  app.post(
    '/pulls/:id/review',
    { schema: { params: IdParams }, config: { rateLimit: REVIEW_START_RATE_LIMIT } },
    async (req) => {
    const { workspaceId } = await getContext(container, req);
    const body = RunRequest.parse(req.body ?? {});
    const targets = await service.resolveTargets(workspaceId, {
      ...(body.agentId !== undefined ? { agentId: body.agentId } : {}),
      ...(body.all !== undefined ? { all: body.all } : {}),
    });
    const { runs, reviews } = await service.runReview(
      workspaceId,
      req.params.id,
      targets,
      req.log,
    );
    return { pr_id: req.params.id, runs, reviews };
  });

  // ---- Multi-agent runs (2..5 agents in parallel on one PR) ---------------
  app.post(
    '/pulls/:id/multi-agent-runs',
    {
      schema: { params: IdParams, body: StartMultiAgentRunBody, response: { 201: StartMultiAgentRunResponse } },
      config: { rateLimit: REVIEW_START_RATE_LIMIT },
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const result = await multiRuns.start(workspaceId, req.params.id, req.body.agent_ids, req.log);
      return reply.code(201).send(result);
    },
  );

  app.get('/multi-agent-runs', { schema: { response: { 200: MultiAgentRunList } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return multiRuns.recent(workspaceId);
  });

  app.get(
    '/multi-agent-runs/:id',
    { schema: { params: IdParams, response: { 200: MultiAgentRunDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return multiRuns.get(workspaceId, req.params.id);
    },
  );

  app.get(
    '/pulls/:id/multi-agent-runs/latest',
    { schema: { params: IdParams, response: { 200: LatestMultiAgentRun } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return multiRuns.latest(workspaceId, req.params.id);
    },
  );

  app.get(
    '/pulls/:id/agent-estimates',
    { schema: { params: IdParams, response: { 200: AgentEstimates } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return multiRuns.estimates(workspaceId, req.params.id);
    },
  );

  // ---- SSE: live run events (replay buffer first, then live; ends on done) -
  // No rate limit: SSE is one long-lived connection, not burst traffic.
  app.get(
    '/runs/:id/events',
    { schema: { params: IdParams }, config: { rateLimit: false } },
    async (req, reply) => {
    await getContext(container, req);
    const runId = req.params.id;

    reply.sse(
      (async function* () {
        // Bridge the in-memory RunBus to an async iterator the SSE plugin drains.
        const queue: RunEvent[] = [];
        let resolve: (() => void) | null = null;
        let done = false;

        const unsubscribe = container.runBus.subscribe(runId, (e) => {
          queue.push(e);
          resolve?.();
        });
        const offDone = container.runBus.onDone(runId, () => {
          done = true;
          resolve?.();
        });

        try {
          while (true) {
            if (queue.length === 0) {
              if (done) break;
              await new Promise<void>((r) => (resolve = r));
              resolve = null;
              continue;
            }
            const e = queue.shift()!;
            yield {
              id: String(e.seq),
              event: e.kind,
              data: JSON.stringify(e),
            };
          }
        } finally {
          unsubscribe();
          offDone();
        }
      })(),
    );
  });

  // ---- Active (in-flight) runs for a PR (server source of truth) ----------
  app.get('/pulls/:id/runs/active', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.activeRuns(workspaceId, req.params.id);
  });

  // ---- All runs for a PR (any status; the run history, incl. failures) -----
  app.get('/pulls/:id/runs', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.listRuns(workspaceId, req.params.id);
  });

  // ---- Delete one run from the history (+ its trace) ----------------------
  app.delete('/runs/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const ok = await service.deleteRun(workspaceId, req.params.id);
    return { ok };
  });

  // ---- Cancel an in-flight run --------------------------------------------
  app.post('/runs/:id/cancel', { schema: { params: IdParams } }, async (req) => {
    await getContext(container, req);
    await service.cancelRun(req.params.id);
    return { ok: true };
  });

  // ---- Run trace (single document; A5 enriches with multi-agent/stats) ----
  app.get('/runs/:id/trace', { schema: { params: IdParams } }, async (req) => {
    await getContext(container, req);
    const trace = await service.getRunTrace(req.params.id);
    if (!trace) throw new NotFoundError('Run trace not found');
    return trace;
  });

  // ---- Reads --------------------------------------------------------------
  app.get('/pulls/:id/reviews', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.reviewsForPull(workspaceId, req.params.id);
  });

  // ---- Delete a whole review run (one agent's pass) + its findings --------
  app.delete('/reviews/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const ok = await service.deleteReview(workspaceId, req.params.id);
    if (!ok) throw new NotFoundError('Review not found');
    return { ok: true };
  });

  // ---- Finding actions (accept / dismiss) ---------------------------------
  for (const action of FINDING_ACTIONS) {
    app.post(`/findings/:id/${action}`, { schema: { params: IdParams } }, async (req) => {
      const { workspaceId } = await getContext(container, req);
      const result = await service.actOnFinding(workspaceId, req.params.id, action);
      return result;
    });
  }
}
