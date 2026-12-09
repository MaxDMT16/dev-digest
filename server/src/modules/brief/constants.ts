/** Pure limits for the PR Brief (SPEC-02). No imports: safe for every ring. */
export const BRIEF_FEATURE = 'risk_brief';
export const MAX_SUMMARY_CHARS = 600;
export const MAX_RISKS = 6;
export const MAX_FOCUS_ITEMS = 8;
/** Whole user message + system prompt, in estimated tokens (`ceil(utf8 bytes / 4)`). */
export const BUDGET_TOTAL_TOKENS = 12_000;
export const BUDGET_DOC_TOKENS = 6_000;
export const BUDGET_DESCRIPTION_TOKENS = 1_000;
export const MAX_FILES_LISTED = 200;
export const MAX_OUTPUT_TOKENS = 2_000;
export const GENERATION_TIMEOUT_MS = 90_000;
export const BYTES_PER_TOKEN = 4;
export const MAX_TITLE_CHARS = 300;
export const MAX_INTENT_CHARS = 2_000;
export const MAX_CALLER_ENTRIES = 100;
