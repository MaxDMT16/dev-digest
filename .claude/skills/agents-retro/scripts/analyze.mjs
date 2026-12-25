#!/usr/bin/env node
// Session agents retro: reads Claude Code transcripts and prints JSON (agent tree, tokens, cost, signals).
// Plain Node >= 22, no dependencies. Run from the repo root:
//   node .claude/skills/agents-retro/scripts/analyze.mjs [sessionId|path/to/session.jsonl] [--project <dir>] [--mermaid]
// Privacy: reads only structural keys (ids, usage, model, timestamps, tool names, meta). Never prints message bodies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PRICING = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'pricing.json'), 'utf8'));

// Thresholds for signals. Tuned by hand; change here, not in the output.
export const T = {
  lowCache: 0.5, // cacheRead / (input + cacheRead + cacheWrite) below this on a long agent
  lowCacheMinTokens: 50_000,
  heavyShare: 0.25, // agent share of subagent cost
  heavyMaxTools: 3,
  reconcileWarnPct: 5,
  idleGapMs: 10 * 60 * 1000, // gaps longer than this are idle (agent resumed later), not work
  mechanicalOnOpus: ['Explore', 'researcher', 'plan-verifier', 'architecture-reviewer', 'doc-writer'],
};

const family = (m) => (/opus/i.test(m || '') ? 'opus' : /sonnet/i.test(m || '') ? 'sonnet' : /haiku/i.test(m || '') ? 'haiku' : null);
const priceFor = (model) => PRICING.perMTok[String(model || '').replace(/-\d{8}$/, '')] ?? null;

export function costOf(usage, model) {
  const p = priceFor(model);
  if (!p) return null;
  const w5 = usage.cacheWrite5m, w1 = usage.cacheWrite1h;
  return (usage.input * p.input + usage.output * p.output + usage.cacheRead * p.cacheRead + w5 * p.cacheWrite5m + w1 * p.cacheWrite1h) / 1e6;
}

const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });

function* jsonlRows(file) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { yield JSON.parse(line); } catch { /* skip torn line */ }
  }
}

// One pass over a transcript file: deduped usage per model, Agent spawns, tool counts, time window.
export function scanFile(file) {
  const seen = new Set();
  const byModel = {};
  const spawns = []; // {toolUseId, subagentType, description, model}
  const resultByToolUse = {}; // toolUseId -> {agentId, totalTokens, totalDurationMs, totalToolUseCount, status}
  const times = [];
  let tools = 0, costState = null;
  for (const o of jsonlRows(file)) {
    if (o.type === 'cost-state') costState = o;
    if (o.timestamp) {
      const t = Date.parse(o.timestamp);
      if (!Number.isNaN(t)) times.push(t);
    }
    if (o.type === 'assistant' && o.message) {
      const m = o.message;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b.type !== 'tool_use') continue;
        if (b.name === 'Agent' || b.name === 'Task') {
          spawns.push({ toolUseId: b.id, subagentType: b.input?.subagent_type ?? null, description: b.input?.description ?? null, model: b.input?.model ?? null });
        } else tools++;
      }
      const key = m.id ?? o.requestId ?? o.uuid;
      if (m.usage && !seen.has(key)) {
        seen.add(key);
        const u = m.usage;
        const acc = (byModel[m.model ?? 'unknown'] ??= emptyUsage());
        acc.input += u.input_tokens ?? 0;
        acc.output += u.output_tokens ?? 0;
        acc.cacheRead += u.cache_read_input_tokens ?? 0;
        const cc = u.cache_creation;
        if (cc && (cc.ephemeral_5m_input_tokens != null || cc.ephemeral_1h_input_tokens != null)) {
          acc.cacheWrite5m += cc.ephemeral_5m_input_tokens ?? 0;
          acc.cacheWrite1h += cc.ephemeral_1h_input_tokens ?? 0;
        } else acc.cacheWrite5m += u.cache_creation_input_tokens ?? 0;
      }
    }
    if (o.type === 'user' && o.toolUseResult && typeof o.toolUseResult === 'object') {
      const r = o.toolUseResult;
      const blocks = Array.isArray(o.message?.content) ? o.message.content : [];
      const tuid = blocks.find((b) => b.type === 'tool_result')?.tool_use_id;
      if (tuid && r.agentId) {
        resultByToolUse[tuid] = { agentId: r.agentId, totalTokens: r.totalTokens ?? null, totalDurationMs: r.totalDurationMs ?? null, totalToolUseCount: r.totalToolUseCount ?? null, status: r.status ?? null };
      }
    }
  }
  // Rows are not always in time order: sort first, then split into active intervals at idle gaps.
  times.sort((a, b) => a - b);
  const intervals = [];
  for (const t of times) {
    const cur = intervals.at(-1);
    if (cur && t - cur[1] <= T.idleGapMs) cur[1] = t; else intervals.push([t, t]);
  }
  const activeMs = intervals.reduce((sum, [a, b]) => sum + b - a, 0);
  return { byModel, spawns, resultByToolUse, tools, first: times[0] ?? null, last: times.at(-1) ?? null, activeMs, intervals, messageIds: seen, costState };
}

function sumUsage(byModel) {
  const t = emptyUsage();
  for (const u of Object.values(byModel)) for (const k of Object.keys(t)) t[k] += u[k];
  return t;
}
const totalTok = (u) => u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;

function costByModel(byModel) {
  let cost = 0;
  const unknown = [];
  for (const [m, u] of Object.entries(byModel)) {
    const c = costOf(u, m);
    if (c === null) unknown.push(m); else cost += c;
  }
  return { cost, unknown };
}

export function projectDirFor(cwd, home = os.homedir()) {
  return path.join(home, '.claude', 'projects', cwd.replace(/[/.]/g, '-'));
}

export function resolveSession(arg, projectDir) {
  if (arg && arg.endsWith('.jsonl') && fs.existsSync(arg)) {
    const abs = path.resolve(arg);
    return { id: path.basename(abs, '.jsonl'), file: abs, dir: path.join(path.dirname(abs), path.basename(abs, '.jsonl')), fallback: false };
  }
  if (arg) {
    // Every worktree has its own project dir, so look in the siblings too.
    const root = path.dirname(projectDir);
    const dir = [projectDir, ...fs.readdirSync(root).map((d) => path.join(root, d))].find((d) => fs.existsSync(path.join(d, `${arg}.jsonl`)));
    if (!dir) throw new Error(`session not found: ${arg} (looked in ${root}/*)`);
    return { id: arg, file: path.join(dir, `${arg}.jsonl`), dir: path.join(dir, arg), fallback: false };
  }
  const files = fs.readdirSync(projectDir).filter((f) => f.endsWith('.jsonl')).map((f) => ({ f, t: fs.statSync(path.join(projectDir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  if (!files.length) throw new Error(`no sessions in ${projectDir}`);
  const id = files[0].f.replace(/\.jsonl$/, '');
  return { id, file: path.join(projectDir, files[0].f), dir: path.join(projectDir, id), fallback: true };
}

function expectedModelFor(type, agentsDir) {
  if (!type) return null;
  try {
    const txt = fs.readFileSync(path.join(agentsDir, `${type}.md`), 'utf8');
    const fm = txt.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
    return fm.match(/^model:\s*(\S+)/m)?.[1] ?? null;
  } catch { return null; }
}

export function analyze({ projectDir, sessionArg, agentsDir = path.join(process.cwd(), '.claude', 'agents') }) {
  const sess = resolveSession(sessionArg, projectDir);
  const main = scanFile(sess.file);
  const subDir = path.join(sess.dir, 'subagents');
  const files = fs.existsSync(subDir) ? fs.readdirSync(subDir).filter((f) => /^agent-.+\.jsonl$/.test(f)) : [];

  const scans = {}; // agentId -> scan
  const metas = {};
  for (const f of files) {
    const id = f.replace(/^agent-/, '').replace(/\.jsonl$/, '');
    scans[id] = scanFile(path.join(subDir, f));
    try { metas[id] = JSON.parse(fs.readFileSync(path.join(subDir, `agent-${id}.meta.json`), 'utf8')); } catch { metas[id] = null; }
  }

  // Spawn index: toolUseId -> {parent, spawn}; used for type/description and as parent fallback when meta is missing.
  const spawnIndex = {};
  const resultIndex = { ...main.resultByToolUse };
  for (const s of main.spawns) spawnIndex[s.toolUseId] = { parent: 'main', ...s };
  for (const [id, sc] of Object.entries(scans)) {
    for (const s of sc.spawns) spawnIndex[s.toolUseId] = { parent: id, ...s };
    Object.assign(resultIndex, sc.resultByToolUse);
  }
  const agentToToolUse = {};
  for (const [tuid, r] of Object.entries(resultIndex)) agentToToolUse[r.agentId] = tuid;

  const flags = [];
  const agents = Object.entries(scans).map(([id, sc]) => {
    const meta = metas[id];
    const tuid = meta?.toolUseId ?? agentToToolUse[id] ?? null;
    const sp = tuid ? spawnIndex[tuid] : null;
    if (!meta) flags.push(`agent ${id}: meta.json missing, parent/type inferred from spawn records`);
    const parent = meta ? (meta.parentAgentId ?? 'main') : (sp?.parent ?? 'main');
    const type = meta?.agentType ?? sp?.subagentType ?? 'unknown';
    const usage = sumUsage(sc.byModel);
    const models = Object.keys(sc.byModel);
    const { cost, unknown } = costByModel(sc.byModel);
    for (const m of unknown) flags.push(`agent ${id}: no verified price for ${m}, cost excluded`);
    const res = tuid ? resultIndex[tuid] : null;
    const input = usage.input + usage.cacheRead + usage.cacheWrite5m + usage.cacheWrite1h;
    return {
      id, type, parent, depth: meta?.spawnDepth ?? null,
      description: meta?.description ?? sp?.description ?? null,
      model: models[0] ?? meta?.pickedEffortModel ?? meta?.model ?? null, models,
      mode: meta?.requestShape ?? null,
      usage, tokens: totalTok(usage),
      cacheHit: input ? usage.cacheRead / input : null,
      costUSD: unknown.length ? null : cost,
      costKnown: unknown.length === 0,
      durationMs: res?.totalDurationMs ?? (sc.first !== null ? sc.activeMs : null),
      startMs: sc.first, endMs: sc.last,
      tools: sc.tools, reportedTools: res?.totalToolUseCount ?? null,
      status: res?.status ?? (meta?.finished === true ? 'finished' : meta?.finished === false ? 'unfinished' : null),
      expectedModel: expectedModelFor(type, agentsDir),
    };
  });

  const byId = Object.fromEntries(agents.map((a) => [a.id, a]));
  const depthOf = (a, guard = 0) => {
    if (a.depth != null) return a.depth;
    if (a.parent === 'main' || guard > 20) return 1;
    return (byId[a.parent] ? depthOf(byId[a.parent], guard + 1) : 0) + 1;
  };
  for (const a of agents) a.depth = depthOf(a);
  agents.sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));

  // Main thread and totals.
  const mainUsage = sumUsage(main.byModel);
  const mainCost = costByModel(main.byModel);
  const subCostKnown = agents.reduce((s, a) => s + (a.costUSD ?? 0), 0);
  const computed = subCostKnown + (mainCost.cost ?? 0);
  const allKnown = agents.every((a) => a.costKnown) && mainCost.unknown.length === 0;
  const reported = main.costState?.totalCostUSD ?? null;
  const diffPct = reported && allKnown ? ((computed - reported) / reported) * 100 : null;
  if (diffPct !== null && Math.abs(diffPct) > T.reconcileWarnPct) flags.push(`computed cost differs from cost-state by ${diffPct.toFixed(1)}%`);
  if (!allKnown) flags.push('computed total is partial: some models have no verified price, see byModel (cost-state)');

  // Per-model view: our deduped tokens vs cost-state, which also validates the dedupe.
  const mergedByModel = {};
  for (const bm of [main.byModel, ...Object.values(scans).map((s) => s.byModel)]) {
    for (const [m, u] of Object.entries(bm)) { const acc = (mergedByModel[m] ??= emptyUsage()); for (const k of Object.keys(acc)) acc[k] += u[k]; }
  }
  const csu = main.costState?.modelUsage ?? {};
  const byModel = Object.fromEntries(Object.entries({ ...mergedByModel, ...Object.fromEntries(Object.keys(csu).map((m) => [m, mergedByModel[m] ?? emptyUsage()])) }).map(([m, u]) => [m, {
    tokens: totalTok(u), computedUSD: costOf(u, m), costStateUSD: csu[m]?.costUSD ?? null,
    costStateTokens: csu[m] ? csu[m].inputTokens + csu[m].outputTokens + csu[m].cacheReadInputTokens + csu[m].cacheCreationInputTokens : null,
  }]));

  for (const [m, v] of Object.entries(byModel)) {
    if (v.costStateTokens && Math.abs(v.tokens - v.costStateTokens) / v.costStateTokens > 0.05) flags.push(`${m}: transcripts hold ${v.tokens} tokens, cost-state ${v.costStateTokens}; the gap is calls with no transcript (side queries, compaction) so computed $ is a lower bound`);
  }
  const subTotal = agents.reduce((s, a) => s + (a.costUSD ?? 0), 0);
  const signals = buildSignals(agents, subTotal);

  const totals = {
    sessionDurationMs: main.first !== null ? main.activeMs : null, sessionSpanMs: main.first !== null ? main.last - main.first : null,
    agentCount: agents.length, maxDepth: agents.reduce((m, a) => Math.max(m, a.depth), 0),
    mainCostUSD: mainCost.cost, subagentsCostUSD: subCostKnown, computedUSD: allKnown ? computed : null, costStateUSD: reported,
    diffPct, mainTokens: totalTok(mainUsage), subagentTokens: agents.reduce((s, a) => s + a.tokens, 0),
  };
  const out = { session: { id: sess.id, fallbackToLatest: sess.fallback }, totals, byModel, agents: agents.map(slim), signals, flags: [...new Set(flags)], pricingAsOf: PRICING.asOf };
  out.tree = renderTree(agents, totals);
  return out;
}

const slim = (a) => ({ id: a.id, type: a.type, parent: a.parent, depth: a.depth, description: a.description, model: a.model, mode: a.mode, tokens: a.tokens, cacheHit: a.cacheHit, costUSD: a.costUSD, durationMs: a.durationMs, tools: a.tools, status: a.status, expectedModel: a.expectedModel });

export function buildSignals(agents, subTotal) {
  const s = [];
  const add = (kind, positive, agent, evidence) => s.push({ kind, positive, agent: agent?.id ?? null, type: agent?.type ?? null, evidence });
  for (const a of agents) {
    const fam = family(a.model);
    const exp = family(a.expectedModel);
    if (T.mechanicalOnOpus.includes(a.type) && fam === 'opus') add('expensive-model-on-mechanical-role', false, a, `${a.type} ran on ${a.model}`);
    else if (exp && fam && exp !== fam) add('model-differs-from-agent-definition', false, a, `definition says ${a.expectedModel}, ran on ${a.model}`);
    else if (exp && fam === exp) add('model-matches-definition', true, a, `${a.type} on ${a.model}`);
    if (a.cacheHit !== null && a.tokens >= T.lowCacheMinTokens) {
      if (a.cacheHit < T.lowCache) add('low-cache-hit', false, a, `cache read ${(a.cacheHit * 100).toFixed(0)}% of input over ${a.tokens} tokens`);
      else if (a.cacheHit >= 0.8) add('high-cache-hit', true, a, `cache read ${(a.cacheHit * 100).toFixed(0)}%`);
    }
    if (a.depth >= 2) add('deep-nesting', false, a, `depth ${a.depth}, parent ${a.parent}`);
    if (subTotal > 0 && a.costUSD !== null && a.costUSD / subTotal >= T.heavyShare && a.tools <= T.heavyMaxTools) add('heavy-for-little-work', false, a, `${((a.costUSD / subTotal) * 100).toFixed(0)}% of subagent cost with ${a.tools} tool calls`);
  }
  const seen = {};
  for (const a of agents) { const k = (a.description ?? '').trim().toLowerCase(); if (k) (seen[k] ??= []).push(a); }
  for (const [k, list] of Object.entries(seen)) if (list.length > 1) add('duplicate-description', false, list[0], `${list.length} agents share the description "${k}": ${list.map((x) => x.id).join(', ')}`);
  // Parallelism among direct siblings with the same parent.
  const groups = {};
  for (const a of agents) (groups[a.parent] ??= []).push(a);
  for (const [parent, list] of Object.entries(groups)) {
    if (list.length < 2) continue;
    const sorted = [...list].filter((x) => x.startMs !== null).sort((x, y) => x.startMs - y.startMs);
    let overlaps = 0, serial = 0;
    for (let i = 1; i < sorted.length; i++) (sorted[i].startMs < sorted[i - 1].endMs ? overlaps++ : serial++);
    if (overlaps) add('parallel-siblings', true, null, `${overlaps + 1} agents of ${parent} overlapped in time`);
    const fg = sorted.filter((x) => x.mode === 'foreground');
    if (fg.length >= 3 && serial >= 2) add('serial-foreground-siblings', false, null, `${fg.length} foreground agents of ${parent} ran one after another; check if they were independent`);
  }
  return s;
}

export const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const fmtDur = (ms) => { if (ms == null) return '?'; const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`; };
const fmtUSD = (c) => (c == null ? 'n/a' : `$${c.toFixed(2)}`);
const shortModel = (m) => (m ? m.replace(/^claude-/, '') : '?');

export function renderTree(agents, totals) {
  const kids = {};
  for (const a of agents) (kids[a.parent] ??= []).push(a);
  const lines = [`main · ${fmtTok(totals.mainTokens)} tok · ${fmtUSD(totals.mainCostUSD)}`];
  const walk = (parent, prefix) => {
    const list = kids[parent] ?? [];
    list.forEach((a, i) => {
      const last = i === list.length - 1;
      lines.push(`${prefix}${last ? '└─' : '├─'} ${a.type} · ${shortModel(a.model)} · ${a.mode === 'background' ? 'bg' : a.mode === 'foreground' ? 'fg' : '?'} · ${fmtTok(a.tokens)} tok · ${fmtUSD(a.costUSD)} · ${fmtDur(a.durationMs)}${a.description ? ` · ${a.description}` : ''}`);
      walk(a.id, `${prefix}${last ? '   ' : '│  '}`);
    });
  };
  walk('main', '');
  return lines;
}

export function renderMermaid(result) {
  const id = (x) => `n_${x.replace(/[^A-Za-z0-9]/g, '')}`;
  const esc = (t) => String(t).replace(/["<>]/g, '');
  const L = ['flowchart TD', `  main["main<br/>${fmtTok(result.totals.mainTokens)} tok · ${fmtUSD(result.totals.mainCostUSD)}"]`];
  for (const a of result.agents) {
    L.push(`  ${id(a.id)}["${esc(a.type)} · ${esc(shortModel(a.model))}<br/>${fmtTok(a.tokens)} tok · ${fmtUSD(a.costUSD)} · ${fmtDur(a.durationMs)}"]`);
    L.push(`  ${a.parent === 'main' ? 'main' : id(a.parent)} --> ${id(a.id)}`);
  }
  return L.join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a === '--mermaid'));
  const pi = argv.indexOf('--project');
  const projectDir = pi >= 0 ? argv[pi + 1] : projectDirFor(process.cwd());
  const positional = argv.filter((a, i) => !a.startsWith('--') && !(pi >= 0 && i === pi + 1));
  try {
    const out = analyze({ projectDir, sessionArg: positional[0] });
    if (flags.has('--mermaid')) out.mermaid = renderMermaid(out);
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`agents-retro: ${e.message}\n`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
