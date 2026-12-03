import { posix } from 'node:path';
import type { IntentConfidence } from '@devdigest/shared';
import { wrapUntrusted } from '../../platform/prompt.js';
import {
  DOC_EXTENSIONS,
  MAX_BODY_CHARS,
  MAX_BRANCH_CHARS,
  MAX_COMMITS,
  MAX_COMMIT_CHARS,
  MAX_DOC_CHARS,
  MAX_DOC_REFS,
  MAX_EXTERNAL_HOSTS,
  MAX_ISSUE_CHARS,
  MAX_PATHS,
  MAX_PATH_CHARS,
  MAX_SOURCE_REF_CHARS,
  MAX_TITLE_CHARS,
  SUBSTANTIVE_BODY_MIN_CHARS,
} from './constants.js';

/**
 * Pure helpers for intent derivation: reference extraction from PR text, patch
 * parsing, the confidence ceiling and the fenced classifier input. No I/O.
 * PR text is author-controlled: nothing extracted here is trusted until it has
 * been normalized (docs) or restricted to a safe charset (hosts, labels).
 */

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Cut `text` to `max` chars; `truncated` tells the caller to record status `truncated`. */
export function truncate(text: string, max: number): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

// ---------------------------------------------------------------- issue refs

const CLOSING_REF =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:([\w.-]+\/[\w.-]+)#(\d+)|https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)|#(\d+))/gi;
const ISSUE_URL = /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/gi;
const BARE_REF = /(?<![\w/])#(\d+)\b/g;
const QUALIFIED_REF = /(?<![\w/.-])([\w.-]+\/[\w.-]+)#(\d+)\b/g;

/**
 * Issue numbers referenced by the PR body, in priority order: closing keywords,
 * then same-repo issue URLs, then bare `#N`. Skips the PR's own number and
 * references pointing at another repository; deduplicated.
 */
export function extractIssueRefs(body: string, repoFullName: string, prNumber: number): number[] {
  const out: number[] = [];
  const add = (repo: string | undefined, n: string | undefined) => {
    if (!n) return;
    if (repo && !sameRepo(repo, repoFullName)) return;
    const num = Number(n);
    if (!Number.isSafeInteger(num) || num <= 0 || num === prNumber || out.includes(num)) return;
    out.push(num);
  };
  for (const m of body.matchAll(CLOSING_REF)) {
    add(m[1] ?? m[3], m[2] ?? m[4] ?? m[5]);
  }
  for (const m of body.matchAll(ISSUE_URL)) add(m[1], m[2]);
  for (const m of body.matchAll(BARE_REF)) add(undefined, m[1]);
  for (const m of body.matchAll(QUALIFIED_REF)) add(m[1], m[2]);
  return out;
}

// ------------------------------------------------------------------ doc refs

const MD_LINK = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const BLOB_URL = /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/[^/\s)]+\/([^\s)#?]+)/gi;
const ANY_URL = /https?:\/\/[^\s)<>\]"'`]+/gi;
const BARE_DOC = /(?<![\w/.:@-])((?:\.\.?\/)*[\w.-]+(?:\/[\w.-]+)*\.(?:md|mdx|txt|rst|adoc))(?![\w/-])/gi;

/**
 * Normalize a candidate doc reference to a safe repo-relative posix path, or
 * `null`. Rejects other schemes, absolute paths, backslashes, NUL, traversal,
 * `.git` internals, paths over `MAX_SOURCE_REF_CHARS` and anything outside the
 * extension allowlist.
 */
export function normalizeDocPath(raw: string): string | null {
  if (!raw || raw.includes('\0') || raw.includes('\\')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  let p = raw.split('#')[0]!.split('?')[0]!;
  while (p.startsWith('./')) p = p.slice(2);
  if (!p || p.startsWith('/')) return null;
  p = posix.normalize(p);
  if (!p || p === '.' || p.startsWith('/') || p.split('/').some((s) => s === '..' || s === '.git')) {
    return null;
  }
  const lower = p.toLowerCase();
  if (!DOC_EXTENSIONS.some((ext) => lower.endsWith(ext))) return null;
  // `IntentSource.ref` is capped at MAX_SOURCE_REF_CHARS by the contract: a longer path would break serialization.
  if (p.length > MAX_SOURCE_REF_CHARS) return null;
  return p;
}

/**
 * Repo doc paths referenced by the PR body: markdown link targets, same-repo
 * GitHub blob URLs, then bare path tokens. At most `MAX_DOC_REFS`, deduplicated.
 */
export function extractDocRefs(body: string, repoFullName: string): string[] {
  const raws: string[] = [];
  for (const m of body.matchAll(MD_LINK)) {
    const target = m[1]!;
    const blob = target.match(/^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/[^/]+\/(.+)$/i);
    if (blob) {
      if (sameRepo(blob[1]!, repoFullName)) raws.push(blob[2]!);
    } else {
      raws.push(target);
    }
  }
  for (const m of body.matchAll(BLOB_URL)) {
    if (sameRepo(m[1]!, repoFullName)) raws.push(m[2]!);
  }
  // Bare tokens: scan only text that is not part of a link or URL.
  const rest = body.replace(MD_LINK, ' ').replace(ANY_URL, ' ');
  for (const m of rest.matchAll(BARE_DOC)) raws.push(m[1]!);

  const out: string[] = [];
  for (const raw of raws) {
    const p = normalizeDocPath(raw);
    if (p && !out.includes(p)) out.push(p);
    if (out.length >= MAX_DOC_REFS) break;
  }
  return out;
}

/** Hosts (never full URLs) of links in the body, excluding same-repo GitHub links. Max 5. */
export function extractExternalHosts(body: string, repoFullName?: string): string[] {
  const hosts: string[] = [];
  for (const m of body.matchAll(ANY_URL)) {
    let url: URL;
    try {
      url = new URL(m[0].replace(/[.,;:!]+$/, ''));
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host)) continue;
    if (host === 'github.com' || host === 'www.github.com') {
      const [owner, name] = url.pathname.split('/').filter(Boolean);
      if (repoFullName && owner && name && sameRepo(`${owner}/${name}`, repoFullName)) continue;
    }
    if (!hosts.includes(host)) hosts.push(host);
    if (hosts.length >= MAX_EXTERNAL_HOSTS) break;
  }
  return hosts;
}

// ------------------------------------------------------------------- patches

/**
 * Text of a file that the PR adds, from its patch. Only a `@@ -0,0 +1,N @@`
 * hunk qualifies (a modified file's patch cannot reproduce the whole doc).
 */
export function newFileFromPatch(patch: string | null | undefined): string | null {
  if (!patch) return null;
  const lines = patch.split('\n');
  if (!/^@@ -0,0 \+1(?:,\d+)? @@/.test(lines[0] ?? '')) return null;
  const out: string[] = [];
  for (const line of lines.slice(1)) {
    if (line.startsWith('@@')) break;
    if (line.startsWith('+')) out.push(line.slice(1));
  }
  return out.join('\n');
}

// ---------------------------------------------------------------- confidence

/** True when the body carries real prose (>= 80 chars after dropping template boilerplate). */
export function isSubstantiveBody(body: string | null | undefined): boolean {
  if (!body) return false;
  const stripped = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((l) => !/^\s*#{1,6}\s/.test(l) && !/^\s*[-*+]\s*\[[ xX]\]/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.length >= SUBSTANTIVE_BODY_MIN_CHARS;
}

const RANK: Record<IntentConfidence, number> = { low: 0, medium: 1, high: 2 };
const BY_RANK: IntentConfidence[] = ['low', 'medium', 'high'];

/** The lower of two confidences. */
export function minConfidence(a: IntentConfidence, b: IntentConfidence): IntentConfidence {
  return BY_RANK[Math.min(RANK[a], RANK[b])]!;
}

/**
 * Server-side confidence ceiling: high = substantive body and (issue or doc used);
 * medium = one of them; low = indirect only. One step lower when external links
 * went unfetched and no issue or doc was used.
 */
export function confidenceCeiling(input: {
  substantiveBody: boolean;
  issueUsed: boolean;
  docUsed: boolean;
  externalUnfetched: boolean;
}): IntentConfidence {
  const direct = input.issueUsed || input.docUsed;
  let rank = input.substantiveBody && direct ? 2 : input.substantiveBody || direct ? 1 : 0;
  if (input.externalUnfetched && !direct) rank = Math.max(0, rank - 1);
  return BY_RANK[rank]!;
}

// -------------------------------------------------------------- classifier IO

/** Restrict an untrusted string used as a fence label attribute. */
function safeLabel(label: string): string {
  return label.replace(/[^\w.:/@+-]/g, '_').slice(0, 200);
}

export interface ClassifierInput {
  title: string;
  branch: string;
  base?: string;
  body: string | null | undefined;
  issues: Array<{ number: number; text: string }>;
  docs: Array<{ path: string; text: string }>;
  commitMessages: string[];
  paths: string[];
  /** Hosts of external links that were NOT fetched. */
  externalHosts: string[];
}

/** The fenced user message for the classifier: every PR-derived part is `wrapUntrusted`. */
export function buildClassifierInput(input: ClassifierInput): string {
  const parts: string[] = [];
  parts.push(wrapUntrusted('pr-title', truncate(input.title, MAX_TITLE_CHARS).text));
  const branch = input.base ? `${input.branch} -> ${input.base}` : input.branch;
  parts.push(wrapUntrusted('pr-branch', truncate(branch, MAX_BRANCH_CHARS).text));
  if (input.body && input.body.trim()) {
    parts.push(wrapUntrusted('pr-description', truncate(input.body, MAX_BODY_CHARS).text));
  }
  for (const issue of input.issues) {
    parts.push(
      wrapUntrusted(`linked-issue-${Math.trunc(issue.number)}`, truncate(issue.text, MAX_ISSUE_CHARS).text),
    );
  }
  for (const doc of input.docs) {
    parts.push(wrapUntrusted(`doc:${safeLabel(doc.path)}`, truncate(doc.text, MAX_DOC_CHARS).text));
  }
  const commits = input.commitMessages
    .slice(0, MAX_COMMITS)
    .map((m) => truncate((m.split('\n')[0] ?? '').trim(), MAX_COMMIT_CHARS).text)
    .join('\n');
  if (commits) parts.push(wrapUntrusted('commit-messages', commits));
  const paths = input.paths
    .slice(0, MAX_PATHS)
    .map((p) => truncate(p, MAX_PATH_CHARS).text)
    .join('\n');
  if (paths) parts.push(wrapUntrusted('changed-files', paths));
  if (input.externalHosts.length > 0) {
    parts.push(
      `The description links to external pages that were not fetched (hosts only): ${input.externalHosts.join(', ')}.`,
    );
  }
  return parts.join('\n\n');
}
