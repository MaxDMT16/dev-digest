import { getBlastRadius } from './get-blast-radius.js';
import { getConventions } from './get-conventions.js';
import { getFindings } from './get-findings.js';
import { listAgents } from './list-agents.js';
import { runAgentOnPr } from './run-agent-on-pr.js';
import type { Tool } from './types.js';

/** The 5 tools in their stable registration order (spec: Goals). */
export const TOOLS: readonly Tool[] = [listAgents, runAgentOnPr, getFindings, getConventions, getBlastRadius];
