/**
 * Demo repo-intel index for `acme/payments-api` (fixed values; the Blast Radius
 * e2e flow asserts on them). The seeded repo has `clonePath: null`, so nothing
 * real can be indexed: these rows are hand-written, consistent with PR #482's
 * `pr_files` (src/config.ts patch `@@ -8,5` hits `config` 8-13 but not
 * `loadEnv` 1-6; src/api/users.ts has no patch so all its symbols count).
 *
 * Deliberately NO symbols in `webhooks.ts` / `middleware/index.ts` (they would
 * inflate the changed-symbol list), and NO `file_rank` for `cleanup.ts` /
 * `export.ts` (exercises the LEFT JOIN).
 */
export const SEED_INDEX_STATE = {
  status: 'full' as const,
  lastIndexedSha: 'f00dbabe0482',
  stats: { durationMs: 0, seeded: true },
};

export interface SeedSymbol {
  path: string;
  name: string;
  kind: string;
  line: number;
  endLine: number;
  exported: boolean;
}

export const SEED_SYMBOLS: SeedSymbol[] = [
  // changed symbols
  { path: 'src/config.ts', name: 'loadEnv', kind: 'function', line: 1, endLine: 6, exported: true },
  { path: 'src/config.ts', name: 'config', kind: 'variable', line: 8, endLine: 13, exported: true },
  { path: 'src/api/users.ts', name: 'listUsers', kind: 'function', line: 40, endLine: 60, exported: true },
  // enclosing symbols of the callers
  { path: 'src/server.ts', name: 'startServer', kind: 'function', line: 10, endLine: 30, exported: true },
  { path: 'src/jobs/cleanup.ts', name: 'runCleanup', kind: 'function', line: 5, endLine: 20, exported: true },
  { path: 'src/billing/charge.ts', name: 'chargeCard', kind: 'function', line: 25, endLine: 50, exported: true },
  { path: 'src/app.ts', name: 'buildApp', kind: 'function', line: 8, endLine: 25, exported: true },
  { path: 'src/api/router.ts', name: 'registerRoutes', kind: 'function', line: 20, endLine: 45, exported: true },
  { path: 'src/admin/export.ts', name: 'exportUsers', kind: 'function', line: 8, endLine: 25, exported: true },
  { path: 'src/routes/public.ts', name: 'publicCheckout', kind: 'function', line: 5, endLine: 20, exported: true },
];

export interface SeedReference {
  fromPath: string;
  toSymbol: string;
  line: number;
  declFile: string;
}

export const SEED_REFERENCES: SeedReference[] = [
  // `config` callers
  { fromPath: 'src/server.ts', toSymbol: 'config', line: 14, declFile: 'src/config.ts' },
  { fromPath: 'src/jobs/cleanup.ts', toSymbol: 'config', line: 9, declFile: 'src/config.ts' },
  { fromPath: 'src/billing/charge.ts', toSymbol: 'config', line: 31, declFile: 'src/config.ts' },
  { fromPath: 'src/app.ts', toSymbol: 'config', line: 12, declFile: 'src/config.ts' },
  // self-file reference (the service must filter it out)
  { fromPath: 'src/config.ts', toSymbol: 'config', line: 20, declFile: 'src/config.ts' },
  // `listUsers` callers
  { fromPath: 'src/api/router.ts', toSymbol: 'listUsers', line: 31, declFile: 'src/api/users.ts' },
  { fromPath: 'src/admin/export.ts', toSymbol: 'listUsers', line: 12, declFile: 'src/api/users.ts' },
  // hop 2: publicCheckout -> chargeCard (which itself uses `config`)
  { fromPath: 'src/routes/public.ts', toSymbol: 'chargeCard', line: 8, declFile: 'src/billing/charge.ts' },
];

export const SEED_FILE_FACTS: Array<{ filePath: string; endpoints: string[]; crons: string[] }> = [
  { filePath: 'src/api/router.ts', endpoints: ['GET /api/users'], crons: [] },
  { filePath: 'src/billing/charge.ts', endpoints: ['POST /api/charges'], crons: [] },
  { filePath: 'src/routes/public.ts', endpoints: ['POST /api/public/checkout'], crons: [] },
  { filePath: 'src/jobs/cleanup.ts', endpoints: [], crons: ['0 3 * * *'] },
];

/** pagerank-only (Option B): rank = pagerank, hotness 0. */
export const SEED_FILE_RANK: Array<{ filePath: string; rank: number; percentile: number }> = [
  { filePath: 'src/server.ts', rank: 0.9, percentile: 99 },
  { filePath: 'src/api/router.ts', rank: 0.8, percentile: 90 },
  { filePath: 'src/billing/charge.ts', rank: 0.6, percentile: 70 },
  { filePath: 'src/app.ts', rank: 0.5, percentile: 50 },
];
