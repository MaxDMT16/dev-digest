import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { DeriveIntentBody, PrIntentRecord, PrIntentResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { readContainedFile } from '../../platform/contained-read.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { IntentService, type GetLlmForFeature } from './service.js';

/**
 * Intent module (see server/specs/2026-11-29-intent-layer.md).
 *   GET  /pulls/:id/intent  -> PrIntentResponse (stored intent or null; pure read)
 *   POST /pulls/:id/intent  -> PrIntentRecord   (derive; stored row reused unless force)
 */
export default async function intentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;

  const getLlmForFeature: GetLlmForFeature = async (workspaceId, feature) => {
    const { provider, model } = await resolveFeatureModel(container, workspaceId, feature);
    const llm = await container.llm(provider);
    return { llm, model, provider };
  };
  const service = new IntentService({
    repository: container.intentRepo,
    getGitHub: () => container.github(),
    getLlmForFeature,
    git: container.git,
    readDoc: readContainedFile,
  });

  app.get(
    '/pulls/:id/intent',
    { schema: { params: IdParams, response: { 200: PrIntentResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return { intent: await service.get(workspaceId, req.params.id) };
    },
  );

  // Tight limit: each forced call is an LLM call. Body stays a tolerant manual parse.
  app.post(
    '/pulls/:id/intent',
    {
      schema: { params: IdParams, response: { 200: PrIntentRecord } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      const body = DeriveIntentBody.parse(req.body ?? {});
      return service.derive(workspaceId, req.params.id, { force: body.force === true }, req.log);
    },
  );
}
