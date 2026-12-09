import { z } from 'zod';

/**
 * PR Brief building blocks: Intent, Blast radius, Risks, PR History,
 * Smart Diff. Composed into PrBrief.
 */

// ---- Intent ----
export const IntentConfidence = z.enum(['high', 'medium', 'low']);
export type IntentConfidence = z.infer<typeof IntentConfidence>;

export const IntentSourceKind = z.enum([
  'title',
  'body',
  'branch',
  'commits',
  'files',
  'issue',
  'doc',
  'external',
]);
export type IntentSourceKind = z.infer<typeof IntentSourceKind>;

export const IntentSourceStatus = z.enum(['used', 'truncated', 'missing', 'unfetched']);
export type IntentSourceStatus = z.infer<typeof IntentSourceStatus>;

/** One input the intent was derived from, with how it was consumed. */
export const IntentSource = z.object({
  kind: IntentSourceKind,
  ref: z.string().max(300),
  status: IntentSourceStatus,
});
export type IntentSource = z.infer<typeof IntentSource>;

export const Intent = z.object({
  intent: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
  risk_areas: z.array(z.string()).default([]),
});
export type Intent = z.infer<typeof Intent>;

// ---- Blast radius ----
export const ChangedSymbol = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.string(),
});
export type ChangedSymbol = z.infer<typeof ChangedSymbol>;

export const BlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
});
export type BlastCaller = z.infer<typeof BlastCaller>;

export const BlastDegradedReason = z.enum([
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
]);
export type BlastDegradedReason = z.infer<typeof BlastDegradedReason>;

export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
  file: z.string().optional(), // file that declares the symbol
  kind: z.string().optional(),
  callers_total: z.number().int().nonnegative().optional(), // count before per-symbol cap -> "+N more"
});
export type DownstreamImpact = z.infer<typeof DownstreamImpact>;

export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
  degraded: z.boolean().optional(),
  reason: BlastDegradedReason.nullish(),
  ref_sha: z.string().nullish(), // last_indexed_sha, else head_sha
});
export type BlastRadius = z.infer<typeof BlastRadius>;

// ---- Risks ----
export const RiskSeverity = z.enum(['high', 'medium', 'low']);
export type RiskSeverity = z.infer<typeof RiskSeverity>;

export const Risk = z.object({
  kind: z.string(),
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  file_refs: z.array(z.string()),
});
export type Risk = z.infer<typeof Risk>;

export const Risks = z.object({
  risks: z.array(Risk),
});
export type Risks = z.infer<typeof Risks>;

// ---- PR Brief (SPEC-02) ----
export const ReviewFocusItem = z.object({ file: z.string(), line: z.number().int(), reason: z.string() });
export type ReviewFocusItem = z.infer<typeof ReviewFocusItem>;

/** What the model must return (validated by completeStructured; no .max/.default on purpose). */
export const BriefModelOutput = z.object({
  summary: z.string(),
  risks: z.array(Risk),               // file_refs: "path" | "path:line" | "path:start-end"
  review_focus: z.array(ReviewFocusItem),
});
export type BriefModelOutput = z.infer<typeof BriefModelOutput>;

export const BriefInputName = z.enum(['intent', 'blast_radius', 'documents', 'description', 'changed_files']);
export type BriefInputName = z.infer<typeof BriefInputName>;
export const BriefInputState = z.enum(['missing', 'truncated', 'partial']);
export type BriefInputState = z.infer<typeof BriefInputState>;
export const BriefInputReason = z.enum([
  'flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data', 'unavailable', // blast
  'none_attached', 'no_clone', 'budget',                                                   // documents / trims
]);
export type BriefInputReason = z.infer<typeof BriefInputReason>;
export const BriefInputStatus = z.object({
  input: BriefInputName,
  status: BriefInputState,
  reason: BriefInputReason.nullish(),
});
export type BriefInputStatus = z.infer<typeof BriefInputStatus>;

/** Stored in pr_brief.json and returned by both routes. */
export const PrBriefRecord = z.object({
  summary: z.string(),
  risks: z.array(Risk),
  review_focus: z.array(ReviewFocusItem),
  inputs: z.array(BriefInputStatus),        // empty = nothing missing/truncated (AC-6)
  head_sha: z.string().nullable(),
  model: z.string(),
  tokens_in: z.number().int().nonnegative().nullable(),
  tokens_out: z.number().int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(), // null = unknown, never 0 (server/INSIGHTS.md:10)
  generated_at: z.string(),
});
export type PrBriefRecord = z.infer<typeof PrBriefRecord>;

export const PrBriefResponse = z.object({ brief: PrBriefRecord.nullable(), stale: z.boolean() });
export type PrBriefResponse = z.infer<typeof PrBriefResponse>;

// ---- PR History ----
export const PrHistoryItem = z.object({
  pr_number: z.number().int(),
  title: z.string(),
  merged_at: z.string(),
  author: z.string(),
  files_overlap: z.array(z.string()),
  notes: z.string(),
});
export type PrHistoryItem = z.infer<typeof PrHistoryItem>;

export const PrHistoryDegradedReason = z.enum(['no_token', 'github_error', 'rate_limited', 'no_files']);
export type PrHistoryDegradedReason = z.infer<typeof PrHistoryDegradedReason>;

export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
  degraded: z.boolean().optional(),
  reason: PrHistoryDegradedReason.nullish(),
});
export type PrHistory = z.infer<typeof PrHistory>;

// ---- Smart Diff ----
export const SmartDiffRole = z.enum(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
export type SmartDiffRole = z.infer<typeof SmartDiffRole>;

export const SmartDiffFile = z.object({
  path: z.string(),
  pseudocode_summary: z.string().nullish(),
  additions: z.number().int(),
  deletions: z.number().int(),
  finding_lines: z.array(z.number().int()),
});
export type SmartDiffFile = z.infer<typeof SmartDiffFile>;

export const SmartDiffGroup = z.object({
  role: SmartDiffRole,
  files: z.array(SmartDiffFile),
});
export type SmartDiffGroup = z.infer<typeof SmartDiffGroup>;

export const ProposedSplit = z.object({
  name: z.string(),
  files: z.array(z.string()),
});
export type ProposedSplit = z.infer<typeof ProposedSplit>;

export const SmartDiff = z.object({
  groups: z.array(SmartDiffGroup),
  split_suggestion: z.object({
    too_big: z.boolean(),
    total_lines: z.number().int(),
    proposed_splits: z.array(ProposedSplit),
  }),
});
export type SmartDiff = z.infer<typeof SmartDiff>;

// ---- Composed PR Brief (pr_brief.json) ----
export const PrBrief = z.object({
  intent: Intent,
  blast: BlastRadius,
  risks: Risks,
  history: PrHistory,
});
export type PrBrief = z.infer<typeof PrBrief>;
