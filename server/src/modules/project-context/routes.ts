import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  ContextAttachments,
  ProjectDocContent,
  ProjectDocContentQuery,
  ProjectDocList,
  SetContextAttachmentsBody,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { readContainedFileResult } from '../../platform/contained-read.js';
import { directoryExists, walkMarkdownFiles } from '../../platform/md-walk.js';
import { ProjectContextRepository } from './repository.js';
import { ProjectContextService } from './service.js';

/**
 * Project context (see server/specs/2026-12-06-project-context.md).
 *   GET  /repos/:id/context-docs            -> ProjectDocList
 *   GET  /repos/:id/context-docs/content    -> ProjectDocContent
 *   GET|PUT /agents/:id/context-docs        -> ContextAttachments
 *   GET|PUT /skills/:id/context-docs        -> ContextAttachments
 */
export default async function projectContextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const c = container; // wiring: the only Container reads in this module
  const service = new ProjectContextService({
    store: new ProjectContextRepository(c.db),
    fs: { walk: walkMarkdownFiles, read: readContainedFileResult, exists: directoryExists },
    roots: c.config.projectContextRoots,
    now: () => new Date(),
  });

  app.get(
    '/repos/:id/context-docs',
    { schema: { params: IdParams, response: { 200: ProjectDocList } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.listDocs(workspaceId, req.params.id);
    },
  );

  app.get(
    '/repos/:id/context-docs/content',
    { schema: { params: IdParams, querystring: ProjectDocContentQuery, response: { 200: ProjectDocContent } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.readDoc(workspaceId, req.params.id, req.query.path);
    },
  );

  app.get(
    '/agents/:id/context-docs',
    { schema: { params: IdParams, response: { 200: ContextAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getAgentAttachments(workspaceId, req.params.id);
    },
  );

  app.put(
    '/agents/:id/context-docs',
    { schema: { params: IdParams, body: SetContextAttachmentsBody, response: { 200: ContextAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.setAgentAttachments(workspaceId, req.params.id, req.body);
    },
  );

  app.get(
    '/skills/:id/context-docs',
    { schema: { params: IdParams, response: { 200: ContextAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getSkillAttachments(workspaceId, req.params.id);
    },
  );

  app.put(
    '/skills/:id/context-docs',
    { schema: { params: IdParams, body: SetContextAttachmentsBody, response: { 200: ContextAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.setSkillAttachments(workspaceId, req.params.id, req.body);
    },
  );
}
