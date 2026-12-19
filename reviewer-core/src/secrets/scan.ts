/**
 * Pure credential scanner. Returns WHERE a credential-shaped string sits
 * (line number / JSON field path) and WHAT KIND it is — never the matched
 * value, so results are safe to log, return in API errors and show in the UI.
 */

/** Must equal the contract's `SecretKind` values (declared locally to stay dependency-free). */
export type SecretMatchKind =
  | 'api_key_prefix'
  | 'github_token'
  | 'aws_access_key'
  | 'private_key'
  | 'slack_token'
  | 'high_entropy_assignment';

/** `full` adds the entropy rule; `prefix_only` is for generated/minified code (runner bundle). */
export type SecretScanMode = 'full' | 'prefix_only';

export interface SecretMatch {
  /** 1-based line number. */
  line: number;
  kind: SecretMatchKind;
}

export interface JsonSecretMatch {
  /** Field path, e.g. `findings[2].rationale` or `$` for a root string. */
  path: string;
  kind: SecretMatchKind;
}

/** Shannon entropy (bits/char) at or above which an assigned value counts as a credential. */
export const ENTROPY_THRESHOLD = 3.5;

const PREFIX_RULES: ReadonlyArray<{ kind: SecretMatchKind; re: RegExp }> = [
  { kind: 'private_key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: 'api_key_prefix', re: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/ },
  { kind: 'github_token', re: /gh[pousr]_[A-Za-z0-9]{36,}/ },
  { kind: 'github_token', re: /github_pat_[A-Za-z0-9_]{22,}/ },
  { kind: 'aws_access_key', re: /AKIA[0-9A-Z]{16}/ },
  { kind: 'slack_token', re: /xox[abprs]-/ },
];

const ASSIGNMENT_RE =
  /(?:secret|token|passw(?:or)?d|api[_-]?key|private[_-]?key|access[_-]?key|client[_-]?secret)[A-Za-z0-9_-]*["']?\s*[:=]\s*["']?([A-Za-z0-9+/=_\-.]{20,})/gi;

const PLACEHOLDER_RE =
  /^(?:your|example|placeholder|changeme|change[_-]?me|dummy|sample|xxx|todo|redacted|replace|process\.env|import\.meta|os\.environ|env\.)/i;

function shannonEntropy(value: string): number {
  const freq = new Map<string, number>();
  for (const ch of value) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function scanLine(line: string, mode: SecretScanMode): SecretMatchKind[] {
  const kinds: SecretMatchKind[] = [];
  for (const rule of PREFIX_RULES) {
    if (rule.re.test(line) && !kinds.includes(rule.kind)) kinds.push(rule.kind);
  }
  if (mode === 'full' && !line.includes('${{')) {
    for (const m of line.matchAll(ASSIGNMENT_RE)) {
      const value = m[1] ?? '';
      if (PLACEHOLDER_RE.test(value)) continue;
      if (shannonEntropy(value) >= ENTROPY_THRESHOLD) {
        kinds.push('high_entropy_assignment');
        break;
      }
    }
  }
  return kinds;
}

/** Scan text line by line. One match per (line, kind). Never returns the value. */
export function scanSecrets(text: string, opts: { mode: SecretScanMode }): SecretMatch[] {
  const out: SecretMatch[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const kind of scanLine(lines[i]!, opts.mode)) out.push({ line: i + 1, kind });
  }
  return out;
}

function walk(value: unknown, path: string, out: JsonSecretMatch[], seen: Set<object>): void {
  if (typeof value === 'string') {
    const kinds = new Set<SecretMatchKind>();
    for (const line of value.split(/\r?\n/)) {
      for (const k of scanLine(line, 'full')) kinds.add(k);
    }
    for (const kind of kinds) out.push({ path, kind });
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, `${path}[${i}]`, out, seen));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    const keyPath = path === '$' ? k : `${path}.${k}`;
    walk(v, keyPath, out, seen);
  }
}

/**
 * Walk a JSON value and report the field path of every string holding a
 * credential (full mode). Paths only; never the value.
 */
export function scanJsonSecrets(value: unknown): JsonSecretMatch[] {
  const out: JsonSecretMatch[] = [];
  walk(value, '$', out, new Set());
  return out;
}
