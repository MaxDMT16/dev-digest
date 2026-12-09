import { BYTES_PER_TOKEN } from './constants.js';

const encoder = new TextEncoder();

/** `ceil(utf8 bytes / 4)`: the same rule as project-context (server/INSIGHTS.md:63). */
export function estimateTokens(text: string): number {
  return Math.ceil(encoder.encode(text).length / BYTES_PER_TOKEN);
}

/** Cut to at most `max` UTF-16 units without splitting a surrogate pair. */
export function cutChars(text: string, max: number): string {
  if (max <= 0) return '';
  if (text.length <= max) return text;
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1; // high surrogate without its low half
  return text.slice(0, end);
}

/** Cut so that `estimateTokens(result) <= maxTokens`. */
export function cutTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return '';
  let out = cutChars(text, maxTokens * BYTES_PER_TOKEN);
  while (out.length > 0 && estimateTokens(out) > maxTokens) {
    out = cutChars(out, Math.max(0, Math.floor(out.length * 0.9) - 1));
  }
  return out;
}

/** Break any `</untrusted` variant (case, inner spaces) so author text cannot close its fence. */
export function neutralizeFence(text: string): string {
  return text.replace(/<\s*\/\s*untrusted/gi, '<\\/untrusted');
}
