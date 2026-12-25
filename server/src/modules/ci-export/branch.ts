import { BRANCH_BASE, MAX_BRANCH_CANDIDATES } from './constants.js';

/** `devdigest/ci`, `devdigest/ci-2`, ... `devdigest/ci-50` (AC-45). */
export function candidateBranches(): string[] {
  const names = [BRANCH_BASE];
  for (let n = 2; n <= MAX_BRANCH_CANDIDATES; n++) names.push(`${BRANCH_BASE}-${n}`);
  return names;
}
