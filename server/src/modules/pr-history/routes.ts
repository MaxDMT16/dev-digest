import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrHistory } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { PrHistoryRepository } from './repository.js';
import { PrHistoryService } from './service.js';

/**
 * Prior PRs (see docs/specs/2026-12-05-blast-radius.md, D10).
 *   GET /pulls/:id/history -> PrHistory (degraded 200 without a token / on GitHub errors)
 */
export default async function prHistoryRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  // One service per app: it owns the in-memory TTL cache.
  const service = new PrHistoryService({
    store: new PrHistoryRepository(container.db),
    getGitHub: () => container.github(),
  });

  app.get(
    '/pulls/:id/history',
    { schema: { params: IdParams, response: { 200: PrHistory } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.get(workspaceId, req.params.id, req.log);
    },
  );
}
