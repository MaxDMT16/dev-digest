import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { AgentManifest, CI_SLUG_RE, ciManifestPath } from '@devdigest/shared';
import { RunnerError } from './errors.js';

/**
 * Loads and VALIDATES the agent's own checked-in manifest
 * (`ciManifestPath(DEVDIGEST_AGENT)`, written by the studio export in
 * `server/src/modules/ci-export`; AC-54, AC-130). Other manifests in the same
 * directory are never listed or read: several agents can share a repo (A2).
 *
 * The manifest is untrusted on-disk content by the time it reaches CI, so it is
 * validated with the shared `AgentManifest` contract before any field is used.
 * Backward compatibility (AC-133): the contract accepts every `schema_version`
 * the runner has ever supported (today `1`); a pinned v1 fixture in
 * `manifest.test.ts` guards that. Add new versions to the contract, never
 * drop one.
 */

export type { AgentManifest } from '@devdigest/shared';

export interface FsDeps {
  readFile?: typeof readFileSync;
}

/** `ciManifestPath(slug)` is repo-root relative; `devdigestDir` is the `.devdigest` dir. */
const DEVDIGEST_PREFIX = '.devdigest/';

/** Validate the slug from `DEVDIGEST_AGENT` (no traversal) and return the manifest path. */
export function manifestPathFor(devdigestDir: string, slug: string | undefined): string {
  if (!slug || !CI_SLUG_RE.test(slug)) {
    throw new RunnerError('DEVDIGEST_AGENT must be set to a valid agent slug (lowercase letters, digits, hyphens)');
  }
  return path.join(devdigestDir, ciManifestPath(slug).slice(DEVDIGEST_PREFIX.length));
}

/** Read, parse, and Zod-validate the manifest at `manifestPath`. */
export function loadAgentManifest(manifestPath: string, deps: FsDeps = {}): AgentManifest {
  const readFile = deps.readFile ?? readFileSync;
  let raw: string;
  try {
    raw = readFile(manifestPath, 'utf8') as unknown as string;
  } catch (err) {
    throw new RunnerError(
      `Cannot read agent manifest at ${manifestPath}: ${(err as Error).message}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err) {
    throw new RunnerError(
      `Agent manifest at ${manifestPath} is not valid YAML: ${(err as Error).message}`,
    );
  }

  const result = AgentManifest.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new RunnerError(`Agent manifest at ${manifestPath} failed validation: ${issues}`);
  }
  return result.data;
}

/** Locate (by slug) + load + validate; the manifest's own slug must match. */
export function loadManifest(
  devdigestDir: string,
  slug: string | undefined,
  deps: FsDeps = {},
): AgentManifest {
  const manifest = loadAgentManifest(manifestPathFor(devdigestDir, slug), deps);
  if (manifest.slug !== slug) {
    throw new RunnerError(`Agent manifest slug '${manifest.slug}' does not match DEVDIGEST_AGENT '${slug}'`);
  }
  return manifest;
}
