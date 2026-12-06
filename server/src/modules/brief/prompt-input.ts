import type {
  BlastRadius,
  BriefInputReason,
  BriefInputStatus,
  SmartDiffRole,
} from '@devdigest/shared';
import { wrapUntrusted } from '../../platform/prompt.js';
import {
  BUDGET_DESCRIPTION_TOKENS,
  BUDGET_DOC_TOKENS,
  BUDGET_TOTAL_TOKENS,
  MAX_CALLER_ENTRIES,
  MAX_FILES_LISTED,
  MAX_INTENT_CHARS,
  MAX_TITLE_CHARS,
} from './constants.js';
import type { Range } from './ranges.js';
import { cutChars, cutTokens, estimateTokens, neutralizeFence } from './text.js';

/** Deliberately has NO patch field: hunk bodies cannot reach the prompt (AC-30). */
export interface BriefPromptFile {
  path: string;
  additions: number;
  deletions: number;
  role: SmartDiffRole;
  ranges: Range[] | null;
}

export interface BriefPromptInput {
  title: string;
  description: string | null;
  intent: { intent: string; in_scope: string[]; out_of_scope: string[] } | null;
  blast: {
    state: 'ok' | 'partial' | 'missing';
    reason?: BriefInputReason | null;
    data: Pick<BlastRadius, 'summary' | 'downstream'> | null;
  };
  documents: {
    docs: Array<{ path: string; content: string }>;
    missing: 'none_attached' | 'no_clone' | null;
    /** The reader already cut or skipped something for its own budget. */
    truncated: boolean;
  };
  files: BriefPromptFile[];
}

export interface BriefUserMessage {
  text: string;
  inputs: BriefInputStatus[];
  tokens: number;
  /** Exactly the caller entries listed in the text (after the cap): the grounding whitelist. */
  callerLines: Map<string, Set<number>>;
}

const MARKER = '\n[truncated]';
const MORE_FILES = (n: number): string => `+${n} more files`;

const safeLabel = (s: string): string => s.replace(/[^A-Za-z0-9._/ -]/g, '_');
const fence = (label: string, text: string): string => wrapUntrusted(label, neutralizeFence(text));

function formatRanges(ranges: Range[] | null): string {
  if (ranges === null) return 'ranges: unknown';
  if (ranges.length === 0) return 'ranges: none';
  return `ranges: ${ranges.map((r) => (r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`)).join(',')}`;
}

const fileLine = (f: BriefPromptFile): string =>
  `${f.path} +${f.additions} -${f.deletions} [${f.role}] ${formatRanges(f.ranges)}`;

function collectCallers(blast: BriefPromptInput['blast']): Array<{ symbol: string; file: string; line: number }> {
  if (blast.state === 'missing' || !blast.data) return [];
  const seen = new Set<string>();
  const out: Array<{ symbol: string; file: string; line: number }> = [];
  for (const d of blast.data.downstream) {
    for (const c of d.callers) {
      const key = `${c.file}:${c.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ symbol: d.symbol, file: c.file, line: c.line });
      if (out.length >= MAX_CALLER_ENTRIES) return out;
    }
  }
  return out;
}

/**
 * Build the user message under the token budget (AC-29..32). `systemTokens` (the rendered system
 * prompt) counts toward BUDGET_TOTAL_TOKENS. Trim order when over: documents, file list, description.
 */
export function buildBriefUserMessage(
  input: BriefPromptInput,
  opts: { systemTokens: number },
): BriefUserMessage {
  const trimmed = { documents: false, files: false, description: false };

  // ---- per-input caps ----
  let description = (input.description ?? '').trim();
  if (estimateTokens(description) > BUDGET_DESCRIPTION_TOKENS) {
    description = cutTokens(description, BUDGET_DESCRIPTION_TOKENS - 4) + MARKER;
    trimmed.description = true;
  }

  let docs = input.documents.docs.map((d) => ({ path: d.path, content: d.content }));
  {
    let left = BUDGET_DOC_TOKENS;
    const kept: typeof docs = [];
    for (const d of docs) {
      const t = estimateTokens(d.content);
      if (t <= left) {
        kept.push(d);
        left -= t;
      } else {
        if (left > 0) kept.push({ path: d.path, content: cutTokens(d.content, left) });
        trimmed.documents = true;
        break;
      }
    }
    docs = kept;
  }

  const files = input.files;
  let listed = Math.min(files.length, MAX_FILES_LISTED);
  if (files.length > listed) trimmed.files = true;

  const callers = collectCallers(input.blast);
  const intent = input.intent;

  const render = (): string => {
    const parts: string[] = [];
    parts.push(`## Title\n${fence('pr-title', cutChars(input.title, MAX_TITLE_CHARS))}`);
    parts.push(
      `## Description\n${description === '' ? '(empty)' : fence('pr-description', description)}`,
    );
    if (intent) {
      const body = cutChars(
        [
          `Intent: ${intent.intent}`,
          `In scope: ${intent.in_scope.join('; ') || '(none)'}`,
          `Out of scope: ${intent.out_of_scope.join('; ') || '(none)'}`,
        ].join('\n'),
        MAX_INTENT_CHARS,
      );
      parts.push(`## Stored intent\n${fence('pr-intent', body)}`);
    } else {
      parts.push('## Stored intent\n(not available)');
    }
    if (input.blast.state === 'missing' || !input.blast.data) {
      parts.push('## Blast radius\n(not available)');
    } else {
      const lines = [input.blast.data.summary];
      if (callers.length > 0) {
        lines.push('Callers (file:line):');
        for (const c of callers) lines.push(`${c.file}:${c.line} (${c.symbol})`);
      }
      parts.push(`## Blast radius\n${fence('blast-radius', lines.join('\n'))}`);
    }
    const fileLines = files.slice(0, listed).map(fileLine);
    if (files.length > listed) fileLines.push(MORE_FILES(files.length - listed));
    parts.push(
      `## Changed files\n${fileLines.length === 0 ? '(none)' : fence('changed-files', fileLines.join('\n'))}`,
    );
    if (docs.length > 0) {
      parts.push(
        `## Attached documents\n${docs.map((d) => fence(`doc:${safeLabel(d.path)}`, d.content)).join('\n\n')}`,
      );
    } else {
      parts.push('## Attached documents\n(none)');
    }
    return parts.join('\n\n');
  };

  // ---- total budget: documents, then files, then description ----
  let text = render();
  const over = (): number => opts.systemTokens + estimateTokens(text) - BUDGET_TOTAL_TOKENS;

  while (over() > 0 && docs.length > 0) {
    const overflow = over();
    const last = docs[docs.length - 1]!;
    const t = estimateTokens(last.content);
    trimmed.documents = true;
    if (t <= overflow) docs.pop();
    else last.content = cutTokens(last.content, t - overflow);
    if (last.content === '' && docs[docs.length - 1] === last) docs.pop();
    text = render();
  }
  while (over() > 0 && listed > 0) {
    listed = Math.max(0, listed - Math.max(1, Math.ceil(over() / 40)));
    trimmed.files = true;
    text = render();
  }
  if (over() > 0 && description !== '') {
    const t = estimateTokens(description);
    description = cutTokens(description, Math.max(0, t - over()));
    trimmed.description = true;
    text = render();
  }

  // ---- statuses ----
  const inputs: BriefInputStatus[] = [];
  if (!intent) inputs.push({ input: 'intent', status: 'missing' });
  if (input.blast.state === 'missing') {
    inputs.push({ input: 'blast_radius', status: 'missing', reason: input.blast.reason ?? 'unavailable' });
  } else if (input.blast.state === 'partial') {
    inputs.push({ input: 'blast_radius', status: 'partial', reason: input.blast.reason ?? 'index_partial' });
  }
  if (input.documents.missing) {
    inputs.push({ input: 'documents', status: 'missing', reason: input.documents.missing });
  } else if (trimmed.documents || input.documents.truncated) {
    inputs.push({ input: 'documents', status: 'truncated', reason: 'budget' });
  }
  if ((input.description ?? '').trim() === '') {
    inputs.push({ input: 'description', status: 'missing' });
  } else if (trimmed.description) {
    inputs.push({ input: 'description', status: 'truncated', reason: 'budget' });
  }
  if (trimmed.files) inputs.push({ input: 'changed_files', status: 'truncated', reason: 'budget' });

  const callerLines = new Map<string, Set<number>>();
  for (const c of callers) {
    const set = callerLines.get(c.file) ?? new Set<number>();
    set.add(c.line);
    callerLines.set(c.file, set);
  }

  return { text, inputs, tokens: estimateTokens(text), callerLines };
}
