import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendRow, buildRow, sweep, COLUMNS } from './ledger.mjs';
import { resolveSession, scanFile } from './analyze.mjs';

const at = (min) => new Date(Date.UTC(2026, 11, 6, 10, min)).toISOString();
const msg = (id, min, model = 'claude-sonnet-5-5') => ({ type: 'assistant', timestamp: at(min), message: { id, model, content: [], usage: { input_tokens: 1000, output_tokens: 1000, cache_read_input_tokens: 9000 } } });
const write = (file, rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n')); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'retro-ledger-'));
const EACH = (1000 * 2 + 1000 * 10 + 9000 * 0.1) / 1e6; // sonnet price of one msg()
const row = (projectDir, sessions, o = {}) => buildRow({ projectDir, sessions, label: 'demo', recommendation: 'Pin sonnet', ...o });
const cells = (r) => Object.fromEntries(r.split(/(?<!\\)\|/).slice(1, -1).map((c, i) => [COLUMNS[i], c.trim()]));

// Two worktrees (project dirs): s1 works 10:00-10:09 with two overlapping agents, s2 works 10:05-10:14.
function fixture() {
  const root = tmp();
  const a = path.join(root, 'wt-a'), b = path.join(root, 'wt-b');
  write(path.join(a, 's1.jsonl'), [msg('m1', 0), msg('m2', 9)]);
  write(path.join(a, 's1/subagents/agent-x.jsonl'), [msg('x1', 1), msg('x2', 5)]);
  write(path.join(a, 's1/subagents/agent-y.jsonl'), [msg('y1', 3), msg('y2', 7)]);
  write(path.join(b, 's2.jsonl'), [msg('n1', 5), msg('n2', 14)]);
  return { a, b };
}

test('sweep: overlap counts only time with two different units active', () => {
  assert.deepEqual(sweep([[[0, 10], [2, 8]], [[6, 20]]]), { sumMs: 24, busyMs: 20, overlapMs: 4, from: 6, to: 10 });
  assert.equal(sweep([[[0, 5]], [[5, 9]]]).overlapMs, 0);
});

test('one session: agents are the parallel units, unknown human facts stay n/a', () => {
  const c = cells(row(fixture().a, ['s1']));
  assert.equal(c.date, '2026-12-06');
  assert.equal(c.label, 'demo [s1]');
  assert.equal(c.agents, '2');
  assert.equal(c['in→out tok'], '6k→6k (54k cache-read, 0 cache-write)');
  assert.equal(c['cache hit'], '90%');
  assert.equal(c.wall, '9m');
  assert.equal(c.parallelism, '1.33×'); // (4m + 4m) / 6m busy
  assert.equal(c.overlap, '2m (12-06 10:03 – 12-06 10:05)');
  assert.equal(c.cost, `$${(6 * EACH).toFixed(2)}`);
  assert.deepEqual([c.conflicts, c['human review'], c.reruns], ['n/a', 'n/a', 'n/a']);
});

test('two worktrees: sums cost, sessions are the parallel units, --end sets the wall clock', () => {
  const c = cells(row(fixture().a, ['s1', 's2'], { end: at(30), conflicts: '0', review: '1h20m', reruns: '2' }));
  assert.equal(c.agents, '2 in 2 sessions');
  assert.equal(c.cost, `$${(8 * EACH).toFixed(2)}`);
  assert.equal(c.wall, '30m');
  assert.equal(c.overlap, '4m (12-06 10:05 – 12-06 10:09)');
  assert.deepEqual([c.conflicts, c['human review'], c.reruns], ['0', '1h20m', '2']);
});

test('cost takes the larger lower bound and marks unpriced models', () => {
  const root = tmp();
  write(path.join(root, 'big.jsonl'), [msg('a', 0), { type: 'cost-state', totalCostUSD: 5, modelUsage: {} }]);
  write(path.join(root, 'big/subagents/agent-1.jsonl'), [msg('b', 1)]);
  assert.equal(cells(row(root, ['big'])).cost, '$5.00');
  // cost-state restarted after a resume: the transcripts know more.
  write(path.join(root, 'resumed.jsonl'), [msg('c', 0), { type: 'cost-state', totalCostUSD: 0.001, modelUsage: {} }]);
  write(path.join(root, 'resumed/subagents/agent-2.jsonl'), [msg('d', 1)]);
  assert.equal(cells(row(root, ['resumed'])).cost, `$${(2 * EACH).toFixed(2)}`);
  write(path.join(root, 'hk.jsonl'), [msg('e', 0)]);
  write(path.join(root, 'hk/subagents/agent-3.jsonl'), [msg('f', 1, 'claude-haiku-5-5')]);
  assert.equal(cells(row(root, ['hk'])).cost, `≥ $${EACH.toFixed(2)}`);
});

test('refuses forks, agentless sessions and values that are not facts', () => {
  const { a } = fixture();
  write(path.join(a, 'fork.jsonl'), [msg('m1', 0), msg('m9', 20)]);
  write(path.join(a, 'solo.jsonl'), [msg('z', 0)]);
  assert.throws(() => row(a, ['s1', 'fork']), /share messages/);
  assert.throws(() => row(a, ['solo']), /no subagents/);
  assert.throws(() => row(a, ['s1'], { conflicts: 'a few' }), /--conflicts/);
  assert.throws(() => row(a, ['s1'], { review: 'long' }), /--review/);
  assert.throws(() => row(a, ['s1'], { review: '' }), /--review/);
  assert.throws(() => row(a, ['s1'], { end: 'yesterday' }), /--end/);
  assert.throws(() => row(a, ['s1', 's2'], { end: at(4) }), /--end/); // before s2 started
});

test('appendRow creates the file, keeps earlier rows, escapes cells and refuses a repeat', () => {
  const { a } = fixture();
  const file = path.join(tmp(), 'docs/retros/ledger.md');
  const r1 = row(a, ['s1'], { recommendation: 'a | b\nc' });
  appendRow(file, r1);
  const before = fs.readFileSync(file, 'utf8');
  assert.ok(r1.includes('a \\| b c'));
  assert.throws(() => appendRow(file, r1), /already in the ledger/);
  appendRow(file, row(a, ['s1', 's2']));
  assert.ok(fs.readFileSync(file, 'utf8').startsWith(before));
  appendRow(file, r1, { force: true });
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('demo [')).length, 3);
});

test('analyze: active time ignores row order, sessions resolve across worktrees', () => {
  const { a, b } = fixture();
  const f = path.join(a, 'shuffled.jsonl');
  write(f, [msg('1', 0), msg('2', 8), msg('3', 2), msg('4', 9)]);
  assert.equal(scanFile(f).activeMs, 9 * 60_000);
  assert.equal(resolveSession('s2', a).file, path.join(b, 's2.jsonl'));
});
