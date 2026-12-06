/* project-context.ts — pure domain helpers for project documents attached to
   an agent or a skill. No React, no fetch. */
import type { ProjectDoc, ProjectDocType } from "@devdigest/shared";

export interface AttachmentRow {
  path: string;
  name: string;
  dir: string;
  /** null only for an attached path that is no longer in the repository. */
  type: ProjectDocType | null;
  tokens: number;
  usedBy: number;
  attached: boolean;
  /** Attached, but the loaded list does not contain the path. */
  missing: boolean;
}

function splitPath(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, dir: "" } : { name: path.slice(i + 1), dir: path.slice(0, i) };
}

/**
 * Attached rows first, in attachment order (flagged `missing` when the list is
 * loaded and lacks the path), then the unattached documents in path order.
 * `docs === undefined` means "not loaded": nothing is flagged missing.
 */
export function buildAttachmentRows(
  docs: ProjectDoc[] | undefined,
  attachedPaths: string[],
): AttachmentRow[] {
  const byPath = new Map((docs ?? []).map((d) => [d.path, d]));
  const seen = new Set<string>();
  const rows: AttachmentRow[] = [];
  for (const path of attachedPaths) {
    if (seen.has(path)) continue;
    seen.add(path);
    const d = byPath.get(path);
    rows.push(
      d
        ? { path, name: d.name, dir: d.dir, type: d.type, tokens: d.tokens, usedBy: d.used_by, attached: true, missing: false }
        : { path, ...splitPath(path), type: null, tokens: 0, usedBy: 0, attached: true, missing: docs !== undefined },
    );
  }
  const rest = (docs ?? [])
    .filter((d) => !seen.has(d.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const d of rest) {
    rows.push({
      path: d.path, name: d.name, dir: d.dir, type: d.type, tokens: d.tokens, usedBy: d.used_by,
      attached: false, missing: false,
    });
  }
  return rows;
}

/** Case-insensitive substring match on the full path. */
export function filterRowsByPath<T extends { path: string }>(rows: T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  return needle ? rows.filter((r) => r.path.toLowerCase().includes(needle)) : rows;
}

/** Estimated tokens of attached documents that still exist. */
export function attachedTokenTotal(rows: AttachmentRow[]): number {
  return rows.reduce((n, r) => (r.attached && !r.missing ? n + r.tokens : n), 0);
}

/** AC-28: attached documents among the listed (present) ones vs. the listed total. */
export function attachedOfListed(rows: AttachmentRow[]): { attached: number; listed: number } {
  return {
    attached: rows.filter((r) => r.attached && !r.missing).length,
    listed: rows.filter((r) => !r.missing).length,
  };
}

/** Add the path at the end, or remove it. */
export function toggleAttachment(paths: string[], path: string): string[] {
  return paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path];
}

/** Move one attached path by `delta` positions; out-of-range or unknown is a no-op. */
export function moveAttachment(paths: string[], path: string, delta: -1 | 1): string[] {
  const i = paths.indexOf(path);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= paths.length) return paths;
  const next = [...paths];
  const a = next[i] as string;
  next[i] = next[j] as string;
  next[j] = a;
  return next;
}

/** Drag and drop: put `from` at the position of `to`. */
export function moveAttachmentTo(paths: string[], from: string, to: string): string[] {
  const i = paths.indexOf(from);
  const j = paths.indexOf(to);
  if (i < 0 || j < 0 || i === j) return paths;
  const next = [...paths];
  next.splice(i, 1);
  next.splice(j, 0, from);
  return next;
}
