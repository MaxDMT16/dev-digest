/**
 * The unified-diff parser now lives in reviewer-core (single shared copy for
 * the server and the CI runner). Re-exported so existing callers are unchanged.
 *
 * Relative path, not the `@devdigest/reviewer-core` alias: `adapters/mocks.ts`
 * imports this file and is also loaded by reviewer-core's own vitest run, which
 * has no such alias.
 */
export { parseUnifiedDiff } from '../../../../reviewer-core/src/diff/parse-unified-diff.js';
