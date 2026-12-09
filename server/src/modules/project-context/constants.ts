/** Folder names whose markdown files count as project documents (AC-1). */
export const DOC_FOLDERS = ['specs', 'docs', 'insights'] as const;
/** A `plans` folder anywhere in the path excludes the file (AC-3). */
export const EXCLUDED_DOC_FOLDER = 'plans';
/** Directories never entered by the scan (AC-7). */
export const SCAN_EXCLUDED_DIRS = ['.git', 'node_modules'] as const;

export const MAX_LISTED_DOCS = 500;
export const MAX_PREVIEW_BYTES = 1_048_576;
export const MAX_DOC_TOKENS = 8_000;
export const MAX_TOTAL_TOKENS = 24_000;
export const BYTES_PER_TOKEN = 4;
/** Walk safety bound; hitting it marks the list `truncated`. */
export const MAX_SCAN_ENTRIES = 200_000;

export const TRUNCATION_MARKER = '\n\n[… truncated by DevDigest: per-document limit reached]';
