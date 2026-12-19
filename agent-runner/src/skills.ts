import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CiSkillRef } from '@devdigest/shared';
import { RunnerError } from './errors.js';

/**
 * Loads the checked-in `.devdigest/skills/<slug>.md` bodies referenced by the
 * manifest's `skills[].slug`, in order. These are RESOLVED skill bodies (not
 * slugs): `reviewPullRequest` (reviewer-core) takes strings, exactly like the
 * studio resolves skills before calling the same engine. The slug shape is
 * validated by the `AgentManifest` contract, so it cannot traverse paths.
 */
export function loadSkillBodies(
  devdigestDir: string,
  skills: readonly Pick<CiSkillRef, 'slug'>[],
  readFile: typeof readFileSync = readFileSync,
): string[] {
  return skills.map(({ slug }) => {
    const skillPath = path.join(devdigestDir, 'skills', `${slug}.md`);
    try {
      return readFile(skillPath, 'utf8') as unknown as string;
    } catch (err) {
      throw new RunnerError(
        `Skill file for slug '${slug}' not found at ${skillPath}: ${(err as Error).message}`,
      );
    }
  });
}
