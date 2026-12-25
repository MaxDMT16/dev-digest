import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { CiInstallInput, CiInstallResult, CiInstallationList, CiPreview, CiPreviewInput } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { CiExportRepository } from './repository.js';
import { CiExportService } from './service.js';

/**
 * Export to CI module (see server/specs/2026-12-19-export-to-ci.md). No model call anywhere.
 *   GET    /agents/:id/ci/installations -> CiInstallationList
 *   POST   /agents/:id/ci/preview       -> CiPreview
 *   POST   /agents/:id/ci/install       -> 201 CiInstallResult (opens a PR)
 *   POST   /agents/:id/ci/zip           -> application/zip
 *   DELETE /ci/installations/:id        -> 204 (studio row only)
 */
export default async function ciExportRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const c = app.container; // wiring: the only Container reads in this module
  const service = new CiExportService({
    store: new CiExportRepository(c.db),
    bundle: c.runnerBundle,
    github: () => c.github(),
    clock: () => new Date(),
  });

  app.get(
    '/agents/:id/ci/installations',
    { schema: { params: IdParams, response: { 200: CiInstallationList } } },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.listInstallations(workspaceId, req.params.id);
    },
  );

  app.post(
    '/agents/:id/ci/preview',
    {
      schema: { params: IdParams, body: CiPreviewInput, response: { 200: CiPreview } },
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(c, req);
      return service.preview(workspaceId, req.params.id, req.body, req.log);
    },
  );

  app.post(
    '/agents/:id/ci/install',
    {
      schema: { params: IdParams, body: CiInstallInput, response: { 201: CiInstallResult } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(c, req);
      const result = await service.installPr(workspaceId, req.params.id, req.body, req.log);
      return reply.status(201).send(result);
    },
  );

  app.post(
    '/agents/:id/ci/zip',
    {
      schema: { params: IdParams, body: CiInstallInput },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(c, req);
      const { bytes, filename } = await service.exportZip(workspaceId, req.params.id, req.body, req.log);
      return reply
        .header('content-disposition', `attachment; filename="${filename}"`)
        .type('application/zip')
        .send(Buffer.from(bytes));
    },
  );

  app.delete(
    '/ci/installations/:id',
    { schema: { params: IdParams } },
    async (req, reply) => {
      const { workspaceId } = await getContext(c, req);
      await service.removeInstallation(workspaceId, req.params.id);
      return reply.status(204).send();
    },
  );
}
