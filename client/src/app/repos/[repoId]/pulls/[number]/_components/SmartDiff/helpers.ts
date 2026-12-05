import type { FindingRecord, PrFile, SmartDiffGroup, SmartDiffRole } from "@devdigest/shared";
import { ALL_ROLES } from "./constants";

export interface JoinedGroup {
  role: SmartDiffRole;
  files: PrFile[];
}

/**
 * Join the server grouping with the PR's files. Server order is kept; paths
 * missing from the response fall into `core`; response paths unknown to
 * `prFiles` are dropped. All five roles are always present.
 */
export function joinGroups(groups: readonly SmartDiffGroup[], prFiles: readonly PrFile[]): JoinedGroup[] {
  const byPath = new Map(prFiles.map((f) => [f.path, f]));
  const placed = new Set<string>();
  const out: JoinedGroup[] = [];
  const seenRoles = new Set<SmartDiffRole>();

  for (const g of groups) {
    if (seenRoles.has(g.role)) continue;
    seenRoles.add(g.role);
    const files: PrFile[] = [];
    for (const sf of g.files) {
      const f = byPath.get(sf.path);
      if (!f || placed.has(sf.path)) continue;
      placed.add(sf.path);
      files.push(f);
    }
    out.push({ role: g.role, files });
  }
  for (const role of ALL_ROLES) {
    if (!seenRoles.has(role)) out.push({ role, files: [] });
  }
  const core = out.find((g) => g.role === "core") as JoinedGroup;
  for (const f of prFiles) {
    if (!placed.has(f.path)) core.files.push(f);
  }
  return out;
}

/** Number of files that have at least one finding. */
export function flaggedFileCount(files: readonly PrFile[], flagged: ReadonlySet<string>): number {
  return files.reduce((n, f) => n + (flagged.has(f.path) ? 1 : 0), 0);
}

/** Paths that carry at least one finding. */
export function flaggedPaths(findings: readonly Pick<FindingRecord, "file">[]): Set<string> {
  return new Set(findings.map((f) => f.file));
}
