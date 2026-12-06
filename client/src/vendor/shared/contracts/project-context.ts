import { z } from 'zod';

/** Innermost `specs` / `docs` / `insights` ancestor folder (AC-4). */
export const ProjectDocType = z.enum(['specs', 'docs', 'insights']);
export type ProjectDocType = z.infer<typeof ProjectDocType>;

/** One project document. `path` is clone-root relative, forward slashes (AC-5). */
export const ProjectDoc = z.object({
  path: z.string(),
  name: z.string(), // file name
  dir: z.string(), // folder path, '' at clone root
  type: ProjectDocType,
  size_bytes: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(), // ceil(size_bytes / 4), an estimate
  used_by: z.number().int().nonnegative(), // AC-13
});
export type ProjectDoc = z.infer<typeof ProjectDoc>;

export const ProjectDocListStatus = z.enum(['ok', 'no_clone']);
export const ProjectDocList = z.object({
  status: ProjectDocListStatus,
  docs: z.array(ProjectDoc), // path order, at most the list limit (AC-8)
  total: z.number().int().nonnegative(), // matches before the limit
  truncated: z.boolean(),
  scanned_at: z.string(), // ISO timestamp of this scan (AC-14)
  folders: z.array(z.string()), // scanned folder names, for the empty state (AC-19)
});
export type ProjectDocList = z.infer<typeof ProjectDocList>;

export const ProjectDocContentQuery = z.object({ path: z.string().min(1).max(1024) });
export const ProjectDocContent = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), path: z.string(), content: z.string(), size_bytes: z.number().int().nonnegative() }),
  z.object({ status: z.literal('too_large'), path: z.string(), size_bytes: z.number().int().nonnegative() }),
  z.object({ status: z.literal('missing'), path: z.string() }),
]);
export type ProjectDocContent = z.infer<typeof ProjectDocContent>;

/** Ordered attached paths of one agent or skill. */
export const ContextAttachments = z.object({ paths: z.array(z.string()) });
export type ContextAttachments = z.infer<typeof ContextAttachments>;
export const SetContextAttachmentsBody = z.object({
  paths: z.array(z.string().min(1).max(512)).max(100),
});
export type SetContextAttachmentsBody = z.infer<typeof SetContextAttachmentsBody>;

export const ProjectContextSkipReason = z.enum(['missing', 'unsafe_path', 'total_limit', 'no_clone']);
export type ProjectContextSkipReason = z.infer<typeof ProjectContextSkipReason>;
export const ProjectContextIncluded = z.object({
  path: z.string(),
  tokens: z.number().int().nonnegative(),
  truncated: z.boolean(), // per-document limit applied (AC-52, AC-60)
});
export const ProjectContextSkipped = z.object({ path: z.string(), reason: ProjectContextSkipReason });
export const ProjectContextTrace = z.object({
  included: z.array(ProjectContextIncluded), // prompt order
  skipped: z.array(ProjectContextSkipped),
});
export type ProjectContextTrace = z.infer<typeof ProjectContextTrace>;
