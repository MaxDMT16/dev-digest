import { z } from 'zod';
import { errors } from '../domain/errors.js';
import { READ_ONLY, defineTool, fail } from './types.js';
import { prArg, repoArg } from './args.js';

export const getBlastRadiusInput = z.strictObject({ repo: repoArg, pr: prArg });

/** Mirrors BlastRadius: server/src/vendor/shared/contracts/brief.ts:43-71. */
export const getBlastRadiusOutput = z.object({
  changed_symbols: z.array(z.object({ name: z.string(), file: z.string(), kind: z.string() })),
  downstream: z.array(
    z.object({
      symbol: z.string(),
      callers: z.array(z.object({ name: z.string(), file: z.string(), line: z.number().int() })),
      endpoints_affected: z.array(z.string()),
      crons_affected: z.array(z.string()),
    }),
  ),
  summary: z.string(),
});

export const getBlastRadius = defineTool({
  name: 'get_blast_radius',
  description:
    '[Not implemented yet] Will return a pull request\'s impact map: changed symbols and the downstream files and symbols that depend on them. Intended for "what else could this PR break?" questions. Currently always returns an error; use get_findings for review output meanwhile.',
  inputSchema: getBlastRadiusInput,
  outputSchema: getBlastRadiusOutput,
  annotations: READ_ONLY,
  async handler() {
    // TODO(blast-radius): M4 homework. Resolve repo + PR, then call the API's blast-radius
    // endpoint through a new DevDigestApi method (and add it to the adapter whitelist test).
    return fail(errors.notImplemented('get_blast_radius'));
  },
});
