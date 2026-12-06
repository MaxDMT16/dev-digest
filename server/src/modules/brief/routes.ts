import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrBriefResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { classifyPath } from '../smart-diff/classifier.js';
import { BriefRepository } from './repository.js';
import { BriefService } from './service.js';
import type { GetLlmForFeature } from './types.js';

/**
 * PR Brief module (see server/specs/2026-12-06-pr-brief.md).
 *   GET  /pulls/:id/brief  -> PrBriefResponse (stored brief or null + stale; pure read)
 *   POST /pulls/:id/brief  -> PrBriefResponse (generate or refresh; one LLM call)
 */
export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const c = app.container; // wiring: the only Container reads in this module. All lookups are lazy.

  const getLlmForFeature: GetLlmForFeature = async (workspaceId, feature) => {
    const { provider, model } = await resolveFeatureModel(c, workspaceId, feature);
    const llm = await c.llm(provider);
    return { llm, model, provider };
  };
  const service = new BriefService({
    store: new BriefRepository(c.db),
    intent: { get: (id) => c.intentRepo.get(id) },
    blast: { get: (ws, id, log) => c.blast.get(ws, id, log) },
    docs: { resolveForWorkspace: (input) => c.projectContext.resolveForWorkspace(input) },
    getLlmForFeature,
    classifyRole: classifyPath,
    now: () => new Date(),
  });

  app.get(
    '/pulls/:id/brief',
    { schema: { params: IdParams, response: { 200: PrBriefResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.get(workspaceId, req.params.id, req.log);
    },
  );

  // Tight limit: each call is an LLM call. No body.
  app.post(
    '/pulls/:id/brief',
    {
      schema: { params: IdParams, response: { 200: PrBriefResponse } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.generate(workspaceId, req.params.id, req.log);
    },
  );
}
