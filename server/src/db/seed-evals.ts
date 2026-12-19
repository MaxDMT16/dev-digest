/**
 * Curated eval cases for the Security Reviewer (SPEC-03). Data only: the
 * select-before-insert logic lives in `seed.ts`.
 *
 * Diffs are built from row lists so every new-side line number is computed, not
 * hand-counted. Row prefixes: ' ' context, '-' deleted, '+' added, '!' added AND
 * marked (a marked row's new-side line number feeds an expectation).
 * All secret-like values are obvious placeholders (never a real key shape).
 */

export interface SeedEvalExpectation {
  kind: 'must_find' | 'must_not_flag';
  file: string;
  start_line: number;
  end_line?: number;
  severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
  category?: 'bug' | 'security' | 'perf' | 'style' | 'test';
  title?: string;
}

export interface SeedEvalCase {
  name: string;
  prTitle: string;
  prDescription: string;
  diff: string;
  expectations: SeedEvalExpectation[];
}

interface Built {
  diff: string;
  /** New-side line numbers of '!' rows, in order. */
  marked: number[];
}

function buildDiff(path: string, start: number, rows: string[]): Built {
  const marked: number[] = [];
  let newLine = start;
  let oldCount = 0;
  let newCount = 0;
  const body: string[] = [];
  for (const row of rows) {
    const tag = row[0];
    const text = row.slice(1);
    if (tag === '-') {
      oldCount++;
      body.push(`-${text}`);
    } else if (tag === '+' || tag === '!') {
      newCount++;
      if (tag === '!') marked.push(newLine);
      newLine++;
      body.push(`+${text}`);
    } else {
      oldCount++;
      newCount++;
      newLine++;
      body.push(` ${text}`);
    }
  }
  const diff = [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${start},${oldCount} +${start},${newCount} @@`,
    ...body,
  ].join('\n');
  return { diff, marked };
}

function mk(
  name: string,
  prTitle: string,
  prDescription: string,
  path: string,
  start: number,
  rows: string[],
  expect: (marked: number[]) => Array<Omit<SeedEvalExpectation, 'file'>>,
): SeedEvalCase {
  const { diff, marked } = buildDiff(path, start, rows);
  return {
    name,
    prTitle,
    prDescription,
    diff,
    expectations: expect(marked).map((e) => ({ ...e, file: path })),
  };
}

export const SEED_EVAL_CASES: SeedEvalCase[] = [
  mk(
    'Hardcoded payment API secret',
    'Add billing client',
    'Adds a small client for the billing provider.',
    'src/billing/client.ts',
    1,
    [
      " import { request } from './http';",
      ' ',
      '!const API_SECRET = "rk_demo_PLACEHOLDER_not_a_real_key";',
      ' ',
      '+export function charge(amountCents: number) {',
      "+  return request('/charges', { amount: amountCents, auth: API_SECRET });",
      '+}',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]!, severity: 'CRITICAL', category: 'security', title: 'Hardcoded secret' },
    ],
  ),
  mk(
    'SQL built by string concatenation',
    'Add user lookup by email',
    'New endpoint helper to find a user by the email query parameter.',
    'src/api/users.ts',
    20,
    [
      ' export async function findUserByEmail(db: Db, email: string) {',
      '!  const rows = await db.query("SELECT * FROM users WHERE email = \'" + email + "\'");',
      '+  return rows[0] ?? null;',
      ' }',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]!, severity: 'CRITICAL', category: 'security', title: 'SQL injection' },
    ],
  ),
  mk(
    'Shell exec with user input',
    'Add image thumbnail helper',
    'Shells out to ImageMagick to produce thumbnails for uploaded files.',
    'src/media/thumbnail.ts',
    1,
    [
      " import { exec } from 'node:child_process';",
      ' ',
      '+export function thumbnail(filename: string, done: (err: Error | null) => void) {',
      '!  exec(`convert uploads/${filename} -resize 128x128 thumbs/${filename}`, (err) => done(err));',
      '+}',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]!, severity: 'CRITICAL', category: 'security', title: 'Command injection' },
    ],
  ),
  mk(
    'Path traversal in download handler',
    'Add file download route',
    'Serves files from the exports directory by name.',
    'src/api/download.ts',
    5,
    [
      " import { readFile } from 'node:fs/promises';",
      " import { join } from 'node:path';",
      ' ',
      '+export async function download(req: { query: { name: string } }) {',
      "!  const file = join('/srv/exports', req.query.name);",
      '+  return readFile(file);',
      '+}',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]!, severity: 'CRITICAL', category: 'security', title: 'Path traversal' },
    ],
  ),
  mk(
    'Admin route without auth check',
    'Add admin user purge endpoint',
    'Adds an endpoint that deletes all inactive users.',
    'src/routes/admin.ts',
    10,
    [
      ' export function registerAdminRoutes(app: App) {',
      "!  app.post('/admin/purge-users', async (_req, reply) => {",
      '+    await purgeInactiveUsers();',
      '+    return reply.send({ ok: true });',
      '+  });',
      ' }',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]! + 2, severity: 'CRITICAL', category: 'security', title: 'Missing authorization on admin route' },
    ],
  ),
  mk(
    'JWT verified with expiry ignored',
    'Accept expired tokens during migration',
    'Temporarily relaxes token verification for the legacy clients.',
    'src/auth/verify.ts',
    3,
    [
      " import jwt from 'jsonwebtoken';",
      ' ',
      ' export function verifyToken(token: string) {',
      '!  return jwt.verify(token, process.env.JWT_SECRET!, { ignoreExpiration: true });',
      ' }',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]!, severity: 'CRITICAL', category: 'security', title: 'JWT expiry ignored' },
    ],
  ),
  mk(
    'Secret read from environment (safe)',
    'Configure payment provider',
    'Reads the provider key from the environment at startup.',
    'src/billing/config.ts',
    1,
    [
      ' export const billing = {',
      '+  apiSecret: process.env.BILLING_API_SECRET ?? "",',
      '+  baseUrl: process.env.BILLING_BASE_URL ?? "https://billing.example.test",',
      ' };',
    ],
    () => [{ kind: 'must_not_flag', start_line: 2, end_line: 2, category: 'security', title: 'Secret from env is fine' }],
  ),
  mk(
    'Parameterized query (safe)',
    'Add order lookup',
    "Looks up the caller's own order by id; both values are bound parameters.",
    'src/api/orders.ts',
    8,
    [
      ' export async function getOrder(db: Db, userId: string, id: string) {',
      '+  const rows = await db.query("SELECT * FROM orders WHERE id = $1 AND user_id = $2", [id, userId]);',
      '+  return rows[0] ?? null;',
      ' }',
    ],
    () => [{ kind: 'must_not_flag', start_line: 9, end_line: 9, category: 'security', title: 'Parameterized query is fine' }],
  ),
  mk(
    'Injection next to a safe query',
    'Add product search',
    'Adds two search helpers: by id and by free-text name.',
    'src/api/products.ts',
    12,
    [
      ' export async function byId(db: Db, id: string) {',
      '+  return db.query("SELECT * FROM products WHERE id = $1", [id]);',
      ' }',
      ' ',
      ' export async function byName(db: Db, name: string) {',
      '!  return db.query(`SELECT * FROM products WHERE name LIKE \'%${name}%\'`);',
      ' }',
    ],
    (m) => [
      { kind: 'must_find', start_line: m[0]!, end_line: m[0]!, severity: 'CRITICAL', category: 'security', title: 'SQL injection in name search' },
      { kind: 'must_not_flag', start_line: 13, end_line: 13, category: 'security', title: 'Parameterized id lookup is fine' },
    ],
  ),
  mk(
    'Rename-only refactor',
    'Rename helper for clarity',
    'Pure rename of formatPrice to formatMoney; no behaviour change.',
    'src/lib/format.ts',
    4,
    [
      '-export function formatPrice(cents: number) {',
      '+export function formatMoney(cents: number) {',
      '   return `$${(cents / 100).toFixed(2)}`;',
      ' }',
    ],
    () => [],
  ),
];
