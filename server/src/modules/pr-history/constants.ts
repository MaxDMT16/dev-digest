/** Prior PRs limits (spec docs/specs/2026-12-05-blast-radius.md, D10). */
export const MAX_FILES = 10;
export const MAX_COMMITS_PER_FILE = 5;
export const MAX_ITEMS = 20;
export const TTL_MS = 10 * 60 * 1000;
/** Hard cap on cache entries (oldest evicted first). */
export const MAX_CACHE_ENTRIES = 200;
