import { createHash } from 'node:crypto';
import YAML from 'yaml';
import {
  AgentManifest,
  CI_MAX_MEMORY_BYTES,
  CI_MAX_MEMORY_ENTRIES,
  CI_MEMORY_PATH,
  CI_RUNNER_PATH,
  CI_RUNNER_PKG_PATH,
  ciManifestPath,
  ciWorkflowPath,
  type CiFile,
  type CiMemoryEntry,
} from '@devdigest/shared';
import { slugify } from '../../platform/slug.js';
import { formatSkillBlock } from '../skills/helpers.js';
import { DEFAULT_MEMORY_CONFIDENCE, SKILLS_DIR } from './constants.js';
import type { ExportAgent, ExportSkill, InstalledConfig, MemoryRow, SluggedSkill } from './types.js';

/** Slug of a new export: `slugify(name)`, at most 63 chars (CI_SLUG_RE), fallback `agent`. */
export function agentSlugOf(name: string): string {
  return slugify(name, 'agent').slice(0, 63).replace(/-+$/g, '') || 'agent';
}

export const skillFilePath = (slug: string): string => `${SKILLS_DIR}/${slug}.md`;

/** Gives every skill a unique file slug: collisions get `-2`, `-3` (AC-12). Order is kept. */
export function assignSkillSlugs(skills: ExportSkill[]): SluggedSkill[] {
  const used = new Set<string>();
  return skills.map((s) => {
    const base = slugify(s.name, 'skill');
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    return { ...s, slug };
  });
}

export function buildManifest(agent: ExportAgent, slug: string, skills: SluggedSkill[]): { object: AgentManifest; file: CiFile } {
  // AC-13: the same schema the runner validates with. Key order below is the file order.
  const object = AgentManifest.parse({
    schema_version: 1,
    name: agent.name,
    slug,
    provider: agent.provider,
    model: agent.model,
    system_prompt: agent.systemPrompt,
    strategy: agent.strategy,
    ci_fail_on: agent.ciFailOn,
    manifest_version: agent.version,
    skills: skills.map((s) => ({ slug: s.slug, version: s.version })),
  });
  return {
    object,
    file: {
      path: ciManifestPath(slug),
      kind: 'manifest',
      contents: YAML.stringify(object),
      editable: false,
      skill_name: null,
    },
  };
}

/** Same block the studio hands the engine, so CI and studio prompts match (AC-36). */
export function buildSkillFiles(skills: SluggedSkill[]): CiFile[] {
  return skills.map((s) => ({
    path: skillFilePath(s.slug),
    kind: 'skill' as const,
    contents: `${formatSkillBlock(s)}\n`,
    editable: false,
    skill_name: s.name,
  }));
}

const MAX_CONTENT = 4000;

function clipContent(text: string): string {
  if (text.length <= MAX_CONTENT) return text;
  let cut = text.slice(0, MAX_CONTENT);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1); // no lone high surrogate
  return cut;
}

export function toMemoryEntry(row: MemoryRow): CiMemoryEntry | null {
  const content = clipContent(row.content);
  if (content.length === 0) return null;
  const c = row.confidence ?? DEFAULT_MEMORY_CONFIDENCE;
  return { kind: row.kind, content, confidence: Math.min(1, Math.max(0, c)) };
}

const line = (e: CiMemoryEntry): string =>
  JSON.stringify({ kind: e.kind, content: e.content, confidence: e.confidence });

export interface CappedMemory {
  entries: CiMemoryEntry[];
  total_count: number;
  omitted_count: number;
}

/**
 * Studio memory cap (AC-122): confidence desc, then created_at desc; at most 500 entries
 * and 256 KB of serialized lines. The lowest-ranked entries are the ones omitted.
 */
export function applyMemoryCap(rows: MemoryRow[]): CappedMemory {
  const ranked = rows
    .map((r) => ({ r, e: toMemoryEntry(r) }))
    .filter((x): x is { r: MemoryRow; e: CiMemoryEntry } => x.e !== null)
    .sort(
      (a, b) =>
        b.e.confidence - a.e.confidence || b.r.createdAt.getTime() - a.r.createdAt.getTime(),
    );
  return capInOrder(ranked.map((x) => x.e));
}

/** Count and byte cap for already-ordered entries (edited memory keeps the user's order). */
export function capInOrder(all: CiMemoryEntry[]): CappedMemory {
  const entries: CiMemoryEntry[] = [];
  let bytes = 0;
  for (const e of all) {
    const size = Buffer.byteLength(line(e), 'utf8') + 1;
    if (entries.length >= CI_MAX_MEMORY_ENTRIES || bytes + size > CI_MAX_MEMORY_BYTES) break;
    entries.push(e);
    bytes += size;
  }
  return { entries, total_count: all.length, omitted_count: all.length - entries.length };
}

/** JSONL, keys exactly `kind, content, confidence` (AC-14). */
export function buildMemoryFile(entries: CiMemoryEntry[]): CiFile {
  return {
    path: CI_MEMORY_PATH,
    kind: 'memory',
    contents: entries.map((e) => `${line(e)}\n`).join(''),
    editable: false,
    skill_name: null,
  };
}

export interface FileSetInput {
  agent: ExportAgent;
  slug: string;
  skills: SluggedSkill[];
  workflow: string;
  memory: CiMemoryEntry[];
  bundle: { indexJs: string; packageJson: string };
}

/** The full set of one install (A2): per-agent files first, then the files shared by the repo. */
export function buildFileSet(i: FileSetInput): { files: CiFile[]; manifest: AgentManifest } {
  const { object, file } = buildManifest(i.agent, i.slug, i.skills);
  const files: CiFile[] = [
    { path: ciWorkflowPath(i.slug), kind: 'workflow', contents: i.workflow, editable: true, skill_name: null },
    file,
    ...buildSkillFiles(i.skills),
    buildMemoryFile(i.memory),
    { path: CI_RUNNER_PATH, kind: 'runner', contents: i.bundle.indexJs, editable: false, skill_name: null },
    { path: CI_RUNNER_PKG_PATH, kind: 'runner', contents: i.bundle.packageJson, editable: false, skill_name: null },
  ];
  return { files, manifest: object };
}

export function exportedConfigOf(agent: ExportAgent, skills: SluggedSkill[]): InstalledConfig {
  return {
    provider: agent.provider,
    model: agent.model,
    system_prompt_sha256: createHash('sha256').update(agent.systemPrompt).digest('hex'),
    strategy: agent.strategy,
    ci_fail_on: agent.ciFailOn,
    skills: skills.map((s) => ({ id: s.id, slug: s.slug, version: s.version })),
  };
}

/** AC-71: the studio config differs from what was exported. Memory is not part of the snapshot. */
export function isOutdated(snapshot: InstalledConfig, current: InstalledConfig): boolean {
  return JSON.stringify(normalize(snapshot)) !== JSON.stringify(normalize(current));
}

function normalize(c: InstalledConfig) {
  return [
    c.provider,
    c.model,
    c.system_prompt_sha256,
    c.strategy,
    c.ci_fail_on,
    c.skills.map((s) => [s.id, s.slug, s.version]),
  ];
}
