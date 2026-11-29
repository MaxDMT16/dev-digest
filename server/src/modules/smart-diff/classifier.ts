import type { SmartDiffRole } from '@devdigest/shared';
import { ROLE_MATCH_PRECEDENCE, ROLE_PATTERNS } from './constants.js';

/** Pure, path-only classification. Precedence and patterns live in `constants.ts`. */
export function classifyPath(path: string): SmartDiffRole {
  for (const role of ROLE_MATCH_PRECEDENCE) {
    if (ROLE_PATTERNS[role].some((re) => re.test(path))) return role;
  }
  return 'core';
}
