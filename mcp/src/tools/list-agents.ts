import { z } from 'zod';
import { MAX_AGENT_DESCRIPTION_CHARS } from '../constants.js';
import { truncate } from '../domain/format.js';
import { READ_ONLY, defineTool, succeed } from './types.js';

export const listAgentsInput = z.strictObject({
  enabled_only: z
    .boolean()
    .default(false)
    .describe('Only return enabled agents. Default false (disabled agents are listed with enabled=false).'),
});

export const listAgentsOutput = z.object({
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      description: z.string(),
      enabled: z.boolean(),
      provider: z.string(),
      model: z.string(),
    }),
  ),
  next: z.string(),
});

export const listAgents = defineTool({
  name: 'list_agents',
  description:
    'List the AI reviewer agents configured in DevDigest (id, name, description, enabled, model). Call this when you need a valid `agent` value for run_agent_on_pr or get_findings, or when the user asks which reviewers are available. Read-only and instant; no LLM cost. Returns {agents[]}. Pass enabled_only=true to hide disabled agents.',
  inputSchema: listAgentsInput,
  outputSchema: listAgentsOutput,
  annotations: READ_ONLY,
  async handler(args, ctx) {
    const all = await ctx.api.listAgents(ctx.signal);
    const agents = all
      .filter((a) => a.enabled || !args.enabled_only)
      .map((a) => ({
        id: a.id,
        name: a.name,
        description: truncate(a.description, MAX_AGENT_DESCRIPTION_CHARS),
        enabled: a.enabled,
        provider: a.provider,
        model: a.model,
      }));
    const next =
      agents.length === 0
        ? 'No agents match; create or enable one in the DevDigest web app (Agents), or call list_agents without enabled_only.'
        : 'Pass an agent name or id as `agent` to get_findings (free) or run_agent_on_pr (paid, takes minutes).';
    return succeed({ agents, next });
  },
});
