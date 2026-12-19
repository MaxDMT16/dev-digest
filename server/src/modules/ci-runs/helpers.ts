import {
  CiArtifactFinding,
  CiCheckState,
  CiSeverityCounts,
  Verdict,
  type CiInstallation,
  type CiCheckStatus,
} from '@devdigest/shared';
import { z } from 'zod';
import type { InstallationRecord } from './types.js';

/** Drizzle 0.45 wraps driver errors: check both `err.code` and `err.cause.code`. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}

export const ZERO_COUNTS: CiSeverityCounts = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };

/** Stored jsonb/text read defensively: a malformed row degrades instead of failing the list. */
export function parseCounts(v: unknown): CiSeverityCounts {
  const r = CiSeverityCounts.safeParse(v);
  return r.success ? r.data : ZERO_COUNTS;
}
export function parseFindings(v: unknown): CiArtifactFinding[] {
  const r = z.array(CiArtifactFinding).safeParse(v);
  return r.success ? r.data : [];
}
export function parseVerdict(v: unknown): Verdict | null {
  const r = Verdict.safeParse(v);
  return r.success ? r.data : null;
}
export function parseCheckState(v: unknown): CiCheckState {
  const r = CiCheckState.safeParse(v);
  return r.success ? r.data : 'never';
}

export function prGithubUrl(repoFullName: string, prNumber: number | null): string {
  return prNumber === null
    ? `https://github.com/${repoFullName}`
    : `https://github.com/${repoFullName}/pull/${prNumber}`;
}

export function splitRepo(fullName: string): { owner: string; name: string } {
  const i = fullName.indexOf('/');
  return { owner: fullName.slice(0, i), name: fullName.slice(i + 1) };
}

/** Workflow file name inside `.github/workflows/` (the GitHub API takes it as workflow id). */
export function workflowFileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Public DTO of an installation (drops the sync-only columns). */
export function toInstallationDto(r: InstallationRecord): CiInstallation {
  const { workspaceId: _w, prNumber: _p, activatedAt: _a, lastCheckedAt: _l, installedAtDate: _i, ...dto } = r;
  return dto;
}

const CHECK_PRIORITY: CiCheckState[] = [
  'rate_limited',
  'no_token',
  'no_access',
  'github_unavailable',
  'ok',
  'never',
];

/** One host status from every installation's check columns (worst state wins). */
export function aggregateCheck(items: Array<Pick<CiInstallation, 'check'>>): CiCheckStatus {
  if (items.length === 0) return { state: 'never', last_success_at: null, next_check_at: null };
  let worst = items[0]!.check;
  for (const it of items) {
    if (CHECK_PRIORITY.indexOf(it.check.state) < CHECK_PRIORITY.indexOf(worst.state)) worst = it.check;
  }
  const lastSuccess = items
    .map((i) => i.check.last_success_at)
    .filter((x): x is string => x !== null)
    .sort()
    .pop();
  return {
    state: worst.state,
    last_success_at: lastSuccess ?? null,
    next_check_at: worst.next_check_at,
  };
}
