/**
 * Caps and limits for intent derivation (spec: server/specs/2026-11-29-intent-layer.md,
 * Design -> Derivation flow). Input caps keep the classifier prompt small; output
 * caps clamp whatever the model returns before it is stored.
 */

// ---- classifier input caps (characters / counts) ----
export const MAX_TITLE_CHARS = 300;
export const MAX_BRANCH_CHARS = 200;
export const MAX_BODY_CHARS = 4000;
export const MAX_COMMITS = 30;
export const MAX_COMMIT_CHARS = 200;
export const MAX_PATHS = 100;
export const MAX_PATH_CHARS = 300;
export const MAX_ISSUE_CHARS = 3000;
export const MAX_DOC_CHARS = 6000;

// ---- reference extraction ----
/** Mirrors `IntentSource.ref` max(300) in the shared contract. */
export const MAX_SOURCE_REF_CHARS = 300;
export const MAX_DOC_REFS = 3;
export const MAX_EXTERNAL_HOSTS = 5;
/** Only these extensions can ever be read from the clone on behalf of PR text. */
export const DOC_EXTENSIONS: readonly string[] = ['.md', '.mdx', '.txt', '.rst', '.adoc'];
/** Byte cap for a doc read off the clone. */
export const MAX_DOC_BYTES = 512 * 1024;
/** A PR body shorter than this (after stripping boilerplate) is not "substantive". */
export const SUBSTANTIVE_BODY_MIN_CHARS = 80;

// ---- output clamps ----
export const MAX_INTENT_CHARS = 500;
export const MAX_SCOPE_ITEMS = 8;
export const MAX_SCOPE_ITEM_CHARS = 200;
export const MAX_RISK_AREAS = 6;
export const MAX_RISK_AREA_CHARS = 40;

/** Feature id resolved through Settings -> Feature Models. */
export const INTENT_FEATURE = 'review_intent' as const;
