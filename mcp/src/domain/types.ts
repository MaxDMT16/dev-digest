import { z } from 'zod';

/**
 * Domain types: what the tools reason about. Camel-case, minimal, independent of the
 * HTTP wire format (the adapter maps wire -> these).
 */

export const SeveritySchema = z.enum(['CRITICAL', 'WARNING', 'SUGGESTION']);
export type Severity = z.infer<typeof SeveritySchema>;

export const VerdictSchema = z.enum(['request_changes', 'comment', 'approve']);
export type Verdict = z.infer<typeof VerdictSchema>;

export const RunStatusSchema = z.enum(['running', 'done', 'failed', 'cancelled']);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export interface RepoRef {
  id: string;
  fullName: string;
}

export interface PullRef {
  id: string;
  number: number;
  title: string;
}

export interface AgentInfo {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  provider: string;
  model: string;
}

/** A run created by `startReview` or listed as active. */
export interface RunTarget {
  runId: string;
  agentId: string | null;
  agentName: string | null;
}

export interface RunInfo {
  runId: string;
  agentId: string | null;
  agentName: string | null;
  /** Raw status string from the API; `running | done | failed | cancelled` in practice. */
  status: string;
  error: string | null;
}

export interface FindingRecord {
  id: string;
  severity: Severity;
  category: string;
  title: string;
  file: string;
  startLine: number;
  endLine: number;
  rationale: string;
  confidence: number;
  dismissed: boolean;
}

export interface ReviewRecord {
  id: string;
  runId: string | null;
  agentId: string | null;
  agentName: string | null;
  verdict: Verdict | null;
  summary: string | null;
  score: number | null;
  createdAt: string;
  findings: FindingRecord[];
}

export type ConventionStatus = 'accepted' | 'pending' | 'rejected';

export interface ConventionRecord {
  id: string;
  rule: string;
  category: string;
  status: ConventionStatus;
  confidence: number;
  evidencePath: string;
  evidenceStartLine: number;
  evidenceEndLine: number;
}

export interface ConventionScanRecord {
  createdAt: string;
  model: string;
  sourceSha: string | null;
  sampleFileCount: number;
}

export interface ConventionsData {
  scan: ConventionScanRecord | null;
  candidates: ConventionRecord[];
}

export interface BlastCaller {
  name: string;
  file: string;
  line: number;
}

export interface BlastChangedSymbol {
  name: string;
  file: string;
  kind: string;
}

export interface BlastDownstream {
  symbol: string;
  file: string | null;
  kind: string | null;
  /** Real number of direct callers (may exceed `callers.length`, which the server caps). */
  callersTotal: number;
  callers: BlastCaller[];
  endpointsAffected: string[];
  cronsAffected: string[];
}

export interface BlastRadiusData {
  changedSymbols: BlastChangedSymbol[];
  downstream: BlastDownstream[];
  summary: string;
  degraded: boolean;
  reason: string | null;
  /** Commit the line numbers refer to (the indexed commit). */
  refSha: string | null;
}

// ---- Output building blocks shared by tools (Zod: also used in outputSchema) ----

export const SeverityCountsSchema = z.object({
  CRITICAL: z.number().int(),
  WARNING: z.number().int(),
  SUGGESTION: z.number().int(),
});
export type SeverityCounts = z.infer<typeof SeverityCountsSchema>;

/** Finding as returned to the model: no suggestion, confidence, ids, trace or costs. */
export const ProjectedFindingSchema = z.object({
  severity: SeveritySchema,
  category: z.string(),
  file: z.string(),
  line: z.number().int(),
  end_line: z.number().int(),
  title: z.string(),
  message: z.string(),
});
export type ProjectedFinding = z.infer<typeof ProjectedFindingSchema>;

/** Same as {@link ProjectedFindingSchema} plus the agent that produced it (get_findings). */
export const AgentFindingSchema = ProjectedFindingSchema.extend({ agent: z.string() });
export type AgentFinding = z.infer<typeof AgentFindingSchema>;
