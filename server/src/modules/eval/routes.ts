import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EvalCaseCreateBody, EvalCaseUpdateBody, EvalCompareQuery, EvalPeriodQuery } from '@devdigest/shared';
import {
  EvalAgentSummary,
  EvalCase,
  EvalCaseDraft,
  EvalCaseList,
  EvalCaseResult,
  EvalDashboard,
  EvalPromoteResult,
  EvalRunComparison,
  EvalRunDetail,
  EvalRunSummary,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { parseUnifiedDiff } from '../../adapters/git/diff-parser.js';
import { formatSkillBlock } from '../skills/helpers.js';
import { EVAL_BODY_LIMIT_BYTES, EVAL_CASE_TIMEOUT_MS, EVAL_RATE_LIMIT } from './constants.js';
import { EvalRepository } from './repository.js';
import { EvalCaseExecutor, EvalRunRunner } from './run-executor.js';
import { EvalService } from './service.js';

/**
 * eval module (SPEC-03). Every route resolves the agent as (workspace, agent)
 * first (404 otherwise, no model call). Handlers: context -> one service call.
 */
const CaseParams = z.object({ id: z.string().uuid(), caseId: z.string().uuid() });
const RunParams = z.object({ id: z.string().uuid(), runId: z.string().uuid() });

export default async function evalRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // ---- wiring block: the only Container reads in this module -------------
  const c = app.container;
  const now = () => new Date();
  const store = new EvalRepository(c.db, app.log);
  // The runner outlives any request: it logs through the app logger.
  const executorDeps = { store, parseDiff: parseUnifiedDiff, now, timeoutMs: EVAL_CASE_TIMEOUT_MS, log: app.log };
  const service = new EvalService({
    store,
    skills: {
      resolve: async (agentId) =>
        (await c.skillsRepo.resolvedForAgent(agentId)).map((s) => ({
          ref: { id: s.id, name: s.name, version: s.version },
          block: formatSkillBlock(s),
        })),
    },
    agentPromoter: { promote: (ws, agentId, cfg) => c.agentsRepo.promoteConfig(ws, agentId, cfg) },
    llm: (p) => c.llmForEval(p),
    parseDiff: parseUnifiedDiff,
    caseExecutor: new EvalCaseExecutor(executorDeps),
    runner: new EvalRunRunner(executorDeps),
    now,
  });

  // AC-26: an oversized body is a 413 naming the limit; every other error keeps
  // the parent (app.ts) handler's behaviour.
  app.setErrorHandler(async (err, _req, reply) => {
    if ((err as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.status(413).send({
        error: {
          code: 'payload_too_large',
          message: `Case input exceeds the 1 MB request limit (${EVAL_BODY_LIMIT_BYTES.toLocaleString('en-US')} bytes); nothing was saved`,
        },
      });
    }
    throw err;
  });

  // ---- cases ---------------------------------------------------------------
  app.get(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, response: { 200: EvalCaseList } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.listCases(workspaceId, req.params.id);
    },
  );

  app.post(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, body: EvalCaseCreateBody, response: { 201: EvalCase } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(c, req);
      const created = await service.createCase(workspaceId, req.params.id, req.body);
      return reply.status(201).send(created);
    },
  );

  app.get(
    '/agents/:id/eval-cases/:caseId',
    { schema: { params: CaseParams, response: { 200: EvalCase } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.getCase(workspaceId, req.params.id, req.params.caseId);
    },
  );

  app.put(
    '/agents/:id/eval-cases/:caseId',
    { schema: { params: CaseParams, body: EvalCaseUpdateBody, response: { 200: EvalCase } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.updateCase(workspaceId, req.params.id, req.params.caseId, req.body);
    },
  );

  app.delete('/agents/:id/eval-cases/:caseId', { schema: { params: CaseParams } }, async (req, reply) => {
    const { workspaceId } = await getContext(c, req);
    await service.deleteCase(workspaceId, req.params.id, req.params.caseId);
    return reply.status(204).send();
  });

  app.post(
    '/agents/:id/eval-cases/:caseId/confirm',
    { schema: { params: CaseParams, response: { 200: EvalCase } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.confirmCase(workspaceId, req.params.id, req.params.caseId);
    },
  );

  // Each call is a billed model call: tight per-route limit.
  app.post(
    '/agents/:id/eval-cases/:caseId/run',
    { schema: { params: CaseParams, response: { 200: EvalCaseResult } }, config: { rateLimit: { ...EVAL_RATE_LIMIT } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.runCase(workspaceId, req.params.id, req.params.caseId);
    },
  );

  app.get(
    '/findings/:id/eval-case-draft',
    { schema: { params: IdParams, response: { 200: EvalCaseDraft } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.draftFromFinding(workspaceId, req.params.id);
    },
  );

  // ---- runs ----------------------------------------------------------------
  app.post(
    '/agents/:id/eval-runs',
    { schema: { params: IdParams, response: { 202: EvalRunSummary } }, config: { rateLimit: { ...EVAL_RATE_LIMIT } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(c, req);
      const run = await service.startRun(workspaceId, req.params.id, req.log);
      return reply.status(202).send(run);
    },
  );

  app.get(
    '/agents/:id/eval-runs/compare',
    { schema: { params: IdParams, querystring: EvalCompareQuery, response: { 200: EvalRunComparison } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.compare(workspaceId, req.params.id, req.query.a, req.query.b);
    },
  );

  app.get(
    '/agents/:id/eval-runs/:runId',
    { schema: { params: RunParams, response: { 200: EvalRunDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.getRun(workspaceId, req.params.id, req.params.runId);
    },
  );

  app.post(
    '/agents/:id/eval-runs/:runId/promote',
    { schema: { params: RunParams, response: { 200: EvalPromoteResult } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.promote(workspaceId, req.params.id, req.params.runId);
    },
  );

  app.get(
    '/agents/:id/eval-summary',
    { schema: { params: IdParams, querystring: EvalPeriodQuery, response: { 200: EvalAgentSummary } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.summary(workspaceId, req.params.id, req.query.days);
    },
  );

  app.get('/eval/dashboard', { schema: { response: { 200: EvalDashboard } } }, async (req) => {
    const { workspaceId } = await getContext(c, req);
    return service.dashboard(workspaceId);
  });
}
