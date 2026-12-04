import { z } from 'zod';
import {
  FINDINGS_LIMIT_DEFAULT,
  FINDINGS_LIMIT_MAX,
  WAIT_SECONDS_DEFAULT,
  WAIT_SECONDS_MAX,
} from '../constants.js';
import { SeveritySchema } from '../domain/types.js';

/** Common flat tool arguments (spec "Common arguments"). Texts are verbatim from the spec. */

export const repoArg = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'must look like "owner/name"')
  .describe('Repository as "owner/name", e.g. "acme/payments-api". Must already be added in DevDigest.');

export const prArg = z.int().min(1).describe('GitHub pull request number, e.g. 482.');

export const agentArg = z
  .string()
  .min(1)
  .max(100)
  .describe('Agent name or id from list_agents, e.g. "Security Reviewer".');

export const minSeverityArg = z
  .enum(SeveritySchema.options)
  .default('SUGGESTION')
  .describe('Lowest severity to include: CRITICAL, WARNING or SUGGESTION (default SUGGESTION).');

export const limitArg = z
  .int()
  .min(1)
  .max(FINDINGS_LIMIT_MAX)
  .default(FINDINGS_LIMIT_DEFAULT)
  .describe('Max findings to return, most severe first (1–100, default 20).');

export const offsetArg = z.int().min(0).default(0).describe('Skip this many findings for paging (default 0).');

export const waitSecondsArg = z
  .int()
  .min(0)
  .max(WAIT_SECONDS_MAX)
  .default(WAIT_SECONDS_DEFAULT)
  .describe('Max seconds to wait for the run to finish (0–1800, default 600). 0 = start and return immediately.');

export const includeDismissedArg = z
  .boolean()
  .default(false)
  .describe('Include findings dismissed in DevDigest. Default false.');

export const runIdArg = z.string().min(1).describe('Optional. Exact run id returned by run_agent_on_pr.');
