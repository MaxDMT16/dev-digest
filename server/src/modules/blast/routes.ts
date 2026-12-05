import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { BlastRadius } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { BlastRepository } from './repository.js';
import { BlastService } from './service.js';

/**
 * Blast radius (see docs/specs/2026-12-05-blast-radius.md).
 *   GET /pulls/:id/blast-radius -> BlastRadius (read from the persistent index only)
 */
export default async function blastRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const store = new BlastRepository(container.db);
  // Lazy lookup so test overrides / spies on `container.repoIntel` take effect.
  const repoIntel = {
    getBlastRadius: (...a: Parameters<typeof container.repoIntel.getBlastRadius>) =>
      container.repoIntel.getBlastRadius(...a),
  };

  const service = new BlastService({ store, repoIntel });

  app.get(
    '/pulls/:id/blast-radius',
    { schema: { params: IdParams, response: { 200: BlastRadius } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.get(workspaceId, req.params.id, req.log);
    },
  );
}
