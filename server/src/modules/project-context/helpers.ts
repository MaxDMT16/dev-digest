import type { ProjectDoc, ProjectDocType } from '@devdigest/shared';
import { BYTES_PER_TOKEN, DOC_FOLDERS, EXCLUDED_DOC_FOLDER } from './constants.js';
import type { AgentUsage } from './types.js';

const DOC_FOLDER_SET: ReadonlySet<string> = new Set(DOC_FOLDERS);

function isMarkdown(name: string): boolean {
  return name.toLowerCase().endsWith('.md');
}

function insideRoots(rel: string, roots: string[]): boolean {
  if (roots.length === 0) return true;
  return roots.some((r) => rel === r || rel.startsWith(r + '/'));
}

/**
 * Type of a project document, or `null` when the file is not one: a markdown
 * file with at least one ancestor folder in `DOC_FOLDERS` (innermost wins), no
 * `plans` folder anywhere, and inside a configured root when roots are set.
 */
export function classifyDocPath(rel: string, roots: string[]): ProjectDocType | null {
  const segments = rel.split('/');
  const name = segments[segments.length - 1] ?? '';
  if (!name || !isMarkdown(name)) return null;
  if (!insideRoots(rel, roots)) return null;
  const dirs = segments.slice(0, -1);
  if (dirs.includes(EXCLUDED_DOC_FOLDER)) return null;
  for (let i = dirs.length - 1; i >= 0; i--) {
    const d = dirs[i]!;
    if (DOC_FOLDER_SET.has(d)) return d as ProjectDocType;
  }
  return null;
}

/** Attachment paths come from the client: reject anything that is not a plain doc path. */
export function checkAttachmentPath(p: string, roots: string[]): 'ok' | 'unsafe' {
  if (!p) return 'unsafe';
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return 'unsafe';
  if (p.includes('\\') || p.includes('"') || p.includes('..')) return 'unsafe';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'unsafe';
  if (!isMarkdown(p)) return 'unsafe';
  return classifyDocPath(p, roots) === null ? 'unsafe' : 'ok';
}

export function estimateTokens(bytes: number): number {
  return Math.ceil(bytes / BYTES_PER_TOKEN);
}

/** UTF-8-safe head of `content`: at most `maxBytes` bytes, never a split character. */
export function cutUtf8(content: string, maxBytes: number): string {
  const buf = Buffer.from(content, 'utf8');
  if (buf.length <= maxBytes) return content;
  let end = Math.max(0, maxBytes);
  // Byte at `end` is the first one dropped; if it continues a character, back up to its lead byte.
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString('utf8');
}

/** Agent paths first, then each skill's in order; the first position of a path wins. */
export function mergeRunPaths(agentPaths: string[], skillPathsInOrder: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of [...agentPaths, ...skillPathsInOrder.flat()]) {
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

/**
 * Total-limit rule (AC-53): documents are kept in order while the running sum
 * fits; the first that does not fit, and every later one, is skipped.
 */
export function applyRunBudget<T extends { tokens: number }>(
  items: T[],
  maxTotalTokens: number,
): { kept: T[]; overflow: T[] } {
  const kept: T[] = [];
  let total = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (total + it.tokens > maxTotalTokens) return { kept, overflow: items.slice(i) };
    total += it.tokens;
    kept.push(it);
  }
  return { kept, overflow: [] };
}

/** How many agents use each path, directly or via an enabled skill; an agent counts once per path. */
export function countUsedBy(agents: AgentUsage[], skillPaths: Map<string, string[]>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const a of agents) {
    const paths = new Set<string>(a.ownPaths);
    for (const id of a.skillIds) for (const p of skillPaths.get(id) ?? []) paths.add(p);
    for (const p of paths) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return counts;
}

export function toProjectDoc(
  file: { path: string; size: number },
  type: ProjectDocType,
  usedBy: number,
): ProjectDoc {
  const i = file.path.lastIndexOf('/');
  return {
    path: file.path,
    name: i < 0 ? file.path : file.path.slice(i + 1),
    dir: i < 0 ? '' : file.path.slice(0, i),
    type,
    size_bytes: file.size,
    tokens: estimateTokens(file.size),
    used_by: usedBy,
  };
}
