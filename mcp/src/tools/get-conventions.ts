import { z } from 'zod';
import { CONVENTIONS_LIMIT_DEFAULT } from '../constants.js';
import { fitToBudget, paginate, truncate } from '../domain/format.js';
import { resolveRepo } from '../domain/resolve.js';
import type { ConventionRecord, ConventionStatus } from '../domain/types.js';
import { repoArg } from './args.js';
import { READ_ONLY, defineTool, succeed } from './types.js';

export const getConventionsInput = z.strictObject({
  repo: repoArg,
  status: z
    .enum(['accepted', 'pending', 'rejected', 'all'])
    .default('accepted')
    .describe('accepted (default), pending, rejected or all.'),
  category: z
    .string()
    .min(1)
    .max(50)
    .optional()
    .describe('Optional. Only conventions of this category, e.g. "naming" or "error-handling".'),
  limit: z
    .int()
    .min(1)
    .max(100)
    .default(CONVENTIONS_LIMIT_DEFAULT)
    .describe('Max conventions to return (1–100, default 50).'),
});

export const getConventionsOutput = z.object({
  repo: z.string(),
  scan: z
    .object({
      created_at: z.string(),
      model: z.string(),
      source_sha: z.string().nullable(),
      sample_file_count: z.number().int(),
    })
    .nullable(),
  counts: z.object({ accepted: z.number().int(), pending: z.number().int(), rejected: z.number().int() }),
  conventions: z.array(
    z.object({
      rule: z.string(),
      category: z.string(),
      status: z.enum(['accepted', 'pending', 'rejected']),
      confidence: z.number(),
      evidence: z.string(),
    }),
  ),
  truncated: z.boolean(),
  next: z.string().optional(),
});

const MAX_RULE_CHARS = 500;

const formatEvidence = (c: ConventionRecord): string => `${c.evidencePath}:${c.evidenceStartLine}-${c.evidenceEndLine}`;

const project = (c: ConventionRecord) => ({
  rule: truncate(c.rule, MAX_RULE_CHARS),
  category: c.category,
  status: c.status,
  confidence: c.confidence,
  evidence: formatEvidence(c),
});

export const getConventions = defineTool({
  name: 'get_conventions',
  description:
    'Get the coding conventions DevDigest extracted for a repository: rule, category, status, confidence and evidence (file:lines). Use when writing or reviewing code in that repo and you need its house rules, or when the user asks about the repo\'s conventions. Read-only, instant, no LLM cost; it does not run extraction (that happens in the DevDigest UI). Returns accepted conventions by default; pass status="all" to include pending and rejected candidates. Returns {scan, counts, conventions[]}.',
  inputSchema: getConventionsInput,
  outputSchema: getConventionsOutput,
  annotations: READ_ONLY,
  async handler(args, ctx) {
    const repo = resolveRepo(await ctx.api.listRepos(ctx.signal), args.repo);
    const { scan, candidates } = await ctx.api.getConventions(repo.id, ctx.signal);

    // Counts are always over all candidates, before any filtering.
    const counts: Record<ConventionStatus, number> = { accepted: 0, pending: 0, rejected: 0 };
    for (const c of candidates) counts[c.status] += 1;

    const matching = candidates
      .filter((c) => args.status === 'all' || c.status === args.status)
      .filter((c) => args.category === undefined || c.category.toLowerCase() === args.category.toLowerCase())
      .sort((a, b) => b.confidence - a.confidence);
    const page = paginate(matching, 0, args.limit);
    const projected = page.map(project);

    const notes: string[] = [];
    if (scan === null) {
      notes.push(
        'No convention scan exists for this repo yet. Run convention extraction in the DevDigest UI (Conventions page), then call get_conventions again.',
      );
    } else if (matching.length === 0) {
      if (args.status === 'accepted' && counts.accepted === 0 && counts.pending + counts.rejected > 0) {
        notes.push(
          `No accepted conventions yet (${counts.pending} pending, ${counts.rejected} rejected). Pass status="pending" or status="all" to see them, or accept candidates in the DevDigest UI.`,
        );
      } else if (args.category !== undefined) {
        notes.push(`No conventions match category "${args.category}" with status "${args.status}". Try another category or status="all".`);
      }
    }

    const cappedByLimit = matching.length > page.length;
    const narrow = (shown: number): string =>
      `Showing ${shown} of ${matching.length} matching conventions; narrow with status=…, category=… or a smaller limit.`;

    const { output } = fitToBudget(
      projected,
      (shown, meta) => {
        const truncated = meta.truncated || cappedByLimit;
        const next = [...notes, ...(truncated ? [narrow(shown.length)] : [])].join(' ');
        return {
          repo: repo.fullName,
          scan: scan
            ? {
                created_at: scan.createdAt,
                model: scan.model,
                source_sha: scan.sourceSha,
                sample_file_count: scan.sampleFileCount,
              }
            : null,
          counts,
          conventions: shown,
          truncated,
          ...(next ? { next } : {}),
        };
      },
      { total: matching.length },
    );
    return succeed(output);
  },
});
