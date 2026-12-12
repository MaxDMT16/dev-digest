import type {
  EvalCaseCounts,
  EvalConfigSnapshot,
  EvalExpectation,
  EvalMetricDeltas,
  EvalMetricKey,
  EvalMetrics,
  EvalRegression,
  EvalResultFinding,
  EvalResultStatus,
  EvalSkillChange,
  EvalSkillDrift,
  EvalSkillRef,
  Finding,
} from '@devdigest/shared';
import type { UnifiedDiff } from '@devdigest/shared';
import { EVAL_REGRESSION_PP } from './constants.js';

/** Pure scoring for the eval pipeline (D4). No I/O, no adapters. */

export type Range = [number, number];
export type NewSideRanges = Map<string, Range[]>;

export function normalizePath(p: string): string {
  return p.replace(/^(\.\/)+/, '');
}

/** New-side hunk ranges per normalized path; `newLines = 0` yields no range. */
export function newSideRanges(diff: UnifiedDiff): NewSideRanges {
  const out: NewSideRanges = new Map();
  for (const f of diff.files) {
    const key = normalizePath(f.path);
    const list = out.get(key) ?? [];
    for (const h of f.hunks) {
      if (h.newLines > 0) list.push([h.newStart, h.newStart + h.newLines - 1]);
    }
    out.set(key, list);
  }
  return out;
}

const overlaps = (a: Range, b: Range): boolean => a[0] <= b[1] && b[0] <= a[1];

const findingRange = (f: Finding): Range => [f.start_line, Math.max(f.end_line, f.start_line)];
const expectationRange = (e: EvalExpectation): Range => [e.start_line, e.end_line ?? e.start_line];

const matches = (f: Finding, e: EvalExpectation): boolean =>
  normalizePath(f.file) === normalizePath(e.file) && overlaps(findingRange(f), expectationRange(e));

export interface ScoreCaseInput {
  expectations: EvalExpectation[];
  kept: Finding[];
  returned: Finding[];
  ranges: NewSideRanges;
}

export interface ScoreCaseResult {
  status: Exclude<EvalResultStatus, 'error'>;
  expected_count: number;
  got_count: number;
  counts: EvalCaseCounts;
  findings: EvalResultFinding[];
}

export function scoreCase(input: ScoreCaseInput): ScoreCaseResult {
  const { expectations, kept, returned, ranges } = input;
  const mustFind = expectations.filter((e) => e.kind === 'must_find');
  const mustNot = expectations.filter((e) => e.kind === 'must_not_flag');

  const mustFindMatched = mustFind.filter((e) => kept.some((f) => matches(f, e))).length;
  let hits = 0;
  let tp = 0;
  let unexpected = 0;
  for (const f of kept) {
    const isHit = mustNot.some((e) => matches(f, e));
    if (isHit) hits += 1;
    else if (mustFind.some((e) => matches(f, e))) tp += 1;
    if (!expectations.some((e) => matches(f, e))) unexpected += 1;
  }

  const isGrounded = (f: Finding): boolean => {
    const list = ranges.get(normalizePath(f.file)) ?? [];
    return list.some(([s, e]) => f.start_line >= s && f.start_line <= e);
  };
  const keptSet = new Set<Finding>(kept);
  const findings: EvalResultFinding[] = returned.map((f) => ({
    file: f.file,
    start_line: f.start_line,
    end_line: Math.max(f.end_line, f.start_line),
    severity: f.severity,
    category: f.category,
    title: f.title,
    kept: keptSet.has(f),
    grounded: isGrounded(f),
  }));
  const grounded = findings.filter((f) => f.grounded).length;

  const pass =
    expectations.length === 0 ? kept.length === 0 : mustFindMatched === mustFind.length && hits === 0;

  return {
    status: pass ? 'pass' : 'fail',
    expected_count: mustFind.length,
    got_count: kept.length,
    counts: {
      must_find_total: mustFind.length,
      must_find_matched: mustFindMatched,
      true_positives: tp,
      must_not_flag_hits: hits,
      unexpected_findings: unexpected,
      findings_returned: returned.length,
      findings_grounded: grounded,
      invalid_citations: returned.length - grounded,
    },
    findings,
  };
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

export function aggregateRun(
  cases: Array<{ status: string; counts: EvalCaseCounts | null }>,
): EvalMetrics {
  let found = 0;
  let total = 0;
  let tp = 0;
  let hits = 0;
  let grounded = 0;
  let returned = 0;
  let invalid = 0;
  let unexpected = 0;
  for (const c of cases) {
    if (c.status === 'error' || !c.counts) continue;
    found += c.counts.must_find_matched;
    total += c.counts.must_find_total;
    tp += c.counts.true_positives;
    hits += c.counts.must_not_flag_hits;
    grounded += c.counts.findings_grounded;
    returned += c.counts.findings_returned;
    invalid += c.counts.invalid_citations;
    unexpected += c.counts.unexpected_findings;
  }
  return {
    recall: ratio(found, total),
    precision: ratio(tp, tp + hits),
    citation_accuracy: ratio(grounded, returned),
    invalid_citations: invalid,
    unexpected_findings: unexpected,
  };
}

export function aggregateCost(costs: Array<number | null>): { usd: number | null; partial: boolean } {
  const known = costs.filter((c): c is number => c !== null);
  if (known.length === 0) return { usd: null, partial: false };
  const sum = known.reduce((a, b) => a + b, 0);
  return { usd: sum, partial: known.length < costs.length };
}

const METRIC_KEYS: EvalMetricKey[] = ['recall', 'precision', 'citation_accuracy'];

export function metricDeltas(latest: EvalMetrics, previous: EvalMetrics): EvalMetricDeltas {
  const d = (k: EvalMetricKey): number | null =>
    latest[k] === null || previous[k] === null ? null : (latest[k] as number) - (previous[k] as number);
  return { recall: d('recall'), precision: d('precision'), citation_accuracy: d('citation_accuracy') };
}

export function regressions(
  latest: { metrics: EvalMetrics; dataset_version: number } | null | undefined,
  previous: { metrics: EvalMetrics; dataset_version: number } | null | undefined,
): EvalRegression[] {
  if (!latest || !previous || latest.dataset_version !== previous.dataset_version) return [];
  const out: EvalRegression[] = [];
  for (const metric of METRIC_KEYS) {
    const l = latest.metrics[metric];
    const p = previous.metrics[metric];
    if (l === null || p === null) continue;
    const dropPp = Math.round((p - l) * 100 * 1e6) / 1e6;
    if (dropPp >= EVAL_REGRESSION_PP) out.push({ metric, drop_pp: dropPp });
  }
  return out;
}

export function compareSkills(
  oldSkills: EvalSkillRef[] | null,
  newSkills: EvalSkillRef[] | null,
): EvalSkillChange[] | null {
  if (oldSkills === null || newSkills === null) return null;
  const oldById = new Map(oldSkills.map((s) => [s.id, s]));
  const newById = new Map(newSkills.map((s) => [s.id, s]));
  const out: EvalSkillChange[] = [];
  for (const s of newSkills) {
    const o = oldById.get(s.id);
    if (!o) out.push({ id: s.id, name: s.name, change: 'added', old_version: null, new_version: s.version });
    else if (o.version !== s.version)
      out.push({ id: s.id, name: s.name, change: 'version_changed', old_version: o.version, new_version: s.version });
  }
  for (const s of oldSkills) {
    if (!newById.has(s.id))
      out.push({ id: s.id, name: s.name, change: 'removed', old_version: s.version, new_version: null });
  }
  return out;
}

export function isSameConfig(
  snapshot: Pick<EvalConfigSnapshot, 'provider' | 'model' | 'system_prompt' | 'skills'>,
  current: Pick<EvalConfigSnapshot, 'provider' | 'model' | 'system_prompt'> & {
    skills: Array<{ id: string }>;
  },
): boolean {
  if (
    snapshot.provider !== current.provider ||
    snapshot.model !== current.model ||
    snapshot.system_prompt !== current.system_prompt
  )
    return false;
  if (snapshot.skills === null) return true;
  if (snapshot.skills.length !== current.skills.length) return false;
  return snapshot.skills.every((s, i) => s.id === current.skills[i]?.id);
}

/** D15: snapshot skills whose current version differs from the run's or that no longer exist. */
export function skillDrift(
  snapshotSkills: EvalSkillRef[] | null,
  current: Array<{ id: string; name: string; version: number }>,
): EvalSkillDrift[] {
  if (snapshotSkills === null) return [];
  const byId = new Map(current.map((s) => [s.id, s]));
  const out: EvalSkillDrift[] = [];
  for (const s of snapshotSkills) {
    const c = byId.get(s.id);
    if (!c) out.push({ id: s.id, name: s.name, run_version: s.version, current_version: null });
    else if (c.version !== s.version)
      out.push({ id: s.id, name: s.name, run_version: s.version, current_version: c.version });
  }
  return out;
}
