#!/usr/bin/env node
// Appends one row per retro to docs/retros/ledger.md. Plain Node >= 22, no dependencies. Run from the repo root:
//   node .claude/skills/agents-retro/scripts/ledger.mjs <sessionId|path>... --label <slug> --recommendation <text>
//     [--conflicts <n>] [--review <1h20m>] [--reruns <n>] [--end <ISO>] [--file <path>] [--force] [--dry-run]
// Tokens, cost and times come from the transcripts; conflicts, review and reruns are only what the user stated.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { analyze, fmtTok, projectDirFor, resolveSession, scanFile } from './analyze.mjs';

export const COLUMNS = ['date', 'label', 'agents', 'in→out tok', 'cache hit', 'wall', 'parallelism', 'overlap', 'cost', 'conflicts', 'human review', 'reruns', 'top recommendation'];
const line = (cells) => `| ${cells.join(' | ')} |`;
export const TEMPLATE = `# Agents Retro Ledger

One row per \`/agents-retro\` run, so multi-agent runs can be compared over time. The skill appends rows; do not rewrite old ones.

- **date**: the day the run ended. All times are UTC. **label**: run name and the ids of its sessions.
- **wall**: first event to the green merge, or to the last event if no merge time was given. Includes idle time.
- **overlap**: time when two or more units were active, with its first and last moment. **parallelism**: summed active time ÷ time when at least one was active. Units are the subagents of a single session, or whole sessions when the row covers several (one per worktree).
- **cost**: main thread plus subagents; per session the larger of \`cost-state\` and the total computed from transcripts, as both can miss calls. \`≥\` means a model without a verified price is left out.
- **conflicts** (merge), **human review**, **reruns**: stated by a person. \`n/a\` means not known, never zero.

${line(COLUMNS)}
${line(COLUMNS.map(() => '---'))}
`;

const fmtMin = (ms) => { const m = Math.round(ms / 60_000); return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
const fmtAt = (ms) => new Date(ms).toISOString().slice(5, 16).replace('T', ' ');
const cell = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');

function union(intervals) {
  const out = [];
  for (const [a, b] of [...intervals].sort((x, y) => x[0] - y[0])) {
    const cur = out.at(-1);
    if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b); else out.push([a, b]);
  }
  return out;
}

// units: one list of [start, end] intervals per agent or session.
export function sweep(units) {
  const merged = units.flatMap(union);
  const points = merged.flatMap(([a, b]) => [[a, 1], [b, -1]]).sort((x, y) => x[0] - y[0]);
  const r = { sumMs: merged.reduce((s, [a, b]) => s + b - a, 0), busyMs: 0, overlapMs: 0, from: null, to: null };
  let active = 0, prev = 0;
  for (const [t, d] of points) {
    if (active >= 1) r.busyMs += t - prev;
    if (active >= 2 && t > prev) { r.overlapMs += t - prev; r.from ??= prev; r.to = t; }
    active += d;
    prev = t;
  }
  return r;
}

function load(arg, projectDir) {
  const sess = resolveSession(arg, projectDir);
  const { totals, byModel, agents } = analyze({ projectDir, sessionArg: arg });
  const main = scanFile(sess.file);
  const subs = agents.map((a) => scanFile(path.join(sess.dir, 'subagents', `agent-${a.id}.jsonl`)));
  // Both figures are lower bounds: transcripts miss side queries, cost-state restarts when a session is resumed.
  const computed = totals.mainCostUSD + totals.subagentsCostUSD;
  const useState = (totals.costStateUSD ?? 0) >= computed && totals.costStateUSD !== null;
  const unpriced = Object.values(byModel).some((m) => m.tokens > 0 && m.computedUSD === null);
  return { id: sess.id, main, subs, scans: [main, ...subs], agents, cost: useState ? totals.costStateUSD : computed, partial: unpriced && !useState };
}

export function buildRow({ projectDir, sessions, label, recommendation, conflicts, review, reruns, end }) {
  if (!sessions?.length || !label || !recommendation) throw new Error('need at least one session id, --label and --recommendation');
  for (const [flag, v] of [['--conflicts', conflicts], ['--reruns', reruns]]) if (v !== undefined && !/^\d+$/.test(v)) throw new Error(`${flag} must be a whole number; leave it out if it is not known`);
  if (review !== undefined && !/^(\d+h\d+m|\d+h|\d+m)$/.test(review)) throw new Error('--review must look like 35m or 1h20m; leave it out if it is not known');

  const runs = sessions.map((s) => load(s, projectDir));
  const owner = new Map();
  for (const r of runs) for (const id of r.main.messageIds) {
    if (owner.has(id)) throw new Error(`${owner.get(id)} and ${r.id} share messages (a fork, or the same session twice); keep only the later one, or its cost is counted twice`);
    owner.set(id, r.id);
  }
  const agents = runs.flatMap((r) => r.agents);
  if (runs.length === 1 && !agents.length) throw new Error(`session ${runs[0].id} launched no subagents, nothing to record`);

  const scans = runs.flatMap((r) => r.scans);
  const first = Math.min(...scans.map((s) => s.first ?? Infinity));
  const last = end === undefined ? Math.max(...scans.map((s) => s.last ?? -Infinity)) : Date.parse(end);
  if (end !== undefined && !(last > Math.max(...runs.map((r) => r.main.first)))) throw new Error('--end must be an ISO time after every session started');
  const p = sweep(runs.length > 1 ? runs.map((r) => r.scans.flatMap((s) => s.intervals)) : runs[0].subs.map((s) => s.intervals));

  const usages = scans.flatMap((s) => Object.values(s.byModel));
  const sum = (key) => usages.reduce((s, u) => s + u[key], 0);
  const input = sum('input'), read = sum('cacheRead'), write = sum('cacheWrite5m') + sum('cacheWrite1h');
  const nested = agents.filter((a) => a.depth > 1).length;
  return line([
    new Date(last).toISOString().slice(0, 10),
    `${cell(label)} [${runs.map((r) => r.id.slice(0, 8)).sort().join(', ')}]`,
    `${agents.length}${nested ? ` (${agents.length - nested}+${nested} nested)` : ''}${runs.length > 1 ? ` in ${runs.length} sessions` : ''}`,
    `${fmtTok(input)}→${fmtTok(sum('output'))} (${fmtTok(read)} cache-read, ${fmtTok(write)} cache-write)`,
    `${Math.round((read / (input + read + write || 1)) * 100)}%`,
    fmtMin(last - first),
    p.busyMs ? `${(p.sumMs / p.busyMs).toFixed(2)}×` : 'n/a',
    p.overlapMs ? `${fmtMin(p.overlapMs)} (${fmtAt(p.from)} – ${fmtAt(p.to)})` : '0m',
    `${runs.some((r) => r.partial) ? '≥ ' : ''}$${runs.reduce((s, r) => s + r.cost, 0).toFixed(2)}`,
    conflicts ?? 'n/a', review ?? 'n/a', reruns ?? 'n/a',
    cell(recommendation),
  ]);
}

export function appendRow(file, row, { force = false } = {}) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : TEMPLATE;
  const ids = row.match(/ (\[[^\]|]+\]) \|/)[1];
  if (!force && text.includes(`${ids} |`)) throw new Error(`${ids} is already in the ledger; --force adds another row`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${text.trimEnd()}\n${row}\n`);
}

function main() {
  try {
    const str = { type: 'string' }, bool = { type: 'boolean' };
    const { values: v, positionals } = parseArgs({ allowPositionals: true, options: { label: str, recommendation: str, conflicts: str, review: str, reruns: str, end: str, file: str, force: bool, 'dry-run': bool } });
    const row = buildRow({ ...v, projectDir: projectDirFor(process.cwd()), sessions: positionals });
    const file = v.file ?? path.join('docs', 'retros', 'ledger.md');
    if (!v['dry-run']) appendRow(file, row, { force: v.force });
    process.stdout.write(`${v['dry-run'] ? 'dry run, nothing written' : `appended to ${file}`}\n${row}\n`);
  } catch (e) {
    process.stderr.write(`agents-retro ledger: ${e.message}\n`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
