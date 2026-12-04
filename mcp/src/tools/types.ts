import type { z } from 'zod';
import { errors, type ToolError } from '../domain/errors.js';
import type { Clock } from '../ports/clock.js';
import type { DevDigestApi } from '../ports/devdigest-api.js';
import type { Logger } from '../ports/logger.js';

/**
 * Application-ring contracts. Tools know nothing about the MCP SDK, `fetch` or env:
 * they receive everything through `ToolContext`.
 */

export interface ToolContext {
  api: DevDigestApi;
  log: Logger;
  /** Aborts when the MCP client cancels the call. */
  signal: AbortSignal;
  clock: Clock;
  /** Poll interval for `waitForRun` (from config; tests use a small value). */
  pollMs: number;
  /** Present only when the client sent a progressToken. Must not throw. */
  reportProgress?: (progress: number, total: number, message?: string) => void | Promise<void>;
}

/** Successful result: a JSON-serialisable object (becomes structuredContent + text). */
export interface ToolSuccess {
  ok: true;
  data: Record<string, unknown>;
}
export interface ToolFailure {
  ok: false;
  error: ToolError;
}
export type ToolOutcome = ToolSuccess | ToolFailure;

export const succeed = (data: Record<string, unknown>): ToolOutcome => ({ ok: true, data });
export const fail = (error: ToolError): ToolOutcome => ({ ok: false, error });

/** Hints exposed to MCP clients (all booleans set explicitly). */
export interface ToolAnnotationsSpec {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** Read-only, idempotent, local-mirror tool. */
export const READ_ONLY: ToolAnnotationsSpec = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export interface ToolDefinition<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  inputSchema: S;
  outputSchema: z.ZodObject;
  annotations: ToolAnnotationsSpec;
  /** Receives validated args (defaults applied). May return `fail()` or throw `ToolError`. */
  handler(args: z.output<S>, ctx: ToolContext): Promise<ToolOutcome>;
}

/**
 * Type-erased tool as stored in the registry. `run` validates raw args with the tool's
 * own input schema (defaults applied) and then calls the typed handler; tests call it
 * with partial args.
 */
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodObject;
  readonly outputSchema: z.ZodObject;
  readonly annotations: ToolAnnotationsSpec;
  run(rawArgs: unknown, ctx: ToolContext): Promise<ToolOutcome>;
}

export function defineTool<S extends z.ZodObject>(def: ToolDefinition<S>): Tool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema,
    outputSchema: def.outputSchema,
    annotations: def.annotations,
    async run(rawArgs, ctx) {
      const parsed = def.inputSchema.safeParse(rawArgs);
      if (!parsed.success) {
        const details = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
        return fail(errors.invalidArguments(details));
      }
      return def.handler(parsed.data, ctx);
    },
  };
}
