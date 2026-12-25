import { scanSecrets } from '@devdigest/reviewer-core';
import type { CiFile, SecretFinding } from '@devdigest/shared';

/**
 * Secret scan of every file in the set. The runner bundle is third-party-minified code, so only
 * unambiguous prefixes count there (AC-123). Findings carry file + line + kind, never a value.
 */
export function scanFiles(files: CiFile[]): SecretFinding[] {
  const out: SecretFinding[] = [];
  for (const f of files) {
    const mode = f.kind === 'runner' ? 'prefix_only' : 'full';
    for (const m of scanSecrets(f.contents, { mode })) out.push({ file: f.path, line: m.line, kind: m.kind });
  }
  return out;
}
