import type { BriefInputStatus, PrBriefRecord } from '@devdigest/shared';
import type { GroundedBrief } from './grounding.js';

export interface ParsedFileRef {
  path: string;
  start: number | null;
  end: number | null;
}

/**
 * Splits `path`, `path:line` or `path:start-end`. Only the LAST `:\d+(-\d+)?` suffix counts, so
 * paths that contain colons survive. Returns null for an empty path.
 */
export function parseFileRef(ref: string): ParsedFileRef | null {
  const raw = ref.trim();
  const m = /^(.*):(\d+)(?:-(\d+))?$/.exec(raw);
  if (m && m[1]) {
    const a = Number(m[2]);
    const b = m[3] === undefined ? a : Number(m[3]);
    if (a >= 1) return { path: m[1], start: a, end: Math.max(a, b) };
    return { path: m[1], start: null, end: null };
  }
  return raw === '' ? null : { path: raw, start: null, end: null };
}

/** Canonical form: `path` | `path:a` | `path:a-b`. */
export function formatFileRef(ref: ParsedFileRef): string {
  if (ref.start == null) return ref.path;
  if (ref.end == null || ref.end === ref.start) return `${ref.path}:${ref.start}`;
  return `${ref.path}:${ref.start}-${ref.end}`;
}

/** Stale only when both heads are known and differ. */
export function isBriefStale(recordHead: string | null, currentHead: string | null): boolean {
  return recordHead != null && currentHead != null && recordHead !== currentHead;
}

export interface BriefRecordMeta {
  inputs: BriefInputStatus[];
  headSha: string | null;
  model: string;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null; // null = unknown, never 0
  generatedAt: string;
}

export function toRecord(grounded: GroundedBrief, meta: BriefRecordMeta): PrBriefRecord {
  return {
    summary: grounded.summary,
    risks: grounded.risks,
    review_focus: grounded.review_focus,
    inputs: meta.inputs,
    head_sha: meta.headSha,
    model: meta.model,
    tokens_in: meta.tokensIn,
    tokens_out: meta.tokensOut,
    cost_usd: meta.costUsd,
    generated_at: meta.generatedAt,
  };
}
