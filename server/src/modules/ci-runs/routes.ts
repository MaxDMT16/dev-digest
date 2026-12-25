import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { CiRunsQuery, CiRunsResponse, CiSyncInput, CiSyncResult } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { CiRunsRepository } from './repository.js';
import { CiRunsService } from './service.js';

/**
 * CI runs module (see server/specs/2026-12-19-export-to-ci.md).
 *   POST /ci/sync  -> CiSyncResult   (pull workflow results from GitHub; no LLM)
 *   GET  /ci/runs  -> CiRunsResponse (accepted runs, notices, installations)
 */
export default async function ciRunsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const c = app.container; // wiring: the only Container reads in this module
  const service = new CiRunsService({
    store: new CiRunsRepository(c.db),
    github: () => c.github(),
    clock: { now: () => new Date() },
  });

  app.post(
    '/ci/sync',
    {
      schema: { body: CiSyncInput, response: { 200: CiSyncResult } },
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.sync(workspaceId, req.body);
    },
  );

  app.get(
    '/ci/runs',
    { schema: { querystring: CiRunsQuery, response: { 200: CiRunsResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.listRuns(workspaceId, req.query);
    },
  );
}
