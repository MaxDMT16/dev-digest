import type { BriefModelOutput, ReviewFocusItem, Risk } from '@devdigest/shared';
import { ExternalServiceError } from '../../platform/errors.js';
import { MAX_FOCUS_ITEMS, MAX_RISKS, MAX_SUMMARY_CHARS } from './constants.js';
import { formatFileRef, parseFileRef } from './helpers.js';
import type { Range } from './ranges.js';
import { cutChars } from './text.js';

export interface GroundingContext {
  /** Changed file path -> new-side changed ranges (`null` = unknown, any line >= 1 is accepted). */
  changed: Map<string, Range[] | null>;
  /**
   * Caller file -> caller lines. Must be built from EXACTLY the caller entries that were listed in
   * the prompt (after the MAX_CALLER_ENTRIES cap), so the model can only cite what it saw.
   */
  callerLines: Map<string, Set<number>>;
}

export interface GroundedBrief {
  summary: string;
  risks: Risk[];
  review_focus: ReviewFocusItem[];
  dropped: { risks: number; focus: number };
}

/** Drop everything the model could not have seen, then cap. Grounding runs before the caps. */
export function groundBrief(out: BriefModelOutput, ctx: GroundingContext): GroundedBrief {
  const summary = cutChars(out.summary.trim(), MAX_SUMMARY_CHARS).trim();
  if (summary === '') throw new ExternalServiceError('Model returned an empty summary');

  const known = (path: string): boolean => ctx.changed.has(path) || ctx.callerLines.has(path);

  const risks: Risk[] = [];
  for (const risk of out.risks) {
    const refs: string[] = [];
    for (const raw of risk.file_refs) {
      const ref = parseFileRef(raw);
      if (ref && known(ref.path)) refs.push(formatFileRef(ref));
    }
    if (refs.length > 0) risks.push({ ...risk, file_refs: refs });
  }

  const focus: ReviewFocusItem[] = [];
  for (const item of out.review_focus) {
    if (ctx.changed.has(item.file)) {
      const ranges = ctx.changed.get(item.file) ?? null;
      const ok =
        ranges === null
          ? item.line >= 1
          : ranges.some((r) => item.line >= r.start && item.line <= r.end);
      if (ok) focus.push(item);
    } else if (ctx.callerLines.get(item.file)?.has(item.line)) {
      focus.push(item);
    }
  }

  return {
    summary,
    risks: risks.slice(0, MAX_RISKS),
    review_focus: focus.slice(0, MAX_FOCUS_ITEMS),
    dropped: {
      risks: out.risks.length - risks.length,
      focus: out.review_focus.length - focus.length,
    },
  };
}
