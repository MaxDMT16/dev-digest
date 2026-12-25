/**
 * Location grouping of findings across the agents of one multi-run. Pure: no I/O,
 * no model. Finding text is only tokenized, never interpreted.
 */
import type { AgentRunStatus, GroupCellState, LocationGroup, LocationGroupCell } from '@devdigest/shared';
import {
  GROUP_CATEGORY_WEIGHT,
  GROUP_SIMILARITY_THRESHOLD,
  GROUP_STOP_WORDS,
  GROUP_TITLE_WEIGHT,
} from './constants.js';

export interface GroupAgent {
  runId: string;
  agentId: string | null;
  status: AgentRunStatus;
}

export interface GroupFinding {
  id: string;
  runId: string;
  file: string;
  start_line: number;
  end_line: number;
  title: string;
  category: string;
  severity: string;
}

const STOP_WORDS = new Set(GROUP_STOP_WORDS);
const SEVERITY_RANK: Record<string, number> = { CRITICAL: 3, WARNING: 2, SUGGESTION: 1 };

/** Trim, then strip leading `./` repeatedly. Case-sensitive. */
export function normalizePath(file: string): string {
  let p = file.trim();
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

export function titleTokens(title: string): Set<string> {
  const out = new Set<string>();
  for (const tok of title.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (tok !== '' && !STOP_WORDS.has(tok)) out.add(tok);
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function similarity(
  a: { tokens: Set<string>; category: string },
  b: { tokens: Set<string>; category: string },
): number {
  return (
    GROUP_TITLE_WEIGHT * jaccard(a.tokens, b.tokens) + (a.category === b.category ? GROUP_CATEGORY_WEIGHT : 0)
  );
}

interface Prepared {
  f: GroupFinding;
  file: string;
  start: number;
  end: number;
  tokens: Set<string>;
}

function cmp<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cellStateForStatus(status: AgentRunStatus): GroupCellState {
  switch (status) {
    case 'done':
      return 'did_not_flag';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'running';
  }
}

export function groupFindings(agents: GroupAgent[], findings: GroupFinding[]): LocationGroup[] {
  const items: Prepared[] = findings
    .map((f) => {
      const start = f.start_line;
      return { f, file: normalizePath(f.file), start, end: Math.max(start, f.end_line ?? start), tokens: titleTokens(f.title) };
    })
    .sort(
      (a, b) =>
        cmp(a.file, b.file) || cmp(a.start, b.start) || cmp(a.end, b.end) || cmp(a.f.runId, b.f.runId) || cmp(a.f.id, b.f.id),
    );

  // Union-find over matching pairs (different runs, same file, overlap, S >= threshold).
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const union = (i: number, j: number): void => {
    const ri = find(i);
    const rj = find(j);
    // The smaller index (earlier in sort order) stays the root.
    if (ri < rj) parent[rj] = ri;
    else if (rj < ri) parent[ri] = rj;
  };
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]!;
      if (b.file !== a.file) break; // sorted by file first
      if (b.start > a.end) break; // sorted by start within a file: nothing later can overlap `a`
      if (a.f.runId === b.f.runId) continue;
      if (similarity({ tokens: a.tokens, category: a.f.category }, { tokens: b.tokens, category: b.f.category }) >= GROUP_SIMILARITY_THRESHOLD) {
        union(i, j);
      }
    }
  }

  const members = new Map<number, Prepared[]>();
  items.forEach((it, i) => {
    const r = find(i);
    const list = members.get(r);
    if (list) list.push(it);
    else members.set(r, [it]);
  });

  const groups: LocationGroup[] = [];
  for (const list of members.values()) {
    const first = list[0]!; // list is in sort order
    const start = Math.min(...list.map((m) => m.start));
    const end = Math.max(...list.map((m) => m.end));
    let rep = first;
    for (const m of list) {
      if ((SEVERITY_RANK[m.f.severity] ?? 0) > (SEVERITY_RANK[rep.f.severity] ?? 0)) rep = m;
    }
    const cells: LocationGroupCell[] = agents.map((ag) => {
      const ids = list.filter((m) => m.f.runId === ag.runId).map((m) => m.f.id).sort(cmp);
      const state: GroupCellState = ids.length > 0 ? 'flagged' : cellStateForStatus(ag.status);
      return { run_id: ag.runId, agent_id: ag.agentId, state, finding_ids: ids };
    });
    const severities = new Set(list.map((m) => m.f.severity));
    const conflict = cells.some((c) => c.state === 'did_not_flag') || severities.size > 1;
    groups.push({
      key: `${first.file}:${first.start}:${first.f.id}`,
      file: first.file,
      start_line: start,
      end_line: end,
      title: rep.f.title,
      conflict,
      cells,
    });
  }

  return groups.sort(
    (a, b) => cmp(a.file, b.file) || cmp(a.start_line, b.start_line) || cmp(a.end_line, b.end_line) || cmp(a.key, b.key),
  );
}
